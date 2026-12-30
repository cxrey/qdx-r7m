/**
 * What a market's price is, and what to say when it has none.
 *
 * The website gives the best offer to buy (bid) and to sell (ask) of the first
 * outcome. Their middle is a price only when both exist and are close together:
 * between 2¢ and 95¢ nobody trades at 48.5¢. Every other case has a range, or
 * nothing, and at best a last trade.
 *
 * `yesPrice` and `noPrice` of a market are therefore null unless they can be
 * relied on: they are the middle of two close offers, or what a share paid out.
 * No other price may be used for a filter, a value, a profit or a bet.
 */
import { plainPrice, formatPrice, whenText, dayTimeText } from '../formatters';
import { sideLabel } from './outcomes';

/** The middle of offers further apart than this is not a price. */
const MAX_APART = 0.10;

/** How far a price may be outside a best bid and offer that is still current. */
export const BOOK_PRICE_TOLERANCE = 0.01 + 1e-9; // 1c, plus floating point

/** Without the noise of floating point: 1 − 0.445 is 0.555. */
const tidy = (price) => Math.round(price * 1e6) / 1e6;

/** The same price seen from the other side, or null. */
export const otherSide = (price) => (price == null ? null : tidy(1 - price));

/** A price that something can trade at, or null: missing, malformed, or 0 and 1, which stand for "no offer" and "never traded". */
export function tradedPrice(raw) {
  const price = parseFloat(raw);
  return price > 0 && price < 1 ? price : null;
}

/** Best bid and offer both present, and more than 10c apart. */
export function isWideQuote(bestBid, bestAsk) {
  // The margin absorbs floating point: 0.35 − 0.25 is exactly 10c
  return bestBid > 0 && bestAsk < 1 && Math.abs(bestAsk - bestBid) > MAX_APART + 1e-9;
}

/** The middle of a best bid and offer, or null when it is no price: one is missing, or they are too far apart. */
export function middleOf(bestBid, bestAsk) {
  return bestBid == null || bestAsk == null || isWideQuote(bestBid, bestAsk) ? null : (bestBid + bestAsk) / 2;
}

/** What a market's best offers for Yes, or null for none, make of its fields. */
export function quoteFields(bestBid, bestAsk) {
  const both = bestBid != null && bestAsk != null;
  const middle = middleOf(bestBid, bestAsk);
  const yesPrice = middle == null ? null : tidy(middle);
  return { bestBid, bestAsk, spread: both && bestAsk >= bestBid ? tidy(bestAsk - bestBid) : null, yesPrice, noPrice: otherSide(yesPrice) };
}

/** What a share of each side pays out, by the result of the market. */
export function settledFields(result) {
  const yesPrice = { YES: 1, NO: 0, VOID: 0.5 }[result] ?? null;
  return { yesPrice, noPrice: otherSide(yesPrice) };
}

/** `market` after `update`, whose undefined fields say nothing. The same object when nothing changes. */
export function withPrices(market, update) {
  // Nobody can trade in a closed market any more: only what it paid counts
  if (market.closed && update.bestBid !== undefined) return market;
  let next = market;
  for (const key of ['yesPrice', 'noPrice', 'bestBid', 'bestAsk', 'spread', 'lastTradePrice', 'lastTradeAt']) {
    if (update[key] === undefined || update[key] === (market[key] ?? null)) continue;
    if (next === market) next = { ...market };
    next[key] = update[key];
  }
  return next;
}

/** The offers for a side: the best to buy, the best to sell and the last trade; null for none. */
function offersOf(market, side) {
  const [bid, ask] = market.closed ? [null, null] : [market.bestBid ?? null, market.bestAsk ?? null];
  const last = tradedPrice(market.lastTradePrice);
  return side === 'NO' ? { bid: otherSide(ask), ask: otherSide(bid), last: otherSide(last) } : { bid, ask, last };
}

const reliablePrice = (market, side) => (side === 'NO' ? market.noPrice : market.yesPrice) ?? null;

/** The lowest and the highest that the price of a side can be, from 0 to 1. */
export function possibleRange(market, side) {
  const price = reliablePrice(market, side);
  if (price != null) return [price, price];
  const { bid, ask } = offersOf(market, side);
  return bid != null && ask != null && bid > ask ? [ask, bid] : [bid ?? 0, ask ?? 1];
}

/** The lowest offer to sell a side, or null when nobody sells it. */
export const lowestAsk = (market, side) => offersOf(market, side).ask;

