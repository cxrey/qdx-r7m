/**
 * What an order book says: the best bid and offer, what an order of a given
 * size would fill at, and how much is on offer near the best prices.
 */
import { middleOf } from './utils/quotePrice';

// --- Order Book Normalization ---

/**
 * Parse, filter, and sort raw order book data once.
 * Returns pre-processed bids (desc by price) and asks (asc by price).
 * Accepts raw or already-normalized data (idempotent).
 * @param {{ bids: Array, asks: Array }} orderBook
 * @returns {{ bids: Array<{price: number, size: number}>, asks: Array<{price: number, size: number}> } | null}
 */
export function normalizeOrderBook(orderBook) {
  if (!orderBook) return null;

  // Internal sentinel — set only by this function. Callers should never construct
  // objects with _normalized: true; doing so with string-priced entries will break.
  if (orderBook._normalized) return orderBook;

  const bids = (orderBook.bids || [])
    .map((b) => ({ price: parseFloat(b.price), size: parseFloat(b.size) }))
    .filter((b) => b.price > 0 && b.price < 1 && b.size > 0)
    .sort((a, b) => b.price - a.price);
  const asks = (orderBook.asks || [])
    .map((a) => ({ price: parseFloat(a.price), size: parseFloat(a.size) }))
    .filter((a) => a.price > 0 && a.price < 1 && a.size > 0)
    .sort((a, b) => a.price - b.price);

  return { bids, asks, _normalized: true };
}

// --- Best Prices ---

/** The best bid and offer of a raw or normalized order book; null for a side without offers. */
export function bestOf(orderBook) {
  const { bids, asks } = normalizeOrderBook(orderBook);
  return { bestBid: bids[0]?.price ?? null, bestAsk: asks[0]?.price ?? null };
}

// --- Core Spread ---

/**
 * The best bid and offer of a raw or normalized order book, or null when a
 * side is empty or the bid is above the offer (which is no real spread).
 * @param {{ bids: Array, asks: Array }} orderBook
 * @returns {{ bestBid: number, bestAsk: number, midpoint: number|null, absoluteSpread: number } | null}
 *   midpoint: null when it is no price, see middleOf
 */
export function calculateSpread(orderBook) {
  const norm = normalizeOrderBook(orderBook);
  if (!norm || norm.bids.length === 0 || norm.asks.length === 0) return null;

  const bestBid = norm.bids[0].price;  // sorted desc
  const bestAsk = norm.asks[0].price;  // sorted asc
  if (bestBid > bestAsk) return null;
  const midpoint = middleOf(bestBid, bestAsk);
  const absoluteSpread = bestAsk - bestBid;

  return { bestBid, bestAsk, midpoint, absoluteSpread };
}

// --- Fill Simulation ---

/**
 * Simulate walking the order book to fill a given dollar amount.
 * @param {{ bids: Array, asks: Array }} orderBook
 * @param {"BUY_YES" | "BUY_NO"} side
 * @param {number} entrySize - Dollar amount to fill
 * @returns {object | null} null when the side being bought has no offers. An
 *   empty or distant opposite side only leaves the midpoint (and costs relative to it) null.
 */
