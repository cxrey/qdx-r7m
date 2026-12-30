import { feeCents } from '../feeCalculator';
import { VOLUME_FILTER_MAX, DAYS_FILTER_MAX } from '../filterDefaults';
import { MS_PER_DAY } from '../engineConfig';
import { perfStart, perfEnd } from '../perfMonitor';
import { possibleRange } from './quotePrice';

/**
 * What each sort option orders by; any other leaves the order as it is. An
 * unknown value counts as 0, and an unknown end date as today. An unknown price,
 * or fee because of it, has no place among the others: those come last.
 */
const SORT_VALUES = {
  volume24hr: (m) => m.volume24hr,
  volume: (m) => m.volume,
  daysLeft: (m, now) => Date.parse(m.endDateIso) - now,
  yesPrice: (m) => m.yesPrice,
  noPrice: (m) => m.noPrice,
  fee: (m) => feeCents(m.yesPrice, m.feeParams),
};
const UNKNOWN_LAST = new Set(['yesPrice', 'noPrice', 'fee']);

/** A price in cents, without the floating point error of 0.29 × 100. */
const cents = (price) => Math.round(price * 1e8) / 1e6;

const [OUTSIDE, PARTLY, INSIDE] = [1, 2, 3];
/** Where everything that the price of a side can be is, against the limits in cents. */
function placeIn(market, side, [min, max]) {
  const [low, high] = possibleRange(market, side).map(cents);
  if (high < min || low > max) return OUTSIDE;
  return low >= min && high <= max ? INSIDE : PARTLY;
}

/** The codes of makeFilter for a market whose possible price range is only partly inside the limits. */
export const isPartlyInside = (code) => code === 'yesRange' || code === 'noRange';

/**
 * What the filters say about a market: the first thing that keeps it out of the
 * list ('volume', 'yesPrice', 'noPrice', 'daysLeft', 'category' or 'held'), or
 * null when it passes. listReasons.js has the words for them.
 *
 * A market without a reliable price has a range that its price can be in. It
 * passes when all of that is inside the limits, and 'yesRange' or 'noRange' is
 * said when only a part is, and nothing else keeps it out.
 *
 * @param {object} filters
 * @param {object} portfolio — { hasPortfolio, isMarketHeld }
 */
export function makeFilter(filters, portfolio, now = Date.now()) {
  // Pre-convert to a Set for O(1) lookups in the hot loop
  const categorySet = filters.categories.length > 0 ? new Set(filters.categories) : null;
  const hidesHeld = filters.hideHeld && portfolio.hasPortfolio;
  const [minVolume, maxVolume] = filters.volumeRange;
  // "N days left" is rounded up, so at least N means more than N − 1. End dates
  // are ISO text, which sorts by date.
  const [minDays, maxDays] = filters.daysLeftRange;
  const endsAfter = minDays > 0 ? new Date(now + (minDays - 1) * MS_PER_DAY).toISOString() : null;
  const endsBy = maxDays < DAYS_FILTER_MAX ? new Date(now + maxDays * MS_PER_DAY).toISOString() : null;

  const limitsOf = ([min, max]) => (min > 0 || max < 100 ? [min, max] : null);
  const yesLimits = limitsOf(filters.yesPriceRange);
  const noLimits = limitsOf(filters.noPriceRange);

  // Cheapest checks first
  return (m) => {
    if (minVolume > 0 && !(m.volume >= minVolume)) return 'volume';
    if (maxVolume < VOLUME_FILTER_MAX && !(m.volume <= maxVolume)) return 'volume';
    const yes = yesLimits && placeIn(m, 'YES', yesLimits);
    if (yes === OUTSIDE) return 'yesPrice';
    const no = noLimits && placeIn(m, 'NO', noLimits);
    if (no === OUTSIDE) return 'noPrice';
    if (m.endDateIso != null) {
      if (endsAfter != null && m.endDateIso <= endsAfter) return 'daysLeft';
      if (endsBy != null && m.endDateIso > endsBy) return 'daysLeft';
    }
    // A market can have several categories: any of the chosen ones will do
    if (categorySet && !m.categories.some((c) => categorySet.has(c))) return 'category';
    if (hidesHeld && portfolio.isMarketHeld(m.id)) return 'held';
    if (yes === PARTLY) return 'yesRange';
    return no === PARTLY ? 'noRange' : null;
  };
}

/** Which markets a link named, among the loaded ones; null without a link. The one to open is `foundInLoadedId`. */
const foundBy = ({ isLookupActive, foundInLoadedId, foundIds = [foundInLoadedId] }) => (isLookupActive && foundInLoadedId != null ? new Set(foundIds) : null);

/** The markets in the order that was chosen, after those that a link named. */
export function sortMarkets(markets, filters, lookupState, now = Date.now()) {
  const found = foundBy(lookupState);
  const dir = filters.sortAsc ? 1 : -1;
  const valueOf = SORT_VALUES[filters.sortBy] ?? (() => 0);
  const last = UNKNOWN_LAST.has(filters.sortBy);
  const sorted = markets.map((m) => { const value = valueOf(m, now); return { m, value: value || 0, last: last && value == null }; });
  sorted.sort((a, b) => {
    if (found) {
      if (a.m.id === lookupState.foundInLoadedId) return -1;
      if (b.m.id === lookupState.foundInLoadedId) return 1;
      if (found.has(a.m.id) !== found.has(b.m.id)) return found.has(a.m.id) ? -1 : 1;
    }
    if (a.last !== b.last) return a.last ? 1 : -1;
    return (a.value - b.value) * dir;
  });
  return sorted.map(({ m }) => m);
}

/**
 * Filter + sort for the markets table.
 *
 * Pure function — no React deps. Accepts all inputs explicitly
 * so it can be unit-tested without rendering a component.
 *
 * @param {object} opts
 * @param {object[]} opts.markets         — processed markets: all, or those a search found (see marketSearch.js)
 * @param {object}   opts.filters         — current filter/sort state
 * @param {object}   opts.lookupState     — { isLookupActive, fetchedMarkets, foundInLoadedId, foundIds? }:
 *   the loaded market a link opened, and all it named, which come first whatever the filters
 * @param {object}   opts.portfolio       — { hasPortfolio, isMarketHeld }
 * @param {boolean}  [opts.showPartly]    — whether those only partly inside the price limits are wanted too
 * @returns {{ passing: object[], partly: object[] }} the markets to show, in order, and those
 *   only partly inside the price limits, which nothing else keeps out
 */
export function splitAndSort({ markets, filters, lookupState, portfolio, now = Date.now(), showPartly = false }) {
  // If we have fetched markets from API lookup, show only those
  if (lookupState.isLookupActive && lookupState.fetchedMarkets.length > 0) {
    return { passing: lookupState.fetchedMarkets, partly: [] };
  }
  perfStart('filter-sort');
  const found = foundBy(lookupState);
  const keptOutBy = makeFilter(filters, portfolio, now);
  const partly = [];
  const passing = markets.filter((m) => {
    if (found?.has(m.id)) return true;
    const code = keptOutBy(m);
    if (isPartlyInside(code) && !m.closed) partly.push(m);
    return code === null || (showPartly && isPartlyInside(code));
  });
  const sorted = sortMarkets(passing, filters, lookupState, now);
  perfEnd('filter-sort', 50);
  return { passing: sorted, partly };
}

/** Only the markets to show, see splitAndSort. */
export const filterAndSort = (opts) => splitAndSort(opts).passing;
