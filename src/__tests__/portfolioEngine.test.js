import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock fetchUtils before importing PortfolioEngine
vi.mock('../fetchUtils', () => ({
  withTimeout: vi.fn(() => new AbortController().signal),
  TIMEOUT_DATA_API: 5000,
}));

import {
  fetchPositions,
  normalizePosition,
  matchPositionsToMarkets,
  getStoredWallet,
  setStoredWallet,
  getManualPositions,
  addManualPosition,
  removeManualPosition,
  clearManualPositions,
  pricesFromGammaMarket,
  unloadedManualMarketIds,
  priceManualPosition,
  findHeldMarkets,
  sameHeldMarkets,
  holdingsKey,
  repriceWalletPosition,
} from '../PortfolioEngine';
import { envelope, jsonResponse, v2Position, WALLET, YES_TOKEN, CONDITION } from './helpers/dataApiV2Fixtures';

// ── Helpers ──

function makeMarket(overrides = {}) {
  return {
    id: 'mkt-1',
    question: 'Will Trump win the 2024 election?',
    description: 'Resolves Yes if Trump wins.',
    category: 'Politics',
    slug: 'trump-2024',
    daysLeft: 30,
    yesPrice: 0.55,
    noPrice: 0.45,
    clobTokenIds: ['tok-yes-1', 'tok-no-1'],
    conditionId: 'cond-1',
    ...overrides,
  };
}

// ── localStorage mock ──

let storage = {};

beforeEach(() => {
  storage = {};
  vi.stubGlobal('localStorage', {
    getItem: vi.fn((key) => storage[key] ?? null),
    setItem: vi.fn((key, val) => { storage[key] = val; }),
    removeItem: vi.fn((key) => { delete storage[key]; }),
  });
  vi.stubGlobal('fetch', vi.fn());
});

// ═══════════════════════════════════════════════════════════
// Reading positions
// ═══════════════════════════════════════════════════════════

describe('Edge cases', () => {
  it('normalizePosition handles varied field names', () => {
    const raw = { market_id: 'mk1', condition_id: 'c1', token_id: 't1', size: '50', avg_price: '0.6' };
    const norm = normalizePosition(raw);
    expect(norm.marketId).toBe('mk1');
    expect(norm.conditionId).toBe('c1');
    expect(norm.tokenId).toBe('t1');
    expect(norm.size).toBe(50);
    expect(norm.entryPrice).toBe(0.6);
    expect(norm.source).toBe('wallet');
  });

  it('normalizePosition handles camelCase fields', () => {
    const raw = { marketId: 'mk2', conditionId: 'c2', tokenId: 't2', shares: '25', avgPrice: '0.4' };
    const norm = normalizePosition(raw);
    expect(norm.marketId).toBe('mk2');
    expect(norm.size).toBe(25);
    expect(norm.entryPrice).toBe(0.4);
  });

  it('matchPositionsToMarkets matches by conditionId', () => {
    const markets = [makeMarket({ id: 'match1', conditionId: 'cond-match' })];
    const positions = [{ conditionId: 'cond-match', marketId: null, tokenId: null, size: 10, entryPrice: null, side: null, currentPrice: null, currentValue: 0, unrealizedPnl: 0, market: null, source: 'wallet' }];
    const matched = matchPositionsToMarkets(positions, markets);
    expect(matched[0].market).toBe(markets[0]);
  });

  it('matchPositionsToMarkets determines YES/NO side from tokenId', () => {
    const market = makeMarket({ id: 'side-test', clobTokenIds: ['yes-tok', 'no-tok'] });
    const posYes = { conditionId: null, marketId: null, tokenId: 'yes-tok', size: 10, entryPrice: 0.5, side: null, currentPrice: null, currentValue: 0, unrealizedPnl: 0, market: null, source: 'wallet' };
    const posNo = { conditionId: null, marketId: null, tokenId: 'no-tok', size: 10, entryPrice: 0.5, side: null, currentPrice: null, currentValue: 0, unrealizedPnl: 0, market: null, source: 'wallet' };
    const [matchedYes, matchedNo] = matchPositionsToMarkets([posYes, posNo], [market]);
    expect(matchedYes.side).toBe('YES');
    expect(matchedNo.side).toBe('NO');
  });

});

// ═══════════════════════════════════════════════════════════
// localStorage wrappers
// ═══════════════════════════════════════════════════════════

describe('localStorage helpers', () => {
  it('getStoredWallet / setStoredWallet round-trips', () => {
    expect(getStoredWallet()).toBeNull();
    setStoredWallet('0xABC');
    expect(getStoredWallet()).toBe('0xABC');
    setStoredWallet(null);
    expect(getStoredWallet()).toBeNull();
  });

  it('addManualPosition / getManualPositions / removeManualPosition', () => {
    expect(getManualPositions()).toEqual([]);
    addManualPosition({ marketId: 'm1', size: 50 });
    addManualPosition({ marketId: 'm2', size: 75 });
    const positions = getManualPositions();
    expect(positions.length).toBe(2);
    expect(positions[0].source).toBe('manual');
    expect(positions[0].addedAt).toBeGreaterThan(0);

    removeManualPosition(0);
    expect(getManualPositions().length).toBe(1);
    expect(getManualPositions()[0].marketId).toBe('m2');
  });

  it('clearManualPositions removes all', () => {
    addManualPosition({ marketId: 'm1', size: 10 });
    clearManualPositions();
    expect(getManualPositions()).toEqual([]);
  });

});

