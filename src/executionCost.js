/**
 * All-in cost of buying a side: the average price you'd actually fill at,
 * plus the taker fee — the c̄ in EV = p − c̄.
 *
 * The quoted price (the middle of the best offers) is not executable: buying pays
 * at least the ask, more for size that walks the book, plus the fee.
 */

import { normalizeOrderBook } from './SpreadFrictionEngine';
import { computeFeePerShare } from './feeCalculator';
import { BOOK_PRICE_TOLERANCE } from './utils/quotePrice';

/**
 * The shares on offer for `side`, cheapest first, each with its taker fee.
 * Without a book: any number of shares at the best offer Polymarket lists
 * (`ask`), else at the quoted price plus half of `spread`, else at the quoted
 * price. The app shows a cost only from a book or an `ask`; `spread` is for
 * research/default-estimate-vs-market. Takes allInCost's options except `dollars`.
 *
 * @returns {{ offers: Array<{ price: number, fee: number, size: number }>, estimate: number|null, source: string, known: string }}
 *   offers is empty when a book was given and nobody in it sells this side
 */
export function offersFor({ side, price, ask = null, spread = null, book = null, bookSide = 'YES', feeParams = null }) {
  const hasSpread = spread != null && spread > 0;
  const estimate = ask ?? (hasSpread && price != null ? Math.min(0.999, price + spread / 2) : price);
  const known = ask != null ? 'ask' : hasSpread ? 'estimate' : 'quote';
  let levels = estimate == null ? [] : [{ price: estimate, size: Infinity }];
  let source = known;

  if (book) {
    // Binary books mirror each other: buying the book's own token lifts its
    // asks; buying the other token walks its bids at 1 − price.
    const { bids, asks } = normalizeOrderBook(book);
    levels = (side === bookSide ? asks : bids.map((b) => ({ price: 1 - b.price, size: b.size })))
      .filter((l) => l.price > 0 && l.price < 1);
    if (levels.length > 0 && price > levels[0].price + BOOK_PRICE_TOLERANCE) {
      // The price has risen past the best offer since the book was loaded,
      // so that offer is gone: don't count on filling below the price
      levels = levels.map((l) => ({ price: Math.max(l.price, price, estimate), size: l.size }));
    } else {
      source = 'book';
    }
  }
  return { offers: levels.map((l) => ({ ...l, fee: computeFeePerShare(l.price, feeParams) })), estimate, source, known };
}

/**
 * @param {object} opts
 * @param {'YES'|'NO'} opts.side — the side being bought
 * @param {number} opts.dollars — order size in dollars, fees included (the fill depends on it)
 * @param {number} opts.price — quoted price of that side (fallback)
 * @param {number|null} [opts.ask] — the best offer for that side, without its size (used without a book)
 * @param {number|null} [opts.spread] — quoted bid-ask spread (fallback: half of it is paid)
 * @param {object|null} [opts.book] — an order book ({ bids, asks }) of one token
 * @param {'YES'|'NO'} [opts.bookSide] — which token `book` belongs to
 * @param {object|null} [opts.feeParams]
 * @returns {{ cost: number, fillPrice: number, fee: number, source: 'book'|'ask'|'estimate'|'quote', bookExhausted: boolean, noSellers: boolean }}
 *   noSellers: a book was given and nobody in it sells this side, so the cost is only an estimate
 */
export function allInCost({ dollars, ...order }) {
  const { offers, estimate, source, known } = offersFor(order);
  let left = dollars > 0 ? dollars : 1;
  let shares = 0;
  let paid = 0;
  let fees = 0;
  for (const o of offers) {
    if (!(o.price > 0)) break; // no price to buy at
    const n = Math.min(o.size, left / (o.price + o.fee));
    shares += n;
    paid += n * o.price;
    fees += n * o.fee;
    left = n < o.size ? 0 : left - n * (o.price + o.fee);
    if (!(left > 0)) break;
  }

  // Nothing to buy from: the cost is only an estimate (null without a price)
  const noSellers = offers.length === 0 && order.book != null;
  const fillPrice = shares > 0 ? paid / shares : estimate;
  const fee = shares > 0 ? fees / shares : computeFeePerShare(estimate, order.feeParams);
  return {
    cost: fillPrice == null ? null : fillPrice + fee, fillPrice, fee, noSellers,
    source: noSellers ? known : source,
    bookExhausted: noSellers || (shares > 0 && left > 0),
  };
}
