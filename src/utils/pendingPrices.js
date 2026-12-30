/**
 * Merge an update into the pending-price map that App's throttle drains into
 * rawMarkets. It can have any of
 *   yesPrice, noPrice, bestBid, bestAsk, spread: from an order book or its best
 *     offers (see quoteFields), or what a share paid out
 *   lastTradePrice, lastTradeAt: a trade
 * null: the website has none. A field that is missing keeps the value already
 * pending for that market.
 */
export function mergePendingPrice(pending, marketId, update) {
  const merged = pending.get(marketId) ?? {};
  for (const [key, value] of Object.entries(update)) {
    if (value === null || Number.isFinite(value)) merged[key] = value;
  }
  pending.set(marketId, merged);
}
