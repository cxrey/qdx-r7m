import { normalizeOrderBook } from '../SpreadFrictionEngine';
import { formatPrice } from '../formatters';

/** An order book older than this is out of date. */
export const BOOK_MAX_AGE = 60_000;

/** How far the price may be outside the best bid and offer of a current book. */
export const BOOK_PRICE_TOLERANCE = 0.01 + 1e-9; // 1c, plus floating point

const RELOAD = 'Press ↻ next to Market Depth to reload it.';

/**
 * Why no bet can be sized from this order book, or null if it can.
 *
 * @param {object|null} book — as downloaded ({ bids, asks }), of one token
 * @param {number|null} price — that token's current price
 * @param {number|null} fetchedAt — when it was downloaded; null = not yet
 * @param {boolean} expired — it is older than BOOK_MAX_AGE
 */
export function orderBookProblem({ book, price, loading, error, fetchedAt, expired }) {
  if (error) return `The order book could not be loaded. ${RELOAD}`;
  if (loading || fetchedAt == null) return 'The order book is loading.';
  if (!book) return `The order book could not be loaded, or this market has none. ${RELOAD}`;
  if (expired) return `The order book is out of date: it is more than 60 seconds old. ${RELOAD}`;

  const { bids, asks } = normalizeOrderBook(book);
  const bestBid = bids[0]?.price ?? 0;
  const bestAsk = asks[0]?.price ?? 1;
  if (price < bestBid - BOOK_PRICE_TOLERANCE || price > bestAsk + BOOK_PRICE_TOLERANCE) {
    return `The order book is out of date: the price is ${formatPrice(price)}, but its best bid and offer are `
      + `${bids.length ? formatPrice(bestBid) : 'none'} and ${asks.length ? formatPrice(bestAsk) : 'none'}. ${RELOAD}`;
  }
  return null;
}
