import { describe, it, expect, afterEach, vi } from 'vitest';
import { filterAndSort } from '../utils/filterAndSort';
import { makeProcessedMarket as mkMarket } from './helpers/marketFixtures';

afterEach(() => { vi.restoreAllMocks(); });

// ── Helpers ──────────────────────────────────────────────────────

const DEFAULT_FILTERS = {
  search: '',
  volumeRange: [0, 50_000_000],
  yesPriceRange: [0, 100],
  noPriceRange: [0, 100],
  daysLeftRange: [0, 365],
  categories: [],
  sortBy: 'volume24hr',
  sortAsc: false,
  perPage: 50,
  highlightHeld: true,
  hideHeld: false,
};

const NO_LOOKUP = { isLookupActive: false, fetchedMarkets: [], foundInLoadedId: null };
const NO_PORTFOLIO = { hasPortfolio: false, isMarketHeld: () => false };

function run(opts = {}) {
  return filterAndSort({
    markets: opts.markets || [],
    filters: { ...DEFAULT_FILTERS, ...opts.filters },
    searchLower: opts.searchLower || '',
    lookupState: opts.lookupState || NO_LOOKUP,
    portfolio: opts.portfolio || NO_PORTFOLIO,
  });
}

// ── Tests ────────────────────────────────────────────────────────

