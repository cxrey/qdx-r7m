import { useCallback, useMemo } from 'react';
import DualRangeSlider from './DualRangeSlider';
import { DEFAULT_FILTERS, DAYS_FILTER_MAX, VOLUME_FILTER_MAX } from '../filterDefaults';
import { CATALOG_MIN_VOLUME } from '../engineConfig';
import { formatVolumeShort } from '../formatters';

const SORT_OPTIONS = [
  { value: 'volume24hr', label: '24-hour volume' },
  { value: 'volume', label: 'Total volume' },
  { value: 'daysLeft', label: 'Days left' },
  { value: 'yesPrice', label: 'Yes price' },
  { value: 'noPrice', label: 'No price' },
  { value: 'fee', label: 'Fee per share' },
];

// What the boxes of the sliders show
const showVolume = (v) => (v >= VOLUME_FILTER_MAX ? `${formatVolumeShort(v)}+` : formatVolumeShort(v));
const showCents = (v) => `${v}¢`;
const showDays = (v) => (v >= DAYS_FILTER_MAX ? `${v}+` : String(v));

/** Shallow comparison — avoids JSON.stringify on every filter change */
function filtersEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return false;
}

export default function FilterPanel({ filters, setFilters, categories, hasPortfolio }) {
  const update = (key, val) => setFilters((f) => ({ ...f, [key]: val }));

  const hasActiveFilters = useMemo(() => {
    return Object.keys(DEFAULT_FILTERS).some(key => !filtersEqual(filters[key], DEFAULT_FILTERS[key]));
  }, [filters]);

  const handleReset = useCallback(() => {
    setFilters(DEFAULT_FILTERS); // search text is separate state in App, so it's kept
  }, [setFilters]);

  const toggleCategory = useCallback((cat) => {
    setFilters((f) => {
      const selected = f.categories.includes(cat)
        ? f.categories.filter((c) => c !== cat)
        : [...f.categories, cat];
      return { ...f, categories: selected };
    });
  }, [setFilters]);

  return (
    <div className="w-full lg:w-72 shrink-0 bg-gray-900 border-r border-gray-800 p-4 overflow-y-auto">
      {hasActiveFilters && (
        <div className="mb-3 flex justify-end">
          <button
            onClick={handleReset}
            className="text-xs text-gray-500 hover:text-gray-200 transition-colors"
          >
            Reset filters
          </button>
        </div>
      )}

      {/* Volume Range */}
      <DualRangeSlider
        label="Volume"
        min={0} max={VOLUME_FILTER_MAX}
        value={filters.volumeRange}
        onChange={(v) => update('volumeRange', v)}
        displayFormat={showVolume}
        logScale
        hint={`Markets under ${formatVolumeShort(CATALOG_MIN_VOLUME)} are hidden by default: lower the slider to show them. Events under ${formatVolumeShort(CATALOG_MIN_VOLUME)} total volume are not in the table until you search.`}
      />

      {/* Yes Price Range */}
      <DualRangeSlider
        label="Yes Price"
        min={0} max={100}
        value={filters.yesPriceRange}
        onChange={(v) => update('yesPriceRange', v)}
        displayFormat={showCents}
      />

      {/* No Price Range */}
      <DualRangeSlider
        label="No Price"
        min={0} max={100}
        value={filters.noPriceRange}
        onChange={(v) => update('noPriceRange', v)}
        displayFormat={showCents}
      />

      {/* Days Left */}
      <DualRangeSlider
        label="Days Left"
        min={0} max={DAYS_FILTER_MAX}
        value={filters.daysLeftRange}
        onChange={(v) => update('daysLeftRange', v)}
        displayFormat={showDays}
      />

      {/* Categories */}
      <div className="mb-4">
        <label className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Categories</label>
        <div className="mt-1 max-h-48 overflow-y-auto space-y-1">
          {categories.map((cat) => (
            <label key={cat} className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer hover:text-gray-100">
              <input
                type="checkbox"
                checked={filters.categories.includes(cat)}
                onChange={() => toggleCategory(cat)}
                className="accent-emerald-500 rounded"
              />
              {cat}
            </label>
          ))}
        </div>
      </div>

      {/* Portfolio Filter */}
      {hasPortfolio && (
        <div className="mb-4">
          <label className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Portfolio Filter</label>
          <div className="mt-1 space-y-1">
            <label className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer hover:text-gray-100">
              <input
                type="checkbox"
                checked={filters.highlightHeld !== false}
                onChange={(e) => update('highlightHeld', e.target.checked)}
                className="accent-emerald-500"
              />
              Highlight held positions
            </label>
            <label className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer hover:text-gray-100">
              <input
                type="checkbox"
                checked={filters.hideHeld || false}
                onChange={(e) => update('hideHeld', e.target.checked)}
                className="accent-emerald-500"
              />
              Hide held markets
            </label>
          </div>
        </div>
      )}

      {/* Sort By */}
      <div className="mb-4">
        <label className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Sort By</label>
        <select
          value={filters.sortBy}
          onChange={(e) => update('sortBy', e.target.value)}
          className="mt-1 w-full bg-gray-800 border border-gray-700 rounded px-3 py-2 text-sm text-gray-100 focus:outline-none focus:border-emerald-500"
        >
          {SORT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>

        <label className="flex items-center gap-2 mt-2 text-sm text-gray-400 cursor-pointer">
          <input
            type="checkbox"
            checked={filters.sortAsc}
            onChange={(e) => update('sortAsc', e.target.checked)}
            className="accent-emerald-500"
          />
          Ascending
        </label>
      </div>

    </div>
  );
}
