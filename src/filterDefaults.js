import { CATALOG_MIN_VOLUME } from './engineConfig';

// At its maximum a slider sets no limit: larger volumes and later dates are included
export const VOLUME_FILTER_MAX = 50_000_000;
export const DAYS_FILTER_MAX = 365;

export const DEFAULT_FILTERS = {
  // Starts at the catalog floor, so by default only markets that individually
  // clear it are shown. Lower-volume markets inside qualifying events are
  // loaded too and appear when the slider is lowered (its minimum is $0).
  volumeRange: [CATALOG_MIN_VOLUME, VOLUME_FILTER_MAX],
  yesPriceRange: [0, 100],
  noPriceRange: [0, 100],
  daysLeftRange: [0, DAYS_FILTER_MAX],
  categories: [],
  sortBy: 'volume24hr',
  sortAsc: false,
  // Portfolio filters
  highlightHeld: true,
  hideHeld: false,
};
