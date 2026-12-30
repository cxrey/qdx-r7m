import { normalizeOrderBook } from '../SpreadFrictionEngine';
import { formatPrice } from '../formatters';
import { BOOK_PRICE_TOLERANCE } from './quotePrice';

/** An order book older than this is out of date. */
export const BOOK_MAX_AGE = 60_000;

/** What to say when the website answered that there is none. */
export const NO_BOOK = 'Polymarket has no order book for this market.';
const RELOAD = 'Press ↻ next to Market Depth to reload it.';

/**
 * Why no bet can be sized from this order book, or null if it can.
 *
 * @param {object|null} book — as downloaded ({ bids, asks }), of one token; null: that failed; `none`: the website has none
 * @param {number|null} price — that token's current price
 * @param {number|null} fetchedAt — when it was downloaded; null = not yet
 * @param {boolean} expired — it is older than BOOK_MAX_AGE
 */
export function orderBookProblem({ book, price, loading, error, fetchedAt, expired }) {
  if (book?.none) return NO_BOOK;
  if (error) return `The order book could not be loaded. ${RELOAD}`;
  if (loading || fetchedAt == null) return 'The order book is loading.';
  if (!book) return `The order book could not be loaded. ${RELOAD}`;
  if (expired) return `The order book is out of date: it is more than 60 seconds old. ${RELOAD}`;

  const { bids, asks } = normalizeOrderBook(book);
  const bestBid = bids[0]?.price ?? 0;
  const bestAsk = asks[0]?.price ?? 1;
  if (price != null && (price < bestBid - BOOK_PRICE_TOLERANCE || price > bestAsk + BOOK_PRICE_TOLERANCE)) {
    return `The order book is out of date: the price is ${formatPrice(price)}, but its best bid and offer are `
      + `${bids.length ? formatPrice(bestBid) : 'none'} and ${asks.length ? formatPrice(bestAsk) : 'none'}. ${RELOAD}`;
  }
  return null;
}
