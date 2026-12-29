/**
 * Merge a {yesPrice, noPrice} update into the pending-price map that App's
 * throttle drains into rawMarkets. A side that is not a number keeps the value
 * already pending for that market. `priceStale` marks (true) or clears (false)
 * the market's price as out of date; undefined leaves the mark as it is.
 */
export function mergePendingPrice(pending, marketId, { yesPrice, noPrice, priceStale }) {
  const merged = pending.get(marketId) ?? {};
  if (Number.isFinite(yesPrice)) merged.yesPrice = yesPrice;
  if (Number.isFinite(noPrice)) merged.noPrice = noPrice;
  if (priceStale != null) merged.priceStale = priceStale;
  pending.set(marketId, merged);
}
