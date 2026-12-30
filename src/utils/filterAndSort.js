import { computeFeePP } from '../feeCalculator';
import { VOLUME_FILTER_MAX, DAYS_FILTER_MAX } from '../filterDefaults';
import { MS_PER_DAY } from '../engineConfig';
import { perfStart, perfEnd } from '../perfMonitor';

/** What each sort option orders by; any other leaves the order as it is. An unknown value counts as 0, and an unknown end date as today. */
const SORT_VALUES = {
  volume24hr: (m) => m.volume24hr,
  volume: (m) => m.volume,
  daysLeft: (m, now) => Date.parse(m.endDateIso) - now,
  yesPrice: (m) => m.yesPrice,
  noPrice: (m) => m.noPrice,
  fee: (m) => computeFeePP(m.yesPrice, m.feeParams),
};

/** A price in cents, without the floating point error of 0.29 × 100. */
const cents = (price) => Math.round(price * 1e8) / 1e6;

/**
 * What the filters say about a market: the first thing that keeps it out of the
 * list ('volume', 'yesPrice', 'noPrice', 'daysLeft', 'category' or 'held'), or
 * null when it passes. listReasons.js has the words for them.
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

  // Cheapest checks first
  return (m) => {
    if (minVolume > 0 && !(m.volume >= minVolume)) return 'volume';
    if (maxVolume < VOLUME_FILTER_MAX && !(m.volume <= maxVolume)) return 'volume';
    if (m.yesPrice != null) {
      const yc = cents(m.yesPrice);
      if (yc < filters.yesPriceRange[0] || yc > filters.yesPriceRange[1]) return 'yesPrice';
    }
    if (m.noPrice != null) {
      const nc = cents(m.noPrice);
      if (nc < filters.noPriceRange[0] || nc > filters.noPriceRange[1]) return 'noPrice';
    }
    if (m.endDateIso != null) {
      if (endsAfter != null && m.endDateIso <= endsAfter) return 'daysLeft';
      if (endsBy != null && m.endDateIso > endsBy) return 'daysLeft';
    }
    // A market can have several categories: any of the chosen ones will do
    if (categorySet && !m.categories.some((c) => categorySet.has(c))) return 'category';
    if (hidesHeld && portfolio.isMarketHeld(m.id)) return 'held';
    return null;
  };
}

/** Which markets a link named, among the loaded ones; null without a link. The one to open is `foundInLoadedId`. */
const foundBy = ({ isLookupActive, foundInLoadedId, foundIds = [foundInLoadedId] }) => (isLookupActive && foundInLoadedId != null ? new Set(foundIds) : null);

/** The markets in the order that was chosen, after those that a link named. */
export function sortMarkets(markets, filters, lookupState, now = Date.now()) {
  const found = foundBy(lookupState);
  const dir = filters.sortAsc ? 1 : -1;
  const valueOf = SORT_VALUES[filters.sortBy] ?? (() => 0);
  const sorted = markets.map((m) => ({ m, value: valueOf(m, now) || 0 }));
  sorted.sort((a, b) => {
    if (found) {
      if (a.m.id === lookupState.foundInLoadedId) return -1;
      if (b.m.id === lookupState.foundInLoadedId) return 1;
      if (found.has(a.m.id) !== found.has(b.m.id)) return found.has(a.m.id) ? -1 : 1;
    }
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
 * @returns {object[]} filtered and sorted markets
 */
export function filterAndSort({ markets, filters, lookupState, portfolio, now = Date.now() }) {
  // If we have fetched markets from API lookup, show only those
  if (lookupState.isLookupActive && lookupState.fetchedMarkets.length > 0) {
    return lookupState.fetchedMarkets;
  }
  perfStart('filter-sort');
  const found = foundBy(lookupState);
  const keptOutBy = makeFilter(filters, portfolio, now);
  const passing = markets.filter((m) => found?.has(m.id) || keptOutBy(m) === null);
  const sorted = sortMarkets(passing, filters, lookupState, now);
  perfEnd('filter-sort', 50);
  return sorted;
}
