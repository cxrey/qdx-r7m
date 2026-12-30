/** The words for why a market is not in the list, or takes no bets, any more. */
import { plainPrice } from '../formatters';
import { wonText } from '../messageText';
import { daysLeft } from './daysLeft';

/** How a closed market ended: "resolved, Yes won". */
export function closedReason(market) {
  if (!market.result) return 'closed, no result yet';
  return market.result === 'VOID' ? 'resolved with no winner' : `resolved, ${wonText(market, market.result)}`;
}

/** Row 18, for the panel and the sizer; null while the market is open. */
export function closedNotice(market) {
  if (!market.closed) return null;
  const how = !market.result ? 'has closed. There is no result yet.'
    : market.result === 'VOID' ? 'has resolved with no winner.'
      : `has resolved: ${wonText(market, market.result)}.`;
  return `This market ${how} No bet can be placed.`;
}

/** Of a range, the limit that `value` is beyond. */
const limitOf = ([min, max], value) => (value < min ? min : max);
const dollars = (n, round) => `$${round(n).toLocaleString()}`;
const daysText = (n) => `${n} day${n === 1 ? '' : 's'}`;

/**
 * Why the filters keep a market out, with its value now and the limit.
 * @param {string} code — from makeFilter
 * @returns {{ short: string, full: string }} as an item in a list, and as part of a sentence
 */
export function filterReason(market, code, filters) {
  const price = (name, value, range) => {
    const short = `${name} price is ${plainPrice(value)}, your limit is ${limitOf(range, value * 100)}¢`;
    return { short, full: `the ${short}` };
  };
  if (code === 'yesPrice') return price('Yes', market.yesPrice, filters.yesPriceRange);
  if (code === 'noPrice') return price('No', market.noPrice, filters.noPriceRange);
  if (code === 'volume') {
    const [min, max] = filters.volumeRange;
    const low = market.volume < min;
    const short = `volume is ${dollars(market.volume, low ? Math.floor : Math.ceil)}, your limit is ${dollars(low ? min : max, Math.round)}`;
    return { short, full: `the ${short}` };
  }
  if (code === 'daysLeft') {
    const days = daysLeft(market);
    const short = `${daysText(days)} left, your limit is ${daysText(limitOf(filters.daysLeftRange, days))}`;
    return { short, full: `there ${days === 1 ? 'is' : 'are'} ${short}` };
  }
  if (code === 'category') {
    const short = `category is now ${market.categories.join(', ')}, which you did not choose`;
    return { short, full: `its ${short}` };
  }
  return { short: 'you now hold it, and you hide markets you hold', full: 'you now hold it, and you hide markets you hold' };
}
