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
 * Single-pass filter + sort for the markets table.
 *
 * Pure function — no React deps. Accepts all inputs explicitly
 * so it can be unit-tested without rendering a component.
 *
 * @param {object} opts
 * @param {object[]} opts.markets         — full processed markets array
 * @param {object}   opts.filters         — current filter/sort state
 * @param {string}   opts.searchLower     — pre-lowercased search text
 * @param {object}   opts.lookupState     — { isLookupActive, fetchedMarkets, foundInLoadedId, foundIds? }:
 *   the loaded market a link opened, and all it named, which come first whatever the filters
 * @param {object}   opts.portfolio       — { hasPortfolio, isMarketHeld }
 * @returns {object[]} filtered and sorted markets
 */
export function filterAndSort({ markets, filters, searchLower, lookupState, portfolio }) {
  const { isLookupActive, fetchedMarkets, foundInLoadedId, foundIds = [foundInLoadedId] } = lookupState;

  // If we have fetched markets from API lookup, show only those
  if (isLookupActive && fetchedMarkets.length > 0) {
    return fetchedMarkets;
  }

  const found = isLookupActive && foundInLoadedId != null ? new Set(foundIds) : null;
  const hasCategories = filters.categories.length > 0;
  const hasSearch = !isLookupActive && searchLower.length > 0;
  // One case-insensitive regex per run instead of lowercasing every
  // question/description per market (several MB of garbage per pass).
  // 'u' gives Unicode case folding; only regex syntax chars are escaped
  // (escaping anything else is a SyntaxError in 'u' mode).
  const searchRe = hasSearch
    ? new RegExp(searchLower.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
      // The one letter whose lower case is two characters, which 'i' doesn't undo
      .replaceAll('i\u0307', '(?:i\u0307|\u0130)'), 'iu')
    : null;

  // Pre-convert filter arrays to Sets for O(1) lookups in the hot loop
  const categorySet = hasCategories ? new Set(filters.categories) : null;
  const [minVolume, maxVolume] = filters.volumeRange;
  // "N days left" is rounded up, so at least N means more than N − 1. End dates
  // are ISO text, which sorts by date.
  const now = Date.now();
  const [minDays, maxDays] = filters.daysLeftRange;
  const endsAfter = minDays > 0 ? new Date(now + (minDays - 1) * MS_PER_DAY).toISOString() : null;
  const endsBy = maxDays < DAYS_FILTER_MAX ? new Date(now + maxDays * MS_PER_DAY).toISOString() : null;

  // Single-pass filter — cheapest checks first
  perfStart('filter-sort');
  const result = [];
  for (let i = 0; i < markets.length; i++) {
    const m = markets[i];
    if (!found?.has(m.id)) {
      // CHEAPEST: numeric comparisons
      if (minVolume > 0 && !(m.volume >= minVolume)) continue;
      if (maxVolume < VOLUME_FILTER_MAX && !(m.volume <= maxVolume)) continue;
      if (m.yesPrice != null) {
        const yc = cents(m.yesPrice);
        if (yc < filters.yesPriceRange[0] || yc > filters.yesPriceRange[1]) continue;
      }
      if (m.noPrice != null) {
        const nc = cents(m.noPrice);
        if (nc < filters.noPriceRange[0] || nc > filters.noPriceRange[1]) continue;
      }
      if (m.endDateIso != null) {
        if (endsAfter != null && m.endDateIso <= endsAfter) continue;
        if (endsBy != null && m.endDateIso > endsBy) continue;
      }

      // A market can have several categories: any of the chosen ones will do
      if (hasCategories && !m.categories.some((c) => categorySet.has(c))) continue;

      // Hide held — O(1) Set lookup
      if (filters.hideHeld && portfolio.hasPortfolio && portfolio.isMarketHeld(m.id)) continue;

      // MOST EXPENSIVE: string matching (last)
      if (hasSearch && !searchRe.test(m.question) && !searchRe.test(m.description)) continue;
    }

    result.push(m);
  }

  // Sort
  const dir = filters.sortAsc ? 1 : -1;
  const valueOf = SORT_VALUES[filters.sortBy] ?? (() => 0);
  const sorted = result.map((m) => ({ m, value: valueOf(m, now) || 0 }));
  sorted.sort((a, b) => {
    if (found) {
      if (a.m.id === foundInLoadedId) return -1;
      if (b.m.id === foundInLoadedId) return 1;
      if (found.has(a.m.id) !== found.has(b.m.id)) return found.has(a.m.id) ? -1 : 1;
    }
    return (a.value - b.value) * dir;
  });

  perfEnd('filter-sort', 50);
  return sorted.map(({ m }) => m);
}
