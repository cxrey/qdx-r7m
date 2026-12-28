/**
 * All-in cost of buying a side: the average price you'd actually fill at,
 * plus the taker fee — the c̄ in EV = p − c̄ and Kelly f* = (p − c̄)/(1 − c̄).
 *
 * The quoted price (outcomePrices / live mid) is not executable: buying pays
 * at least the ask, more for size that walks the book, plus the fee.
 */

import { simulateFill } from './SpreadFrictionEngine';
import { computeFeePerShare } from './feeCalculator';
import { BOOK_PRICE_TOLERANCE } from './utils/orderBookStatus';

/**
 * @param {object} opts
 * @param {'YES'|'NO'} opts.side — the side being bought
 * @param {number} opts.dollars — order size in dollars (the fill depends on it)
 * @param {number} opts.price — quoted price of that side (fallback)
 * @param {number|null} [opts.spread] — quoted bid-ask spread (fallback: half of it is paid)
 * @param {object|null} [opts.book] — an order book ({ bids, asks }) of one token
 * @param {'YES'|'NO'} [opts.bookSide] — which token `book` belongs to
 * @param {object|null} [opts.feeParams]
 * @returns {{ cost: number, fillPrice: number, fee: number, source: 'book'|'estimate'|'quote', bookExhausted: boolean, noSellers: boolean }}
 *   noSellers: a book was given and nobody in it sells this side, so the cost is only an estimate
 */
export function allInCost({ side, dollars, price, spread = null, book = null, bookSide = 'YES', feeParams = null }) {
  // Without a usable offer: the quoted price plus half the spread (the estimated ask)
  const hasSpread = spread != null && spread > 0;
  let fillPrice = hasSpread ? Math.min(0.999, price + spread / 2) : price;
  let source = hasSpread ? 'estimate' : 'quote';
  let bookExhausted = false;
  let noSellers = false;

  if (book) {
    // Binary books mirror each other: buying the book's own token lifts its
    // asks; buying the other token walks its bids at 1 − price.
    const fill = simulateFill(book, side === bookSide ? 'BUY_YES' : 'BUY_NO', Math.max(dollars, 1));
    if (!(fill?.totalShares > 0)) {
      noSellers = true;
      bookExhausted = true;
    } else if (fill.averageFillPrice > 0 && fill.averageFillPrice < 1) {
      bookExhausted = fill.bookExhausted;
      // When the price has risen past the best offer since the book was
      // loaded, that offer is gone: don't count on filling below the price
      const bestOffer = fill.averageFillPrice - fill.slippage;
      if (!(price > bestOffer + BOOK_PRICE_TOLERANCE) || fill.averageFillPrice > fillPrice) {
        fillPrice = fill.averageFillPrice;
        source = 'book';
      }
    }
  }

  const fee = computeFeePerShare(fillPrice, feeParams);
  return { cost: fillPrice + fee, fillPrice, fee, source, bookExhausted, noSellers };
}