describe('manual positions in markets the catalog does not hold', () => {
  const lookup = (markets) => ({
    byId: new Map(markets.map((m) => [String(m.id), m])),
    byCondition: new Map(markets.filter((m) => m.conditionId).map((m) => [m.conditionId, m])),
  });
  const snapshot = { id: 'm1', question: 'Q?', yesPrice: 0.4, noPrice: 0.6 };
  const mp = { marketId: 'm1', conditionId: 'c1', side: 'NO', size: 10, entryPrice: 0.6, currentPrice: 0.6, market: snapshot };

  it('pricesFromGammaMarket reads settled prices from the JSON string Gamma returns', () => {
    expect(pricesFromGammaMarket({ outcomePrices: '["0", "1"]', closed: true })).toMatchObject({ yesPrice: 0, noPrice: 1, closed: true });
    expect(pricesFromGammaMarket({ outcomePrices: ['0.25', '0.75'], bestBid: 0.24, bestAsk: 0.26 })).toMatchObject({ yesPrice: 0.25, noPrice: 0.75, closed: false });
  });

  it('pricesFromGammaMarket has no price without offers close together, whatever outcomePrices says', () => {
    expect(pricesFromGammaMarket(null)).toBeNull();
    for (const outcomePrices of [undefined, 'not json', '["x", "y"]', '["0.4", "0.6"]']) {
      expect(pricesFromGammaMarket({ outcomePrices })).toMatchObject({ yesPrice: null, noPrice: null });
    }
    expect(pricesFromGammaMarket({ outcomePrices: '["0.4", "0.6"]', bestBid: 0.1, bestAsk: 0.7 })).toMatchObject({ yesPrice: null, noPrice: null, bestBid: 0.1, bestAsk: 0.7 });
  });

  it('unloadedManualMarketIds lists each missing market once, matching by id or conditionId', () => {
    const positions = [mp, { ...mp }, { marketId: 'm2', conditionId: 'c2' }, { marketId: 'm3' }];
    const ids = unloadedManualMarketIds(positions, lookup([{ id: 'other', conditionId: 'c2' }]));
    expect(ids).toEqual(['m1', 'm3']);
  });

  it('priceManualPosition prefers the loaded market, then the looked-up price, and never uses the price of the saved copy', () => {
    const fetched = new Map([['m1', { yesPrice: 1, noPrice: 0, closed: true }]]);

    const fromLoaded = priceManualPosition(mp, lookup([{ id: 'm1', yesPrice: 0.3, noPrice: 0.7 }]), fetched);
    expect(fromLoaded.currentPrice).toBe(0.7);

    const fromLookup = priceManualPosition(mp, lookup([]), fetched);
    expect(fromLookup).toMatchObject({ currentPrice: 0, currentValue: 0, source: 'manual' });
    expect(fromLookup.unrealizedPnl).toBeCloseTo(-6);
    expect(fromLookup.market).toMatchObject({ question: 'Q?', closed: true, noPrice: 0 });

    const fromCopy = priceManualPosition(mp, lookup([]), new Map());
    expect(fromCopy).toMatchObject({ currentPrice: null, currentValue: null, priceUnavailable: true });
    expect(fromCopy.market).toBe(snapshot);
  });
});

