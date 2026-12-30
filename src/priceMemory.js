/**
 * The last reliable price that the app had of each market since it was opened,
 * and when, for "was 12¢ at 14:05" once there is none. Only in memory.
 */
import { describePrice } from './utils/quotePrice';

const prices = new Map(); // marketId → { yesPrice, at }

/** This was the price at `at` (ms). An older one changes nothing. */
export function notePrice(marketId, yesPrice, at = Date.now()) {
  if (yesPrice == null || at < prices.get(marketId)?.at) return;
  prices.set(marketId, { yesPrice, at });
}

/** The reliable prices in `markets`, apart from the objects that were in `before` too. */
export function notePrices(markets, before = [], at = Date.now()) {
  for (let i = 0; i < markets.length; i++) {
    const market = markets[i];
    if (market !== before[i] && !market.closed) notePrice(market.id, market.yesPrice, at);
  }
}

/** { yesPrice, at } or null */
export const earlierPrice = (marketId) => prices.get(marketId) ?? null;

/** What to show as the price of a side now: see describePrice. */
export const priceNow = (market, side) => describePrice(market, side, { earlier: earlierPrice(market.id) });

/** For tests. */
export const forgetPrices = () => prices.clear();