export function simulateFill(orderBook, side, entrySize) {
  if (!orderBook || entrySize <= 0) return null;

  const norm = normalizeOrderBook(orderBook);
  if (!norm || (side === 'BUY_YES' ? norm.asks : norm.bids).length === 0) return null;

  const bestBid = norm.bids[0]?.price;
  const bestAsk = norm.asks[0]?.price;
  const midpoint = middleOf(bestBid, bestAsk);

  if (side === 'BUY_YES') {
    // Lift asks — already sorted ascending by price
    const asks = norm.asks;

    let totalCost = 0;
    let totalShares = 0;
    let remainingDollars = entrySize;
    let levelsConsumed = 0;

    for (const level of asks) {
      levelsConsumed++;
      const levelCost = level.size * level.price;

      if (remainingDollars >= levelCost) {
        totalCost += levelCost;
        totalShares += level.size;
        remainingDollars -= levelCost;
      } else {
        const sharesFillable = remainingDollars / level.price;
        totalCost += remainingDollars;
        totalShares += sharesFillable;
        remainingDollars = 0;
        break;
      }
    }

    const averageFillPrice = totalShares > 0 ? totalCost / totalShares : bestAsk;
    const slippage = averageFillPrice - bestAsk;
    const midpointPrice = midpoint;
    const spreadCost = midpointPrice != null ? averageFillPrice - midpointPrice : null;
    const frictionPct = spreadCost == null ? null : averageFillPrice > 0 ? spreadCost / averageFillPrice : 0;

    return {
      side,
      entrySize,
      averageFillPrice,
      midpointPrice,
      spreadCost,
      slippage,
      totalFriction: spreadCost,
      frictionPct,
      totalShares,
      levelsConsumed,
      bookExhausted: remainingDollars > 0,
      unfilled: remainingDollars,
    };
  }

  if (side === 'BUY_NO') {
    // Hit bids on yes book — already sorted descending by price
    const bids = norm.bids;

    let totalCost = 0;
    let totalShares = 0;
    let remainingDollars = entrySize;
    let levelsConsumed = 0;

    for (const level of bids) {
      const noPrice = 1 - level.price;
      if (noPrice <= 0) continue;
      levelsConsumed++;
      const levelCost = level.size * noPrice;

      if (remainingDollars >= levelCost) {
        totalShares += level.size;
        totalCost += levelCost;
        remainingDollars -= levelCost;
      } else {
        const sharesFillable = remainingDollars / noPrice;
        totalShares += sharesFillable;
        totalCost += remainingDollars;
        remainingDollars = 0;
        break;
      }
    }

    const bestNoPrice = 1 - bestBid;
    const averageFillPrice = totalShares > 0 ? totalCost / totalShares : bestNoPrice;
    const slippage = averageFillPrice - bestNoPrice;
    const midpointNoPrice = midpoint != null ? 1 - midpoint : null;
    const spreadCost = midpointNoPrice != null ? averageFillPrice - midpointNoPrice : null;
    const frictionPct = spreadCost == null ? null : averageFillPrice > 0 ? spreadCost / averageFillPrice : 0;

    return {
      side,
      entrySize,
      averageFillPrice,
      midpointPrice: midpointNoPrice,
      spreadCost,
      slippage,
      totalFriction: spreadCost,
      frictionPct,
      totalShares,
      levelsConsumed,
      bookExhausted: remainingDollars > 0,
      unfilled: remainingDollars,
    };
  }

  return null;
}

// --- Depth Metrics ---

const NEAR = 0.05 + 1e-9; // 5¢, plus floating point

/**
 * Summarize order book depth within 5¢ of best bid/ask.
 * @param {{ bids: Array, asks: Array }} orderBook
 * @returns {object | null}
 */
export function calculateDepthMetrics(orderBook) {
  const norm = normalizeOrderBook(orderBook);
  if (!norm || norm.bids.length === 0 || norm.asks.length === 0) return null;

  const bestBid = norm.bids[0].price;
  const bestAsk = norm.asks[0].price;

  const bids = norm.bids;
  const asks = norm.asks;

  // Dollar depth within 5¢ of best bid/ask
  const bidDepthAt5c = bids
    .filter((b) => bestBid - b.price <= NEAR)
    .reduce((sum, b) => sum + b.size * b.price, 0);

  const askDepthAt5c = asks
    .filter((a) => a.price - bestAsk <= NEAR)
    .reduce((sum, a) => sum + a.size * a.price, 0);

  const totalNearDepth = bidDepthAt5c + askDepthAt5c;
  const depthImbalance = totalNearDepth > 0 ? bidDepthAt5c / totalNearDepth : 0.5;

  return {
    bidDepthAt5c,
    askDepthAt5c,
    totalNearDepth,
    depthImbalance,
    bidLevels: bids.length,
    askLevels: asks.length,
  };
}

/** The same book seen from the other token: buying Yes at 40¢ is selling No at 60¢. */
export function mirrorBook(orderBook) {
  const flip = (levels) => (levels ?? []).map((l) => ({ price: 1 - parseFloat(l.price), size: l.size }));
  return orderBook && { bids: flip(orderBook.asks), asks: flip(orderBook.bids) };
}
