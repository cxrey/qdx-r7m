import { settledFields, withPrices } from './quotePrice';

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
 * @param {Map<string,object>} snapshot — pending updates, see mergePendingPrice
 * @param {number} seq         — flash sequence number for this tick
 * @param {Map} [baseIdx]      — buildIndexMap(base), if already built
 * @returns {{ priceChanged: boolean, flashes: Object<string,string> }}
 *   priceChanged: a price, an offer or a last trade changed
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
    const next = withPrices(m, update);
    if (next === m) continue;
    priceChanged = true;
    if (m.yesPrice != null && next.yesPrice != null && next.yesPrice !== m.yesPrice) {
      flashes[marketId] = `${next.yesPrice > m.yesPrice ? 'up' : 'down'}:${seq}`;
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
    const updated = withPrices(next[idx], update);
    if (updated === next[idx]) continue;
    if (next === markets) next = markets.slice();
    next[idx] = updated;
  }
  return next;
}

/**
 * `markets` with one of them marked as closed; the same array if it is not
 * among them or nothing changes. A result, once known, stays, and the prices
 * are what a share paid out: null as long as that is not known.
 */
export function closeMarket(markets, marketId, result = null, at = markets.findIndex((m) => m.id === marketId)) {
  const market = markets[at];
  if (!market || (market.closed && (market.result ?? null) === (result ?? market.result ?? null))) return markets;
  const known = result ?? market.result ?? null;
  return markets.with(at, { ...market, closed: true, active: false, result: known, ...settledFields(known) });
}

/**
 * Re-filter only when there is something new: prices were just applied, or
 * the markets array differs from the one last filtered (every writer to
 * rawMarkets produces a new array, so identity is a complete signal).
 */
export function shouldRefilter(priceChanged, currentMarkets, lastFilteredMarkets) {
  return priceChanged || currentMarkets !== lastFilteredMarkets;
}
