import { describe, it, expect } from 'vitest';
import {
  normalizeOrderBook,
  calculateSpread,
  simulateFill,
  calculateDepthMetrics,
} from '../SpreadFrictionEngine.js';

// ─── Helpers ──────────────────────────────────────────────────────

function makeBook(bids, asks) {
  return {
    bids: bids.map(([price, size]) => ({ price: String(price), size: String(size) })),
    asks: asks.map(([price, size]) => ({ price: String(price), size: String(size) })),
  };
}

// ─── 1. normalizeOrderBook() ──────────────────────────────────────

describe('normalizeOrderBook', () => {
  it('returns null for null input', () => {
    expect(normalizeOrderBook(null)).toBeNull();
  });

  it('parses string prices and sizes to numbers', () => {
    const book = makeBook([[0.55, 100]], [[0.58, 200]]);
    const norm = normalizeOrderBook(book);
    expect(norm.bids[0].price).toBe(0.55);
    expect(norm.asks[0].size).toBe(200);
  });

  it('filters out entries with NaN price or zero size', () => {
    const book = {
      bids: [
        { price: '0.50', size: '100' },
        { price: 'bad', size: '50' },
        { price: '0.45', size: '0' },
      ],
      asks: [{ price: '0.55', size: '100' }],
    };
    const norm = normalizeOrderBook(book);
    expect(norm.bids.length).toBe(1);
    expect(norm.bids[0].price).toBe(0.50);
  });

  it('sorts bids descending by price', () => {
    const book = makeBook([[0.40, 10], [0.50, 20], [0.45, 15]], [[0.55, 100]]);
    const norm = normalizeOrderBook(book);
    expect(norm.bids[0].price).toBe(0.50);
    expect(norm.bids[1].price).toBe(0.45);
    expect(norm.bids[2].price).toBe(0.40);
  });

  it('sorts asks ascending by price', () => {
    const book = makeBook([[0.50, 10]], [[0.60, 10], [0.55, 20], [0.58, 15]]);
    const norm = normalizeOrderBook(book);
    expect(norm.asks[0].price).toBe(0.55);
    expect(norm.asks[1].price).toBe(0.58);
    expect(norm.asks[2].price).toBe(0.60);
  });

  it('is idempotent — re-normalizing returns the same object', () => {
    const book = makeBook([[0.50, 100]], [[0.55, 100]]);
    const norm1 = normalizeOrderBook(book);
    const norm2 = normalizeOrderBook(norm1);
    expect(norm2).toBe(norm1); // same reference
  });

  it('handles missing bids array', () => {
    const norm = normalizeOrderBook({ asks: [{ price: '0.55', size: '100' }] });
    expect(norm.bids).toEqual([]);
    expect(norm.asks.length).toBe(1);
  });
});

// ─── 2. calculateSpread() ─────────────────────────────────────────

describe('calculateSpread', () => {
  it('returns null for null order book', () => {
    expect(calculateSpread(null)).toBeNull();
  });

  it('returns null when bids are empty', () => {
    expect(calculateSpread({ bids: [], asks: [{ price: '0.55', size: '100' }] })).toBeNull();
  });

  it('returns null when asks are empty', () => {
    expect(calculateSpread({ bids: [{ price: '0.50', size: '100' }], asks: [] })).toBeNull();
  });

  it('calculates correct spread metrics', () => {
    const book = makeBook([[0.50, 100]], [[0.55, 100]]);
    const spread = calculateSpread(book);
    expect(spread.bestBid).toBe(0.50);
    expect(spread.bestAsk).toBe(0.55);
    expect(spread.midpoint).toBeCloseTo(0.525, 4);
    expect(spread.absoluteSpread).toBeCloseTo(0.05, 4);
  });

  it('handles tight spread correctly', () => {
    const book = makeBook([[0.60, 500]], [[0.61, 500]]);
    const spread = calculateSpread(book);
    expect(spread.absoluteSpread).toBeCloseTo(0.01, 4);
  });
});

// ─── 3. simulateFill() ───────────────────────────────────────────

