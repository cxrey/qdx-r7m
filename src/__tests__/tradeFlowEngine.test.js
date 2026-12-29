import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../fetchUtils', () => ({
  withTimeout: vi.fn(() => new AbortController().signal),
  TIMEOUT_DATA_API: 8000,
}));

import {
  fetchMarketTrades, fetchMarketHolders,
  fetchLeaderboard, analyzeTradeFlow,
} from '../TradeFlowEngine';
import { setupLocalStorageMock } from './helpers/mockLocalStorage';
import { envelope, jsonResponse, v2Trade, v2HolderGroup, v2LeaderboardEntry, YES_TOKEN, NO_TOKEN, WALLET } from './helpers/dataApiV2Fixtures';

let mockFetch;
let mockLocalStorage;

beforeEach(() => {
  mockFetch = vi.fn();
  vi.stubGlobal('fetch', mockFetch);
  const ls = setupLocalStorageMock();
  mockLocalStorage = ls.store;
  vi.stubGlobal('localStorage', ls.mock);
});

afterEach(() => { vi.restoreAllMocks(); });

// ── fetchMarketTrades ──────────────────────────────────────────────

describe('fetchMarketTrades', () => {
  it('calls /v2/trades?condition= and returns v1-shaped trades', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(envelope([v2Trade({ price: 0.55 })])));
    const result = await fetchMarketTrades('cond-abc');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toBe('/data-api/v2/trades?condition=cond-abc&limit=200');
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ proxyWallet: WALLET, price: 0.55, asset: YES_TOKEN, outcomeIndex: 0 });
  });

  it('returns null (not []) on a failed request, so a failure is never cached as "no trades"', async () => {
    mockFetch.mockResolvedValueOnce(new Response('Not Found', { status: 404 }));
    const result = await fetchMarketTrades('cond-abc');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result).toBeNull();
  });

  it('returns [] when the market genuinely has no trades', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(envelope([])));
    expect(await fetchMarketTrades('cond-abc')).toEqual([]);
  });

  it('throws on 429 with .status property', async () => {
    mockFetch.mockResolvedValue(new Response('Rate limited', { status: 429 }));
    await expect(fetchMarketTrades('cond-abc')).rejects.toMatchObject({ status: 429 });
  });

  it('throws on 403 with .status property', async () => {
    mockFetch.mockResolvedValue(new Response('Forbidden', { status: 403 }));
    await expect(fetchMarketTrades('cond-abc')).rejects.toMatchObject({ status: 403 });
  });

  const nowSec = () => Math.floor(Date.now() / 1000);
  const page = (ages, cursor) => jsonResponse(envelope(ages.map((age) => v2Trade({ timestamp: nowSec() - age })), { nextCursor: cursor }));

  it('follows the cursor until the trades reach back 24h', async () => {
    mockFetch
      .mockResolvedValueOnce(page([60, 3_600], 'c1'))
      .mockResolvedValueOnce(page([20_000, 90_000], 'c2')); // oldest is past 24h → stop
    const result = await fetchMarketTrades('cond-abc');
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[1][0]).toContain('cursor=c1');
    expect(result).toHaveLength(4);
  });

  it('makes one request when the first page already covers 24h', async () => {
    mockFetch.mockResolvedValueOnce(page([60, 100_000], 'c1'));
    await fetchMarketTrades('cond-abc');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('caps the busiest markets at 5 pages', async () => {
    mockFetch.mockImplementation(async () => page([60, 120], 'more'));
    const result = await fetchMarketTrades('cond-abc');
    expect(mockFetch).toHaveBeenCalledTimes(5);
    expect(result).toHaveLength(10);
    expect(result.incomplete).toBeUndefined(); // the page cap is by design, not a failure
  });

  it('flags a window cut short by a failed later page as incomplete', async () => {
    mockFetch
      .mockResolvedValueOnce(page([60, 3_600], 'c1'))
      .mockResolvedValueOnce(new Response('upstream', { status: 500 }));
    const result = await fetchMarketTrades('cond-abc');
    expect(result).toHaveLength(2);
    expect(result.incomplete).toBe(true);
  });
});

// ── analyzeTradeFlow: hours covered ───────────────────────────────

