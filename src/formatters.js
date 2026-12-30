/**
 * Centralized formatting utilities.
 * All display-facing number/price/volume formatting lives here.
 */

export function formatVolume(v) {
  if (v == null || isNaN(v)) return '\u2014';
  // The limits are where the next unit rounds to 1.0: $999,950 is $1.0M, not $1000.0K
  if (v >= 999_950) return `$${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 999.5) return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

/** Exact for every price Polymarket quotes, half ticks included. Averages are rounded to 0.01 cent. */
export function formatPrice(p, unit = '\u00A2') {
  if (p == null || isNaN(p)) return '\u2014';
  const cents = p * 100;
  const exact = cents.toFixed(3);
  const text = Math.abs(cents - exact) < 1e-9 ? exact : cents.toFixed(2);
  return text.replace(/(\.\d+?)0+$/, '$1') + unit;
}

/** The same without ".0", as in a sentence: "51¢", "63.4¢". */
export const plainPrice = (p, unit) => formatPrice(p, unit).replace(/\.0(?=\D*$)/, '');

/** A time of day as "14:05"; with the date when that was not today. */
export function whenText(ms, now = Date.now()) {
  const time = { hour: '2-digit', minute: '2-digit' };
  const at = new Date(ms);
  return at.toDateString() === new Date(now).toDateString()
    ? at.toLocaleTimeString([], time)
    : at.toLocaleString([], { month: 'short', day: 'numeric', ...time });
}

const dayParts = (at, now) => ({ month: 'short', day: 'numeric', ...(at.getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }) });
/** A date as "12 Dec", in the order of the user's language; with the year when it is not this one. */
export const dayText = (time, now = Date.now()) => { const at = new Date(time); return at.toLocaleDateString([], dayParts(at, now)); };
/** The same with the time of day. */
export const dayTimeText = (time, now = Date.now()) => { const at = new Date(time); return at.toLocaleString([], { ...dayParts(at, now), hour: '2-digit', minute: '2-digit' }); };

export function formatCents(val) {
  if (val == null || isNaN(val)) return '\u2014';
  return `${(val * 100).toFixed(2)}\u00A2`;
}

export function formatPct(val) {
  if (val == null || isNaN(val)) return '\u2014';
  return `${(val * 100).toFixed(2)}%`;
}

export function formatTimeAgo(timestamp) {
  if (timestamp == null || isNaN(timestamp)) return '\u2014';
  const now = Date.now() / 1000;
  const diff = now - timestamp;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

/**
 * Compact dollar volume for slider boxes: "$1.225M", "$5.4K", "$0". Exact for
 * every value the slider can take. Values under $1K print as whole dollars.
 */
export function formatVolumeShort(v) {
  const dollars = Math.round(v);
  if (dollars >= 1_000_000) return `$${(dollars / 1_000_000).toFixed(3).replace(/0{1,2}$/, '')}M`;
  if (dollars >= 1_000) return `$${Number((dollars / 1_000).toFixed(3))}K`;
  return `$${dollars}`;
}
