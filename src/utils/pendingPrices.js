/**
 * Merge a {yesPrice, noPrice} update into the pending-price map that App's
 * throttle drains into rawMarkets. Null/undefined sides keep the value
 * already pending for that market. `priceStale` marks (true) or clears (false)
 * the market's price as out of date; undefined leaves the mark as it is.
 */
export function mergePendingPrice(pending, marketId, { yesPrice, noPrice, priceStale }) {
  const existing = pending.get(marketId);
  if (existing) {
    if (yesPrice != null) existing.yesPrice = yesPrice;
    if (noPrice != null) existing.noPrice = noPrice;
    if (priceStale != null) existing.priceStale = priceStale;
  } else {
    pending.set(marketId, { yesPrice, noPrice, priceStale });
  }
}
