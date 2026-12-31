// @vitest-environment jsdom
/**
 * Conditions that the code relies on: trade flow. See INVARIANTS.md.
 * Simulated Data API replies only.
 */
import { createElement as h } from 'react';
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { tested, given, rng } from '../helpers/invariant';
import {
  analyzeTradeFlow, analyzeHolderConcentration, fetchMarketTrades,
  buildLeaderboardIndex, setCachedTradeFlow, peekCachedTradeFlow, getCachedTradeFlow,
} from '../../TradeFlowEngine';
import { runFlowBatch, resetEmptyResults } from '../../batchFetchUtils';
import { resetDataApiRateLimit, toV1Row } from '../../dataApi';
import TradeFlowPanel from '../../components/TradeFlowPanel';

const NOW = Math.floor(Date.parse('2026-12-01T12:00:00Z') / 1000);
const wallet = (i) => `0x${String(i).padStart(40, '0')}`;
/** One Data API v2 trade row. */
const row = (i, over = {}) => ({
  proxy_wallet: wallet(i), side: 'BUY', outcome: 'Yes', outcome_index: 0, size: 100, price: 0.5, timestamp: NOW - 60 * i, ...over,
});
const reply = (data) => new Response(JSON.stringify({ data, pagination: { has_more: false } }));
let seq = 0;
const market = (over = {}) => ({ id: `flow-${++seq}`, conditionId: `0xc${seq}`, category: 'Crypto', question: 'Q?', ...over });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW * 1000 });
  resetDataApiRateLimit(); resetEmptyResults(); buildLeaderboardIndex([]); localStorage.clear();
  for (const m of ['log', 'warn', 'error', 'debug', 'info']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const settle = (ms = 3000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('module 9: analysis', () => {
  tested('FLO-01', 'shares and counts stay in range and add up (1,000 random trade lists)', () => {
    const r = rng(9);
    for (let t = 0; t < 1000; t++) {
      const trades = Array.from({ length: 1 + Math.floor(r() * 60) }, () => toV1Row(row(Math.floor(r() * 12), {
        side: r() < 0.5 ? 'BUY' : 'SELL', outcome_index: r() < 0.5 ? 0 : 1, outcome: undefined, size: r() * 20000, price: 0.01 + r() * 0.98, timestamp: NOW - r() * 172800,
      }), 'trade'));
      const f = analyzeTradeFlow(trades, null, new Map());
      if (!f.dataAvailable) continue;
      expect(f.volumeLast6h).toBeLessThanOrEqual(f.totalVolume24h + 1e-6);
      expect(f.yesBuyVolume + f.noBuyVolume).toBeCloseTo(f.totalVolume24h, 6);
      expect(f.largeTradeCount24h).toBeLessThanOrEqual(f.tradeCount24h);
      expect(f.totalUniqueWallets).toBeLessThanOrEqual(12);
    }
  });

  tested('FLO-03', 'a holder without an outcome index is not counted as a Yes holder', () => {
    const groups = [{ token: 'no-token', holders: [{ proxyWallet: wallet(1), amount: 500 }] }];
    expect(analyzeHolderConcentration(groups, null, new Map()).yes).toBeNull();
  });

  tested('FLO-04', 'trades without a wallet address are not counted as a wallet', () => {
    const trades = Array.from({ length: 30 }, (_, i) => toV1Row(row(i, { proxy_wallet: undefined }), 'trade'));
    expect(analyzeTradeFlow(trades, null, new Map())).toMatchObject({ tradeCount24h: 30, totalUniqueWallets: 0 });
  });
});

describe('module 9: the panel', () => {
  tested('FLO-05', 'figures labelled "last 24h" contain only trades from the last 24 hours', async () => {
    const old = Array.from({ length: 60 }, (_, i) => row(i, { timestamp: NOW - 40 * 86400 - i }));
    vi.stubGlobal('fetch', vi.fn(async (url) => reply(String(url).includes('/v2/trades') ? old : [])));
    const { container } = render(h(TradeFlowPanel, { market: market() }));
    await settle();
    expect(container.textContent).not.toMatch(/60 trades from 60 unique wallets in the last 24h/);
  });

  tested('FLO-06', 'opening a market shows its holders even if its row was loaded in the background first', async () => {
    const m = market();
    const holders = [{ token_id: 't', holders: [{ proxy_wallet: wallet(1), amount: 500, outcome_index: 0 }] }];
    vi.stubGlobal('fetch', vi.fn(async (url) => reply(String(url).includes('/v2/trades') ? Array.from({ length: 60 }, (_, i) => row(i)) : holders)));
    const cache = new Map();
    const batch = runFlowBatch([m], { cache });
    await vi.advanceTimersByTimeAsync(2000);
    await batch;
    given(cache.size === 1, 'the background batch analysed the market');
    render(h(TradeFlowPanel, { market: m }));
    await settle();
    expect(getCachedTradeFlow(m.id).holderConcentration).not.toBeNull();
  });

  tested('FLO-07', 'a slow reply for one market is never shown under another', async () => {
    const a = market(); const b = market();
    const waiting = {};
    vi.stubGlobal('fetch', vi.fn((url) => {
      const u = String(url);
      if (!u.includes('/v2/trades')) return Promise.resolve(reply([]));
      return new Promise((r) => { waiting[u.includes(a.conditionId) ? 'a' : 'b'] = r; });
    }));
    const { container, rerender } = render(h(TradeFlowPanel, { market: a }));
    await settle(10);
    rerender(h(TradeFlowPanel, { market: b }));
    await settle(10);
    given(waiting.a && waiting.b, 'both requests are in flight');
    waiting.a(reply(Array.from({ length: 77 }, (_, i) => row(i)))); // market A's 77 trades
    await settle();
    expect(container.textContent).not.toMatch(/77 trades/);
  });

  tested('FLO-09', 'the leaderboard text matches how many traders are loaded', async () => {
    const urls = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => { urls.push(String(url)); return reply(String(url).includes('/v2/trades') ? Array.from({ length: 60 }, (_, i) => row(i)) : String(url).includes('/v2/leaderboard') ? [{ proxy_wallet: wallet(999), rank: '1', pnl: 5 }] : []); }));
    const { fetchLeaderboard } = await import('../../TradeFlowEngine');
    buildLeaderboardIndex(await fetchLeaderboard());
    const loaded = Number(new URL(urls[0], 'http://x').searchParams.get('limit'));
    const { container } = render(h(TradeFlowPanel, { market: market() }));
    await settle();
    expect(Number(container.textContent.match(/No top-(\d+)/)[1])).toBe(loaded);
  });
});

describe('module 9: storage and caches', () => {
  tested('FLO-11', 'the flow cache holds at most 500 markets, drops the least recently used first, and expires after 5 minutes', () => {
    for (let i = 0; i < 500; i++) setCachedTradeFlow(`lru-${i}`, { i });
    getCachedTradeFlow('lru-0');
    setCachedTradeFlow('lru-new', { i: -1 });
    expect(peekCachedTradeFlow('lru-0')).toEqual({ i: 0 });
    expect(peekCachedTradeFlow('lru-1')).toBeNull();
    vi.advanceTimersByTime(5 * 60_000 + 1);
    expect(peekCachedTradeFlow('lru-0')).toBeNull();
  });

  tested('FLO-12', 'a failed trades request is reported as a failure, not as a market with no trades', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
    expect(await fetchMarketTrades('0xc')).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => reply([])));
    expect(await fetchMarketTrades('0xc')).toEqual([]);
  });
});