describe('analyzeTradeFlow — the hours the trades cover', () => {
  const HOUR = 3_600;
  // One $100 Yes buy from a distinct wallet every `stepSec`, spanning `spanSec`
  const steadyTrades = (spanSec, stepSec) => {
    const now = Math.floor(Date.now() / 1000);
    const out = [];
    for (let age = 60; age < spanSec; age += stepSec) {
      out.push({ proxyWallet: `0x${out.length}`, side: 'BUY', outcomeIndex: 0, size: 200, price: 0.5, timestamp: now - age });
    }
    return out;
  };

  it('reports the hours covered when trades span less than a day', () => {
    const flow = analyzeTradeFlow(steadyTrades(3 * HOUR, 60), null, null, {});
    expect(flow.coveredHours).toBeGreaterThan(2.9);
    expect(flow.coveredHours).toBeLessThan(3);
  });

});

// ── fetchMarketHolders ─────────────────────────────────────────────

describe('fetchMarketHolders', () => {
  it('calls /v2/holders?condition= (v2 rejects the v1 market param)', async () => {
    mockFetch.mockResolvedValue(new Response('Not Found', { status: 404 }));
    await fetchMarketHolders('cond-abc');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toBe('/data-api/v2/holders?condition=cond-abc&limit=20');
  });

  it('returns null on non-200 response', async () => {
    mockFetch.mockResolvedValue(new Response('Not Found', { status: 404 }));
    const result = await fetchMarketHolders('cond-abc');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result).toBeNull();
  });

  it('returns v1-shaped holder groups on success', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(envelope([
      v2HolderGroup(YES_TOKEN, [{ amount: 1000 }]),
      v2HolderGroup(NO_TOKEN, [{ amount: 400 }]),
    ])));
    const result = await fetchMarketHolders('cond-abc');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result.map((g) => g.token)).toEqual([YES_TOKEN, NO_TOKEN]);
    expect(result[0].holders[0]).toMatchObject({ proxyWallet: WALLET, amount: 1000, outcomeIndex: 0 });
    expect(result[1].holders[0]).toMatchObject({ amount: 400, outcomeIndex: 1 });
  });

  it('returns null when v2 reports no holders', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(envelope([])));
    expect(await fetchMarketHolders('cond-abc')).toBeNull();
  });

  it('throws on 429 with .status property', async () => {
    mockFetch.mockResolvedValueOnce(new Response('Rate limited', { status: 429 }));
    const err = await fetchMarketHolders('cond-abc').catch(e => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.status).toBe(429);
  });

  it('throws on 403 with .status property', async () => {
    mockFetch.mockResolvedValueOnce(new Response('Forbidden', { status: 403 }));
    const err = await fetchMarketHolders('cond-abc').catch(e => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.status).toBe(403);
  });
});

// ── fetchLeaderboard ───────────────────────────────────────────────

describe('fetchLeaderboard', () => {
  it('calls /v2/leaderboard with proper parameters', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(envelope([v2LeaderboardEntry()])));
    await fetchLeaderboard();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const url = mockFetch.mock.calls[0][0];
    expect(url).toContain('/data-api/v2/leaderboard');
    expect(url).toContain('timePeriod=ALL');
    expect(url).toContain('orderBy=PNL');
    expect(url).toContain('limit=50');
  });

  it('maps v2 entries to the v1 shape (user_id → proxyWallet, volume → vol)', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(envelope([v2LeaderboardEntry({ rank: 3, pnl: 42, volume: 99 })])));
    const result = await fetchLeaderboard();
    expect(result[0]).toMatchObject({ rank: 3, proxyWallet: WALLET, pnl: 42, vol: 99 });
  });

  it('returns null on non-200 response', async () => {
    mockFetch.mockResolvedValueOnce(new Response('Not Found', { status: 404 }));
    const result = await fetchLeaderboard();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result).toBeNull();
  });

  it('returns null on AbortError without throwing', async () => {
    mockFetch.mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'));
    const result = await fetchLeaderboard();
    expect(result).toBeNull();
  });

  it('returns cached result from localStorage within 24h', async () => {
    const cached = { data: [{ rank: '1', proxyWallet: '0xabc' }], ts: Date.now() };
    mockLocalStorage['pm_leaderboard_cache'] = JSON.stringify(cached);
    const result = await fetchLeaderboard();
    expect(result).toEqual(cached.data);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('writes to localStorage on success', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(envelope([v2LeaderboardEntry()])));
    await fetchLeaderboard();
    expect(localStorage.setItem).toHaveBeenCalledWith('pm_leaderboard_cache', expect.any(String));
  });
});