/**
 * The best offer listed for a side of a processed market, or null when there is
 * none, no reliable price, or a price that has moved outside the bid and offer.
 */
export function bestOffer(market, side) {
  const { bestBid, bestAsk, yesPrice } = market;
  const moved = (bestBid != null && yesPrice < bestBid - BOOK_PRICE_TOLERANCE) || (bestAsk != null && yesPrice > bestAsk + BOOK_PRICE_TOLERANCE);
  return yesPrice == null || moved ? null : lowestAsk(market, side);
}

/** When a trade was: "14:05", or with the date, and the year when it is not this one. */
const tradeTime = (at, now) => (new Date(at).toDateString() === new Date(now).toDateString() ? whenText(at, now) : dayTimeText(at, now));

/** Where the price of a side is when it has no reliable one: "2¢ to 44.5¢", "below 25¢", "above 78¢", or null when nothing says so. */
function rangeOf({ bid, ask }) {
  if (bid != null && ask != null) return `${plainPrice(Math.min(bid, ask))} to ${plainPrice(Math.max(bid, ask))}`;
  if (ask != null) return `below ${plainPrice(ask)}`;
  return bid != null ? `above ${plainPrice(bid)}` : null;
}

/**
 * What to show as the price of a side.
 *
 * @param {object} market — a processed market
 * @param {'YES'|'NO'} side
 * @param {object} [opts]
 * @param {{ yesPrice: number, at: number }|null} [opts.earlier] — the last reliable price, see priceMemory.js
 * @param {number} [opts.now] — ms
 * @returns {{ reliable: boolean, main: string, note: string, time: string, text: string, range: string, why: string, hover: string }}
 *   main, note and time: "2¢", "last trade" and "14:05", the last two empty when they do not
 *   apply; text: all three; range: the same without the last trade, unless that is all there
 *   is; why: a sentence that explains it; hover: all there is to say
 */
export function describePrice(market, side, { earlier = null, now = Date.now() } = {}) {
  const price = reliablePrice(market, side);
  const { bid, ask, last } = offersOf(market, side);
  const name = sideLabel(market, side);
  const label = name === 'Yes' || name === 'No' ? '' : `${name}. `;
  if (price != null) {
    const text = formatPrice(price);
    const won = { YES: 'Yes won', NO: 'No won', VOID: 'nobody won' }[market.result];
    const why = market.closed
      ? `The market has closed${won ? ` and ${won}` : ''}, so this is what a share pays.`
      : `The middle of the best offer to buy${bid == null ? '' : ` (${plainPrice(bid)})`} and the best offer to sell${ask == null ? '' : ` (${plainPrice(ask)})`}, which are no more than 10¢ apart.`;
    return { reliable: true, main: text, note: '', time: '', text, range: text, why, hover: label + why };
  }

  const at = last == null ? null : market.lastTradeAt ?? null;
  const time = at == null ? '' : tradeTime(at, now);
  const range = rangeOf({ bid, ask });
  const oneSided = (bid == null) !== (ask == null);
  const traded = last != null && !oneSided;
  const main = traded ? plainPrice(last) : range ?? 'no price';
  const note = traded ? 'last trade' : '';

  let why;
  if (oneSided) {
    why = ask != null
      ? `No reliable price: nobody offers to buy, and the lowest offer to sell is ${plainPrice(ask)}`
      : `No reliable price: nobody offers to sell, and the highest offer to buy is ${plainPrice(bid)}`;
    why += last == null ? ', and no trade is known.' : '.';
  } else if (range) {
    why = last != null
      ? `No reliable price: the best offers to buy and to sell are too far apart (${range}), so this is what the last trade was made at.`
      : 'No reliable price: the best offers to buy and to sell are more than 10¢ apart, and no trade is known.';
  } else {
    why = `No reliable price: ${market.closed ? 'the market has closed, and its result is not known here yet' : 'nobody offers to buy or to sell'}`
      + (last != null ? ', so this is what the last trade was made at.' : ', and no trade is known.');
  }
  const lastTrade = oneSided && last != null ? ` Last trade: ${plainPrice(last)}${time && `, ${time}`}.` : '';
  const was = earlier && !market.closed ? ` The last reliable price was ${plainPrice(side === 'NO' ? otherSide(earlier.yesPrice) : earlier.yesPrice)} at ${whenText(earlier.at, now)}.` : '';
  const shownTime = traded ? time : '';
  const text = [main, note, shownTime].filter(Boolean).join(' ');
  return { reliable: false, main, note, time: shownTime, text, range: range ?? text, why, hover: label + why + lastTrade + was };
}