describe('live prices: held-market lookup and wallet re-pricing', () => {
  const lookupOf = (markets) => ({
    byId: new Map(markets.map((m) => [String(m.id), m])),
    byCondition: new Map(markets.filter((m) => m.conditionId).map((m) => [m.conditionId, m])),
  });
  const a = { id: 'a', conditionId: 'ca', yesPrice: 0.5, noPrice: 0.5 };
  const b = { id: 'b', conditionId: 'cb', yesPrice: 0.2, noPrice: 0.8 };
  const c = { id: 'c', yesPrice: 0.9, noPrice: 0.1 };
  const wallet = [{ market: a, side: 'YES', size: 10, entryPrice: 0.4 }];
  const manualPos = [{ marketId: 'x', conditionId: 'cb' }]; // matched by conditionId

  it('findHeldMarkets holds only the markets positions are in, matched by id or conditionId', () => {
    const held = findHeldMarkets(wallet, manualPos, [a, b, c]);
    expect([...held.byId.keys()].sort()).toEqual(['a', 'b']);
    expect(held.byCondition.get('cb')).toBe(b);
  });

  it('findHeldMarkets does no work without positions', () => {
    const markets = new Proxy([a, b, c], { get: (t, k) => { if (k === Symbol.iterator) throw new Error('scanned'); return t[k]; } });
    expect(findHeldMarkets([], [], markets).byId.size).toBe(0);
  });

  it('sameHeldMarkets: a tick on an unheld market is "same", a tick on a held one is not', () => {
    const first = findHeldMarkets(wallet, manualPos, [a, b, c]);
    expect(sameHeldMarkets(first, findHeldMarkets(wallet, manualPos, [a, b, { ...c, yesPrice: 0.95 }]))).toBe(true);
    expect(sameHeldMarkets(first, findHeldMarkets(wallet, manualPos, [{ ...a, yesPrice: 0.6 }, b, c]))).toBe(false);
    expect(sameHeldMarkets(first, findHeldMarkets(wallet, [], [a, b, c]))).toBe(false);
  });

  it('holdingsKey ignores prices and changes with market, side or size', () => {
    const base = [{ market: a, side: 'YES', size: 10, source: 'manual', currentPrice: 0.5 }];
    expect(holdingsKey([{ ...base[0], currentPrice: 0.9, market: { ...a, yesPrice: 0.9 } }])).toBe(holdingsKey(base));
    expect(holdingsKey([{ ...base[0], size: 11 }])).not.toBe(holdingsKey(base));
    expect(holdingsKey([{ ...base[0], side: 'NO' }])).not.toBe(holdingsKey(base));
  });

  it('repriceWalletPosition prices from the current market object', () => {
    const a2 = { ...a, yesPrice: 0.7, noPrice: 0.3 };
    const pos = repriceWalletPosition(wallet[0], lookupOf([a2]));
    expect(pos).toMatchObject({ market: a2, currentPrice: 0.7 });
    expect(pos.currentValue).toBeCloseTo(7);
    expect(pos.unrealizedPnl).toBeCloseTo(3);
    expect(repriceWalletPosition({ ...wallet[0], side: 'NO', entryPrice: null }, lookupOf([a2])))
      .toMatchObject({ currentPrice: 0.3, unrealizedPnl: 0 });
  });

  it('repriceWalletPosition returns the same object when nothing changed or the market is gone', () => {
    expect(repriceWalletPosition(wallet[0], lookupOf([a]))).toBe(wallet[0]);
    expect(repriceWalletPosition(wallet[0], lookupOf([]))).toBe(wallet[0]);
  });
});

describe('fetchPositions (Data API v2)', () => {
  let mockFetch;
  beforeEach(() => { mockFetch = vi.fn(); vi.stubGlobal('fetch', mockFetch); });

  const route = (url) => (url.includes('/v2/positions') ? 'positions' : 'other');

  it('calls only /v2/positions, with the user param (entry price comes from avgPrice)', async () => {
    mockFetch.mockImplementation(async () => jsonResponse(envelope([v2Position()])));
    await fetchPositions(WALLET);
    const urls = mockFetch.mock.calls.map((c) => c[0]);
    expect(urls).toEqual([`/data-api/v2/positions?user=${WALLET}`]);
  });

  it('returns v1-shaped positions that normalizePosition understands', async () => {
    mockFetch.mockImplementation(async (url) => jsonResponse(envelope(route(url) === 'positions' ? [v2Position()] : [])));
    const { positions, error } = await fetchPositions(WALLET);
    expect(error).toBeNull();
    const norm = normalizePosition(positions[0]);
    expect(norm).toMatchObject({ conditionId: CONDITION, tokenId: YES_TOKEN, size: 1500, entryPrice: 0.4 });
  });

  it('follows the cursor so portfolios over one page are not truncated', async () => {
    let positionCalls = 0;
    mockFetch.mockImplementation(async (url) => {
      if (route(url) !== 'positions') return jsonResponse(envelope([]));
      positionCalls++;
      const page = Array.from({ length: 100 }, (_, i) => v2Position({ token_id: `${positionCalls}-${i}` }));
      return jsonResponse(envelope(page, { nextCursor: positionCalls < 3 ? `c${positionCalls}` : null }));
    });
    const { positions } = await fetchPositions(WALLET);
    expect(positionCalls).toBe(3);
    expect(positions).toHaveLength(300);
  });

  it('a wallet with no open positions is an empty portfolio, not an error', async () => {
    mockFetch.mockImplementation(async () => jsonResponse(envelope([])));
    const { positions, error } = await fetchPositions(WALLET);
    expect(positions).toEqual([]);
    expect(error).toBeNull();
  });

  it('a failed request still reports an error', async () => {
    mockFetch.mockImplementation(async () => new Response('Server Error', { status: 500 }));
    const { positions, error } = await fetchPositions(WALLET);
    expect(positions).toEqual([]);
    expect(error).toMatch(/Could not fetch positions/);
  });

  it('keeps the positions already fetched when a later page fails', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse(envelope(Array.from({ length: 100 }, (_, i) => v2Position({ token_id: `t${i}` })), { nextCursor: 'c1' })))
      .mockResolvedValueOnce(new Response('Server Error', { status: 500 }));
    const { positions, error } = await fetchPositions(WALLET);
    expect(positions).toHaveLength(100);
    expect(error).toBeNull();
  });
});
