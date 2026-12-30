/** The words of the messages. Every one names the market, what happened, and why the user sees it. */
import { plainPrice } from './formatters';
import { sideLabel } from './utils/outcomes';

const money = (dollars) => `$${dollars.toLocaleString(undefined, Number.isInteger(Math.round(dollars * 100) / 100) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const shares = (n) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
const percent = (probability) => plainPrice(probability, '%');

/** What a share of `side` pays once the market has settled. */
const payout = (side, result) => (result === 'VOID' ? 0.5 : side === result ? 1 : 0);

/** "Yes won", "No (Under) won" */
export const wonText = (market, result) => `${sideLabel(market, result)} won`;

function holdingText(market, held, result) {
  const size = (side) => held.filter((h) => h.side === side).reduce((sum, h) => sum + (h.size || 0), 0);
  const parts = ['YES', 'NO'].filter((side) => size(side) > 0).map((side) => `${shares(size(side))} ${sideLabel(market, side)} shares`);
  if (parts.length === 0) return `You hold ${shares(held.reduce((sum, h) => sum + (h.size || 0), 0))} shares, and the app does not know of which side.`;
  const worth = ['YES', 'NO'].reduce((sum, side) => sum + size(side) * payout(side, result), 0);
  return `You hold ${parts.join(' and ')}, now worth ${money(worth)}.`;
}

function journalText(market, bets) {
  const last = bets.reduce((a, b) => (Date.parse(b.createdAt) > Date.parse(a.createdAt) ? b : a));
  const size = last.betSize > 0 ? `$${Math.round(last.betSize).toLocaleString()} ` : '';
  const estimate = Number.isFinite(last.estProb) ? `, with ${sideLabel(market, 'YES')} at ${percent(last.estProb)}` : '';
  const side = sideLabel(market, last.side);
  return bets.length === 1
    ? `You recorded a ${size}bet on ${side} in your journal${estimate}.`
    : `You recorded ${bets.length} bets in your journal, the last ${size}on ${side}${estimate}.`;
}

/**
 * Rows 1 and 12: a market of the user's resolved.
 * @param {object} mine — from yourMarkets()
 * @param {'YES'|'NO'|'VOID'} result
 */
export function resolvedText(mine, result) {
  const parts = [result === 'VOID' ? `${mine.question} resolved with no winner. Each share pays 50¢.` : `${mine.question} resolved: ${wonText(mine, result)}.`];
  if (mine.held.length > 0) parts.push(holdingText(mine, mine.held, result));
  if (mine.bets.length > 0) parts.push(journalText(mine, mine.bets));
  if (parts.length === 1) parts.push(`You estimated ${sideLabel(mine, 'YES')} at ${percent(mine.record.versions.at(-1).yes)}.`);
  return parts.join(' ');
}

/** Row 14: an estimate that was not saved when its panel closed. */
export function lostEstimateText(market, { yes, side }, reason) {
  const own = side === 'NO' ? 1 - yes : yes;
  return `Your estimate of ${percent(own)}${side === 'NO' ? ` for ${sideLabel(market, 'NO')}` : ''} for ${market.question} was not saved. ${reason}`;
}

const YOURS = { held: 'you hold', journal: 'in your journal', both: 'you hold or have in your journal' };

/** What a pop-up says: the message itself, or for several of one kind how many there are. */
export function popupText({ kind, items }) {
  if (items.length === 1) return items[0].text;
  const count = items.length.toLocaleString();
  if (kind === 'estimate-lost') return `${count} estimates were not saved. ${items.at(-1).reason}`;
  const whys = new Set(items.map((i) => i.why));
  const away = items.every((i) => i.away);
  return `${away ? 'While you were away, ' : ''}${count} markets ${YOURS[whys.size > 1 ? 'both' : items[0].why]} resolved.`;
}