describe('simulateFill', () => {
  it('returns null for null order book', () => {
    expect(simulateFill(null, 'BUY_YES', 100)).toBeNull();
  });

  it('returns null for zero entry size', () => {
    const book = makeBook([[0.50, 100]], [[0.55, 100]]);
    expect(simulateFill(book, 'BUY_YES', 0)).toBeNull();
  });

  it('returns null for negative entry size', () => {
    const book = makeBook([[0.50, 100]], [[0.55, 100]]);
    expect(simulateFill(book, 'BUY_YES', -10)).toBeNull();
  });

  it('returns null for unknown side', () => {
    const book = makeBook([[0.50, 100]], [[0.55, 100]]);
    expect(simulateFill(book, 'SELL_YES', 100)).toBeNull();
  });

  it('BUY_YES: fills entirely at best ask for small order', () => {
    const book = makeBook([[0.50, 1000]], [[0.55, 1000]]);
    const fill = simulateFill(book, 'BUY_YES', 10);
    expect(fill.averageFillPrice).toBeCloseTo(0.55, 4);
    expect(fill.slippage).toBeCloseTo(0, 4);
    expect(fill.bookExhausted).toBe(false);
    expect(fill.unfilled).toBeCloseTo(0, 4);
    expect(fill.side).toBe('BUY_YES');
  });

  it('BUY_YES: walks the book across multiple levels', () => {
    // asks: 100 shares at 0.55, 100 shares at 0.60
    const book = makeBook([[0.50, 1000]], [[0.55, 100], [0.60, 100]]);
    // Trying to buy $100 worth: 100 shares * 0.55 = $55 at first level, remaining $45 at 0.60 = 75 shares
    const fill = simulateFill(book, 'BUY_YES', 100);
    expect(fill.averageFillPrice).toBeGreaterThan(0.55);
    expect(fill.averageFillPrice).toBeLessThan(0.60);
    expect(fill.levelsConsumed).toBe(2);
    expect(fill.slippage).toBeGreaterThan(0);
  });

  it('BUY_YES: detects book exhaustion', () => {
    const book = makeBook([[0.50, 10]], [[0.55, 10]]); // only 10*0.55=$5.50 on ask
    const fill = simulateFill(book, 'BUY_YES', 100);
    expect(fill.bookExhausted).toBe(true);
    expect(fill.unfilled).toBeGreaterThan(0);
  });

  it('BUY_NO: fills by hitting bids on the yes book', () => {
    const book = makeBook([[0.60, 1000]], [[0.65, 1000]]);
    // noPrice = 1 - 0.60 = 0.40
    const fill = simulateFill(book, 'BUY_NO', 10);
    expect(fill.side).toBe('BUY_NO');
    expect(fill.averageFillPrice).toBeCloseTo(0.40, 4); // 1 - bestBid
    expect(fill.bookExhausted).toBe(false);
  });

  it('BUY_NO: walks multiple bid levels', () => {
    // bids descending: 100 at 0.70, 100 at 0.65
    // noPrices: 0.30, 0.35
    const book = makeBook([[0.70, 100], [0.65, 100]], [[0.75, 1000]]);
    const fill = simulateFill(book, 'BUY_NO', 50);
    // First level: 100 * 0.30 = $30, second level: remaining $20 at 0.35
    expect(fill.averageFillPrice).toBeGreaterThan(0.30);
    expect(fill.levelsConsumed).toBe(2);
  });

  it('BUY_NO: skips bid levels where noPrice <= 0', () => {
    // bid at price 1.0 means noPrice = 0, should skip
    const book = makeBook([[1.0, 100], [0.60, 100]], [[0.65, 100]]);
    const fill = simulateFill(book, 'BUY_NO', 10);
    expect(fill.averageFillPrice).toBeCloseTo(0.40, 4);
    expect(fill.levelsConsumed).toBe(1); // only the 0.60 level counts
  });

  it('BUY_YES: frictionPct calculated correctly', () => {
    const book = makeBook([[0.50, 1000]], [[0.55, 1000]]);
    const fill = simulateFill(book, 'BUY_YES', 10);
    // midpoint = 0.525, spreadCost = 0.55 - 0.525 = 0.025, frictionPct = 0.025/0.55
    expect(fill.frictionPct).toBeCloseTo(0.025 / 0.55, 4);
  });
});

// ─── 4. calculateDepthMetrics() ───────────────────────────────────

describe('calculateDepthMetrics', () => {
  it('returns null for null order book', () => {
    expect(calculateDepthMetrics(null)).toBeNull();
  });

  it('returns null for empty bids', () => {
    expect(calculateDepthMetrics({ bids: [], asks: [{ price: '0.55', size: '100' }] })).toBeNull();
  });

  it('computes depth within 5 cents of best bid/ask', () => {
    const book = makeBook(
      [[0.50, 100], [0.48, 200], [0.40, 500]], // 0.40 is outside 5c of 0.50
      [[0.55, 150], [0.58, 100], [0.65, 300]], // 0.65 is outside 5c of 0.55
    );
    const depth = calculateDepthMetrics(book);
    // bidDepthAt5c: 100*0.50 + 200*0.48 = 50 + 96 = 146
    expect(depth.bidDepthAt5c).toBeCloseTo(146, 1);
    // askDepthAt5c: 150*0.55 + 100*0.58 = 82.5 + 58 = 140.5
    expect(depth.askDepthAt5c).toBeCloseTo(140.5, 1);
    expect(depth.totalNearDepth).toBeCloseTo(286.5, 1);
  });

  it('calculates depth imbalance ratio', () => {
    const book = makeBook([[0.50, 100]], [[0.55, 100]]);
    const depth = calculateDepthMetrics(book);
    const bidD = 100 * 0.50;
    const askD = 100 * 0.55;
    expect(depth.depthImbalance).toBeCloseTo(bidD / (bidD + askD), 4);
  });

  it('reports correct bid and ask level counts', () => {
    const book = makeBook([[0.50, 10], [0.48, 10], [0.45, 10]], [[0.55, 10]]);
    const depth = calculateDepthMetrics(book);
    expect(depth.bidLevels).toBe(3);
    expect(depth.askLevels).toBe(1);
  });
});
