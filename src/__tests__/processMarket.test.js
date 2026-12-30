import { describe, it, expect, afterEach, vi } from 'vitest';

afterEach(() => { vi.restoreAllMocks(); });
import { processMarket, ALL_CATEGORIES } from '../processMarket';
import { daysLeft } from '../utils/daysLeft';

// ---------- helpers ----------

// clobTokenIds is JSON-stringified here to match raw API format; makeMarket() in fixtures uses parsed arrays
function makeRawMarket(overrides = {}) {
  return {
    id: 'test-123',
    question: 'Will it rain tomorrow?',
    description: 'Resolves yes if it rains.',
    outcomePrices: JSON.stringify([0.55, 0.45]),
    bestBid: 0.54, bestAsk: 0.56,
    clobTokenIds: JSON.stringify(['tok-a', 'tok-b']),
    volume: '2000000',
    volume24hr: '50000',
    endDate: new Date(Date.now() + 30 * 86400000).toISOString(), // 30 days out
    active: true,
    closed: false,
    events: [{ slug: 'will-it-rain' }],
    ...overrides,
  };
}

// =====================================================================
// processMarket
// =====================================================================

describe('processMarket', () => {
  it('parses prices correctly', () => {
    const m = processMarket(makeRawMarket());
    expect(m.yesPrice).toBe(0.55);
    expect(m.noPrice).toBe(0.45);
  });

  it('handles "0" price without treating it as falsy', () => {
    const m = processMarket(makeRawMarket({ outcomePrices: JSON.stringify(['0', '1']), closed: true }));
    expect(m.yesPrice).toBe(0);
    expect(m.noPrice).toBe(1);
  });

  it('handles missing outcomePrices gracefully', () => {
    const m = processMarket(makeRawMarket({ outcomePrices: null, bestBid: undefined, bestAsk: undefined }));
    expect(m.yesPrice).toBeNull();
    expect(m.noPrice).toBeNull();
  });

  it('handles malformed JSON in outcomePrices', () => {
    const m = processMarket(makeRawMarket({ outcomePrices: 'not json', bestBid: undefined, bestAsk: undefined }));
    expect(m.yesPrice).toBeNull();
    expect(m.noPrice).toBeNull();
  });

  it('calculates daysLeft as non-negative', () => {
    const pastDate = new Date(Date.now() - 86400000).toISOString();
    const m = processMarket(makeRawMarket({ endDate: pastDate }));
    expect(daysLeft(m)).toBe(0);
  });

  it('sets daysLeft to null when endDate is missing', () => {
    const m = processMarket(makeRawMarket({ endDate: null }));
    expect(daysLeft(m)).toBeNull();
  });

  it('sets daysLeft to null when endDate is invalid', () => {
    const m = processMarket(makeRawMarket({ endDate: 'not-a-date' }));
    expect(daysLeft(m)).toBeNull();
  });

  it('falls back to events[0].endDate when market.endDate is missing', () => {
    const futureDate = new Date(Date.now() + 30 * 86400000).toISOString();
    const m = processMarket(makeRawMarket({
      endDate: undefined,
      events: [{ slug: 'test', endDate: futureDate }],
    }));
    expect(daysLeft(m)).toBeGreaterThan(0);
    expect(daysLeft(m)).toBeLessThanOrEqual(31);
  });

  it('prefers market.endDate over events[0].endDate', () => {
    const near = new Date(Date.now() + 5 * 86400000).toISOString();
    const far = new Date(Date.now() + 200 * 86400000).toISOString();
    const m = processMarket(makeRawMarket({
      endDate: near,
      events: [{ slug: 'test', endDate: far }],
    }));
    expect(daysLeft(m)).toBeLessThanOrEqual(6);
  });

  it('calculates spread correctly', () => {
    const m = processMarket(makeRawMarket({ bestBid: 0.60, bestAsk: 0.62 }));
    expect(m.spread).toBeCloseTo(0.02, 10);
  });

  it('has no spread without a best bid and a best offer: it is not guessed from the two prices', () => {
    for (const over of [{}, { bestBid: 0.5 }, { bestAsk: 0.6 }, { bestBid: 0, bestAsk: 1 }]) {
      expect(processMarket(makeRawMarket({ outcomePrices: JSON.stringify([0.60, 0.38]), bestBid: undefined, bestAsk: undefined, ...over })).spread).toBeNull();
    }
  });

  it('keeps the names of the two outcomes, and copes without them', () => {
    const names = (outcomes) => processMarket(makeRawMarket({ outcomes })).outcomes;
    expect(names('["Over","Under"]')).toEqual(['Over', 'Under']);
    expect(names(['76ers', 'Kings'])).toEqual(['76ers', 'Kings']);
    for (const bad of [undefined, null, '', 'not json', '["One"]', '{"a":1}', 5]) expect(names(bad)).toBeNull();
  });

  describe('trading asset IDs by protocol version (Polymarket Protocol V2)', () => {
    const POSITION_IDS = ['811235123633258705301780890373429000680764202292718869287415774592351862784', '811235123633258705301780890373429000680764202292718869287415774592351862785'];

    it('"v1" markets trade by clobTokenIds, even when positionIds are already present (live Oct 2026)', () => {
      const m = processMarket(makeRawMarket({ version: 'v1', positionIds: POSITION_IDS }));
      expect(m.clobTokenIds).toEqual(['tok-a', 'tok-b']);
      expect(m.version).toBe('v1');
    });

    it('"v2" markets trade by positionIds', () => {
      const m = processMarket(makeRawMarket({ version: 'v2', positionIds: POSITION_IDS }));
      expect(m.clobTokenIds).toEqual(POSITION_IDS);
    });

    it('a missing version is treated as v1 (older payloads, direct lookups)', () => {
      const m = processMarket(makeRawMarket());
      expect(m.clobTokenIds).toEqual(['tok-a', 'tok-b']);
      expect(m.version).toBe('v1');
    });

    it('an unsupported version gets no IDs (no book/WS data) rather than possibly wrong ones', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const m = processMarket(makeRawMarket({ version: 'v3', positionIds: POSITION_IDS }));
      expect(m.clobTokenIds).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('a v2 market without positionIds has no IDs, without counting as malformed', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const m = processMarket(makeRawMarket({ version: 'v2', clobTokenIds: undefined }));
      expect(m.clobTokenIds).toEqual([]);
      expect(warn).not.toHaveBeenCalled();
    });

    it('malformed IDs are flagged', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(processMarket(makeRawMarket({ clobTokenIds: 'not json' })).clobTokenIds).toEqual([]);
      expect(processMarket(makeRawMarket({ version: 'v2', positionIds: '{"a":1}' })).clobTokenIds).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(2);
    });
  });

  it('includes all expected fields', () => {
    const m = processMarket(makeRawMarket());
    const expectedKeys = [
      'id', 'question', 'slug', 'marketSlug', 'description', 'outcomes', 'yesPrice', 'noPrice', 'lastTradeAt',
      'bestBid', 'bestAsk', 'lastTradePrice', 'spread', 'volume', 'volume24hr', 'endDateIso', 'categories',
      'feeParams', 'conditionId', 'clobTokenIds', 'version', 'active', 'closed',
    ];
    for (const key of expectedKeys) {
      expect(m).toHaveProperty(key);
    }
  });

  // ── Gamma field extraction ──

  it('extracts lastTradePrice from API data', () => {
    const m = processMarket(makeRawMarket({ lastTradePrice: 0.36 }));
    expect(m.lastTradePrice).toBe(0.36);
  });

  it('defaults lastTradePrice to null when absent', () => {
    const m = processMarket(makeRawMarket());
    expect(m.lastTradePrice).toBeNull();
  });

  it('uses the best bid and offer when present', () => {
    const m = processMarket(makeRawMarket({ bestBid: 0.50, bestAsk: 0.56 }));
    expect(m.spread).toBeCloseTo(0.06);
    expect(m.bestBid).toBe(0.50);
    expect(m.bestAsk).toBe(0.56);
  });

  it('has no spread when the book is crossed (bestBid > bestAsk)', () => {
    const m = processMarket(makeRawMarket({
      outcomePrices: JSON.stringify([0.60, 0.38]),
      bestBid: 0.60, bestAsk: 0.50,
    }));
    expect(m.spread).toBeNull();
  });

  it('coerces string values from API to numbers', () => {
    const m = processMarket(makeRawMarket({ bestBid: '0.50', bestAsk: '0.56', lastTradePrice: '0.36', volume: '2000000', volume24hr: '50000' }));
    expect(m).toMatchObject({ bestBid: 0.5, bestAsk: 0.56, lastTradePrice: 0.36, volume: 2_000_000, volume24hr: 50_000 });
  });

  it('returns null for non-numeric / Infinity field values', () => {
    const m = processMarket(makeRawMarket({ bestBid: 'N/A', bestAsk: 'bad', lastTradePrice: '', volume: '-Infinity', volume24hr: {} }));
    expect(m).toMatchObject({ bestBid: null, bestAsk: null, lastTradePrice: null, volume: null, volume24hr: null });
  });
});

// =====================================================================
// ALL_CATEGORIES
// =====================================================================

describe('categories', () => {
  const tagged = (...slugs) => makeRawMarket({ events: [{ slug: 'e', tags: slugs.map((slug) => ({ slug })) }] });

  it("are the sections Polymarket tagged the event with, never a guess from the title", () => {
    expect(processMarket(tagged('crypto', 'bitcoin', 'politics')).categories).toEqual(['Politics', 'Crypto']);
    expect(processMarket(makeRawMarket({ question: 'Will Bitcoin reach $100K?' })).categories).toEqual([]);
  });

  it('ALL_CATEGORIES has no duplicates', () => {
    expect(new Set(ALL_CATEGORIES).size).toBe(ALL_CATEGORIES.length);
  });
});
