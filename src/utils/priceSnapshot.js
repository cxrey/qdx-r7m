/**
 * Pure helpers for App's 1s price throttle tick. Kept out of the component
 * so the decisions (what changed, what flashes, whether to re-filter) are
 * unit-testable without rendering.
 */

/** marketId → array index. O(n); built once per tick. */
export function buildIndexMap(markets) {
  const map = new Map();
  for (let i = 0; i < markets.length; i++) map.set(markets[i].id, i);
  return map;
}

/**
 * Compare a pending-price snapshot against the displayed markets.
 *
 * @param {object[]} base      — markets array currently rendered
 * @param {Map<string,{yesPrice?:number,noPrice?:number,priceStale?:boolean}>} snapshot — pending updates
 * @param {number} seq         — flash sequence number for this tick
 * @param {Map} [baseIdx]      — buildIndexMap(base), if already built
 * @returns {{ priceChanged: boolean, flashes: Object<string,string> }}
 *   priceChanged: a price, or whether it is out of date, changed
 *   flashes: marketId → 'up:<seq>' | 'down:<seq>' for markets whose YES price
 *   moved. The sequence number makes consecutive same-direction moves
 *   distinct values, so each one re-triggers the row animation.
 */
export function diffPriceSnapshot(base, snapshot, seq, baseIdx = buildIndexMap(base)) {
  let priceChanged = false;
  const flashes = {};
  for (const [marketId, update] of snapshot) {
    const m = base[baseIdx.get(marketId)];
    if (!m) continue;
    const newYes = update.yesPrice ?? m.yesPrice;
    const newNo = update.noPrice ?? m.noPrice;
    if (newYes === m.yesPrice && newNo === m.noPrice && !staleMarkChanged(m, update)) continue;
    priceChanged = true;
    if (m.yesPrice != null && newYes !== m.yesPrice) {
      flashes[marketId] = `${newYes > m.yesPrice ? 'up' : 'down'}:${seq}`;
    }
  }
  return { priceChanged, flashes };
}

/** `markets` with the pending prices applied; the same array if none changed, and the same object for a market that did not. */
export function applyPrices(markets, snapshot, idxMap = buildIndexMap(markets)) {
  let next = markets;
  for (const [marketId, update] of snapshot) {
    const idx = idxMap.get(marketId);
    if (idx == null) continue;
    const m = next[idx];
    const yesPrice = update.yesPrice ?? m.yesPrice;
    const noPrice = update.noPrice ?? m.noPrice;
    const staleChanged = staleMarkChanged(m, update);
    if (yesPrice === m.yesPrice && noPrice === m.noPrice && !staleChanged) continue;
    if (next === markets) next = markets.slice();
    next[idx] = { ...m, yesPrice, noPrice, ...(staleChanged && { priceStale: update.priceStale }) };
  }
  return next;
}

/**
 * `markets` with one of them marked as closed; the same array if it is not
 * among them or nothing changes. A result, once known, stays.
 */
export function closeMarket(markets, marketId, result = null, at = markets.findIndex((m) => m.id === marketId)) {
  const market = markets[at];
  if (!market || (market.closed && (market.result ?? null) === (result ?? market.result ?? null))) return markets;
  return markets.with(at, { ...market, closed: true, active: false, result: result ?? market.result ?? null });
}

/** Whether `update` marks a price as out of date, or clears that mark. */
export function staleMarkChanged(market, update) {
  return update.priceStale != null && update.priceStale !== Boolean(market.priceStale);
}

/**
 * Re-filter only when there is something new: prices were just applied, or
 * the markets array differs from the one last filtered (every writer to
 * rawMarkets produces a new array, so identity is a complete signal).
 */
export function shouldRefilter(priceChanged, currentMarkets, lastFilteredMarkets) {
  return priceChanged || currentMarkets !== lastFilteredMarkets;
}
