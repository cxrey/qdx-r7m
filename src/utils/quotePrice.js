/**
 * When a quote's midpoint is a price. Polymarket itself shows the last traded
 * price instead once the best bid and offer are more than 10c apart: one
 * far-off order would otherwise set the price of the whole market.
 */

const MAX_MIDPOINT_SPREAD = 0.10;

/** Best bid and offer both present, and more than 10c apart. */
export function isWideQuote(bestBid, bestAsk) {
  // The margin absorbs floating point: 0.35 − 0.25 is exactly 10c
  return bestBid > 0 && bestAsk < 1 && bestAsk - bestBid > MAX_MIDPOINT_SPREAD + 1e-9;
}

/** A price something traded at, or null (never traded, missing, malformed). */
export function tradedPrice(raw) {
  const price = parseFloat(raw);
  return price > 0 && price < 1 ? price : null;
}

/** Shown wherever a market's price is marked as out of date. */
export const STALE_PRICE = 'This price is out of date: the bid and offer are more than 10c apart and no trade is known.';
