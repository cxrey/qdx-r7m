import { MS_PER_DAY } from '../engineConfig';

/**
 * Days until a market's scheduled end, rounded up: 0 once it has passed, and
 * null without an end date. Worked out when it is shown, because it changes
 * while the market stays the same.
 */
export function daysLeft(market, now = Date.now()) {
  const days = (Date.parse(market.endDateIso) - now) / MS_PER_DAY;
  return Number.isNaN(days) ? null : Math.max(0, Math.ceil(days));
}

/** What a list shows for a market whose scheduled end has passed: many still trade. */
export const END_PASSED = 'passed';

/** The days left as a list shows them: "3d", "passed" or a dash. */
export function daysLeftText(market, now = Date.now()) {
  const days = daysLeft(market, now);
  if (days == null) return '\u2014';
  return Date.parse(market.endDateIso) <= now ? END_PASSED : `${days}d`;
}

/** The scheduled end as a date in UTC, as Polymarket gives it: "Jan 1, 2027 (UTC)". */
export function endDateText(market) {
  if (!market.endDateIso) return '\u2014';
  return `${new Date(market.endDateIso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })} (UTC)`;
}

/** The time until the scheduled end: "3d 4h", "Scheduled end passed", or a dash. */
export function timeLeftText(market, now = Date.now()) {
  const ms = Date.parse(market.endDateIso) - now;
  if (Number.isNaN(ms)) return '\u2014';
  if (ms <= 0) return 'Scheduled end passed';
  return `${Math.floor(ms / MS_PER_DAY)}d ${Math.floor((ms % MS_PER_DAY) / 3_600_000)}h`;
}