describe('filterAndSort', () => {
  // ── Empty / edge cases ──

  it('returns empty array for empty markets', () => {
    expect(run({ markets: [] })).toEqual([]);
  });

  it('returns all markets when no filters applied', () => {
    const markets = [mkMarket({ id: 'a' }), mkMarket({ id: 'b' })];
    expect(run({ markets })).toHaveLength(2);
  });

  // ── Lookup short-circuit ──

  it('returns fetchedMarkets when lookup is active with results', () => {
    const fetched = [mkMarket({ id: 'fetched-1' })];
    const markets = [mkMarket({ id: 'loaded-1' }), mkMarket({ id: 'loaded-2' })];
    const result = run({
      markets,
      lookupState: { isLookupActive: true, fetchedMarkets: fetched, foundInLoadedId: null },
    });
    expect(result).toEqual(fetched);
  });

  it('does NOT short-circuit when lookup active but fetchedMarkets empty', () => {
    const markets = [mkMarket({ id: 'a' })];
    const result = run({
      markets,
      lookupState: { isLookupActive: true, fetchedMarkets: [], foundInLoadedId: null },
    });
    expect(result).toHaveLength(1);
  });

  // ── Pinned market (foundInLoadedId) ──

  it('pins found-in-loaded market to top of results regardless of sort', () => {
    const markets = [
      mkMarket({ id: 'low', volume24hr: 10 }),
      mkMarket({ id: 'high', volume24hr: 90 }),
    ];
    const result = run({
      markets,
      filters: { sortBy: 'volume24hr', sortAsc: false },
      lookupState: { isLookupActive: true, fetchedMarkets: [], foundInLoadedId: 'low' },
    });
    expect(result[0].id).toBe('low');
  });

  it('pinned market bypasses all filters', () => {
    const markets = [mkMarket({ id: 'pinned', volume: 0 })]; // volume=0 would be filtered out
    const result = run({
      markets,
      filters: { volumeRange: [1000, 50_000_000] },
      lookupState: { isLookupActive: true, fetchedMarkets: [], foundInLoadedId: 'pinned' },
    });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('pinned');
  });

  // ── Volume filter ──

  it('filters markets below volume minimum', () => {
    const markets = [mkMarket({ id: 'low', volume: 50 }), mkMarket({ id: 'high', volume: 5000 })];
    const result = run({ markets, filters: { volumeRange: [1000, 50_000_000] } });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('high');
  });

  it('filters markets above volume maximum', () => {
    const markets = [mkMarket({ id: 'a', volume: 100 }), mkMarket({ id: 'b', volume: 200_000 })];
    const result = run({ markets, filters: { volumeRange: [0, 100_000] } });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('a');
  });

  // ── Yes/No price filter ──

  it('filters by yes price range (converted to cents)', () => {
    const markets = [
      mkMarket({ id: 'a', yesPrice: 0.30 }), // 30 cents
      mkMarket({ id: 'b', yesPrice: 0.70 }), // 70 cents
    ];
    const result = run({ markets, filters: { yesPriceRange: [40, 80] } });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('b');
  });

  it('filters by no price range', () => {
    const markets = [
      mkMarket({ id: 'a', noPrice: 0.20 }),
      mkMarket({ id: 'b', noPrice: 0.60 }),
    ];
    const result = run({ markets, filters: { noPriceRange: [50, 100] } });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('b');
  });

  it('passes markets with null yesPrice through price filter', () => {
    const markets = [mkMarket({ id: 'a', yesPrice: null })];
    const result = run({ markets, filters: { yesPriceRange: [40, 80] } });
    expect(result).toHaveLength(1);
  });

  // ── Days left filter ──

  it('filters by daysLeft range', () => {
    const markets = [
      mkMarket({ id: 'a', daysLeft: 5 }),
      mkMarket({ id: 'b', daysLeft: 100 }),
    ];
    const result = run({ markets, filters: { daysLeftRange: [10, 365] } });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('b');
  });

  it('passes markets with null daysLeft through days filter', () => {
    const markets = [mkMarket({ id: 'a', daysLeft: null })];
    const result = run({ markets, filters: { daysLeftRange: [10, 365] } });
    expect(result).toHaveLength(1);
  });

  // ── Category filter ──

  it('filters by category', () => {
    const markets = [
      mkMarket({ id: 'a', category: 'Sports' }),
      mkMarket({ id: 'b', category: 'Politics' }),
    ];
    const result = run({ markets, filters: { categories: ['Politics'] } });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('b');
  });

  it('allows multiple categories', () => {
    const markets = [
      mkMarket({ id: 'a', category: 'Sports' }),
      mkMarket({ id: 'b', category: 'Politics' }),
      mkMarket({ id: 'c', category: 'Tech' }),
    ];
    const result = run({ markets, filters: { categories: ['Sports', 'Tech'] } });
    expect(result).toHaveLength(2);
  });

  // ── The price correction ──

  it('there is no filter on the price correction any more', () => {
    const markets = [
      mkMarket({ id: 'a', flb: { isBiasOpportunity: true, bestEdge: 0.1 } }),
      mkMarket({ id: 'b', flb: null }),
      mkMarket({ id: 'c', flb: { isBiasOpportunity: false } }),
    ];
    const result = run({ markets, filters: { flbOnly: true, positiveEdgeAfterFees: true } });
    expect(result).toHaveLength(3);
  });

  // ── Portfolio: hideHeld ──

  it('hideHeld filters out held markets', () => {
    const heldSet = new Set(['a']);
    const markets = [mkMarket({ id: 'a' }), mkMarket({ id: 'b' })];
    const result = run({
      markets,
      filters: { hideHeld: true },
      portfolio: { hasPortfolio: true, isMarketHeld: (id) => heldSet.has(id) },
    });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('b');
  });

  it('hideHeld has no effect when no portfolio', () => {
    const markets = [mkMarket({ id: 'a' }), mkMarket({ id: 'b' })];
    const result = run({
      markets,
      filters: { hideHeld: true },
      portfolio: NO_PORTFOLIO,
    });
    expect(result).toHaveLength(2);
  });

  // ── Search (string matching) ──

  it('filters by search in question (case-insensitive)', () => {
    const markets = [
      mkMarket({ id: 'a', question: 'Will Bitcoin hit 100k?' }),
      mkMarket({ id: 'b', question: 'Will it snow tomorrow?' }),
    ];
    const result = run({ markets, searchLower: 'bitcoin' });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('a');
  });

  it('falls back to description when question does not match', () => {
    const markets = [
      mkMarket({ id: 'a', question: 'Market A', description: 'About Ethereum price' }),
      mkMarket({ id: 'b', question: 'Market B', description: 'About sports' }),
    ];
    const result = run({ markets, searchLower: 'ethereum' });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('a');
  });

  it('treats regex special characters in the query literally', () => {
    const markets = [
      mkMarket({ id: 'a', question: 'Will the S&P 500 (SPX) close up?' }),
      mkMarket({ id: 'b', question: 'Will SPX close up?' }),
      mkMarket({ id: 'c', question: 'Odds a.b vs axb', description: '' }),
    ];
    expect(run({ markets, searchLower: 's&p 500 (spx)' }).map((m) => m.id)).toEqual(['a']);
    // '.' must not act as a wildcard: 'a.b' matches only the literal text
    expect(run({ markets, searchLower: 'a.b' }).map((m) => m.id)).toEqual(['c']);
    expect(run({ markets, searchLower: 'a?b' })).toHaveLength(0);
  });

  it('matches non-ASCII text case-insensitively', () => {
    const markets = [mkMarket({ id: 'a', question: 'Will MÜNCHEN win?' })];
    expect(run({ markets, searchLower: 'münchen' })).toHaveLength(1);
  });

  it('search is ignored when lookup is active', () => {
    const markets = [mkMarket({ id: 'a', question: 'No match here' })];
    const result = run({
      markets,
      searchLower: 'bitcoin',
      lookupState: { isLookupActive: true, fetchedMarkets: [], foundInLoadedId: 'a' },
    });
    expect(result).toHaveLength(1);
  });

  // ── Sorting ──

  it('sorts by 24-hour volume, largest first, by default', () => {
    const markets = [
      mkMarket({ id: 'low', volume24hr: 20 }),
      mkMarket({ id: 'high', volume24hr: 80 }),
      mkMarket({ id: 'mid', volume24hr: 50 }),
    ];
    const result = run({ markets });
    expect(result.map((m) => m.id)).toEqual(['high', 'mid', 'low']);
  });

  it('sorts ascending when sortAsc is true', () => {
    const markets = [
      mkMarket({ id: 'low', volume24hr: 20 }),
      mkMarket({ id: 'high', volume24hr: 80 }),
    ];
    const result = run({ markets, filters: { sortBy: 'volume24hr', sortAsc: true } });
    expect(result.map((m) => m.id)).toEqual(['low', 'high']);
  });

  it('sorts by volume', () => {
    const markets = [
      mkMarket({ id: 'a', volume: 1000 }),
      mkMarket({ id: 'b', volume: 50000 }),
    ];
    const result = run({ markets, filters: { sortBy: 'volume', sortAsc: false } });
    expect(result[0].id).toBe('b');
  });

  it('there is no sort on the price correction any more: the order stays as it was', () => {
    const markets = [
      mkMarket({ id: 'a', flb: { bestEdge: 0.05 } }),
      mkMarket({ id: 'b', flb: { bestEdge: 0.15 } }),
      mkMarket({ id: 'c', flb: null }),
    ];
    const result = run({ markets, filters: { sortBy: 'flbEdge', sortAsc: false } });
    expect(result.map((m) => m.id)).toEqual(['a', 'b', 'c']);
  });

  // ── Combined filters ──

  it('applies multiple filters simultaneously', () => {
    const markets = [
      mkMarket({ id: 'a', volume: 5000, category: 'Politics', volume24hr: 80 }),
      mkMarket({ id: 'b', volume: 500, category: 'Politics', volume24hr: 90 }),  // filtered: volume
      mkMarket({ id: 'c', volume: 5000, category: 'Sports', volume24hr: 70 }),   // filtered: category
      mkMarket({ id: 'd', volume: 5000, category: 'Politics', volume24hr: 60 }),
    ];
    const result = run({
      markets,
      filters: { volumeRange: [1000, 50_000_000], categories: ['Politics'], sortBy: 'volume24hr', sortAsc: false },
    });
    expect(result).toHaveLength(2);
    expect(result[0].id).toBe('a');
    expect(result[1].id).toBe('d');
  });

  // ── Defensive / error paths ──

  it('does not throw on null markets array', () => {
    expect(() => run({ markets: null })).not.toThrow();
  });

  it('does not throw on undefined markets', () => {
    expect(() => run({ markets: undefined })).not.toThrow();
  });

  it('does not throw when optional filter arrays are empty', () => {
    expect(() => run({
      markets: [mkMarket({ id: 'a' })],
      filters: { categories: [] },
    })).not.toThrow();
  });

  it('handles market with all null fields', () => {
    const broken = mkMarket({
      id: 'null-market',
      question: null,
      description: null,
      volume: null,
      yesPrice: null,
      noPrice: null,
      daysLeft: null,
      category: null,
      volume24hr: null,
    });
    expect(() => run({ markets: [broken] })).not.toThrow();
  });

  it('handles NaN in numeric filter ranges', () => {
    expect(() => run({
      markets: [mkMarket({ id: 'a' })],
      filters: { volumeRange: [NaN, NaN] },
    })).not.toThrow();
  });

  it('handles Infinity in filter ranges', () => {
    expect(() => run({
      markets: [mkMarket({ id: 'a' })],
      filters: { volumeRange: [0, Infinity] },
    })).not.toThrow();
  });
});
