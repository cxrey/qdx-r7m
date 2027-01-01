import { normalizeOrderBook } from '../SpreadFrictionEngine';
import { formatPrice } from '../formatters';
import { BOOK_PRICE_TOLERANCE } from './quotePrice';

/** An order book older than this is out of date. */
export const BOOK_MAX_AGE = 60_000;

/** What to say when the website answered that there is none. */
export const NO_BOOK = 'Polymarket has no order book for this market.';
const RELOAD = 'The app keeps trying to load a new one.';

/** Whether a price is outside the best bid and offer of its order book, by more than they can differ. */
export function isOutside(book, price) {
  if (price == null || !book || book.none) return false;
  const { bids, asks } = normalizeOrderBook(book);
  return price < (bids[0]?.price ?? 0) - BOOK_PRICE_TOLERANCE || price > (asks[0]?.price ?? 1) + BOOK_PRICE_TOLERANCE;
}

/**
 * Why no bet can be sized from this order book, or null if it can.
 *
 * @param {object|null} book — as downloaded ({ bids, asks }), of one token; null: not there; `none`: the website has none
 * @param {string|undefined} token — its ID, without which nothing can be asked for
 * @param {boolean} failed — without a book: whether that is because a download failed
 * @param {number|null} price — that token's current price
 * @param {boolean} expired — it is older than BOOK_MAX_AGE
 */
export function orderBookProblem({ book, token, failed, price, expired }) {
  if (!token) return 'The app cannot load an order book for this market.';
  if (book?.none) return NO_BOOK;
  if (!book) return failed ? 'The order book could not be loaded. The app keeps trying.' : 'The order book is loading.';
  if (expired) return `The order book is out of date: it is more than 60 seconds old. ${RELOAD}`;
  if (isOutside(book, price)) {
    const { bids, asks } = normalizeOrderBook(book);
    const best = ([offer]) => (offer ? formatPrice(offer.price) : 'none');
    return `The order book is out of date: the price is ${formatPrice(price)}, but its best bid and offer are ${best(bids)} and ${best(asks)}. ${RELOAD}`;
  }
  return null;
}
