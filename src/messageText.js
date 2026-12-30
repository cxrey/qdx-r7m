/** The words of the messages. Every one names the market, what happened, and why the user sees it. */
import { dayText, dayTimeText, plainPrice } from './formatters';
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
  if (!result) return `You hold ${parts.join(' and ')}.`;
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

const estimateText = (mine) => `You estimated ${sideLabel(mine, 'YES')} at ${percent(mine.record.versions.at(-1).yes)}`;

/** Why the user sees it: what they hold, recorded, or only estimated. */
function yoursText(mine, result) {
  const parts = [];
  if (mine.held.length > 0) parts.push(holdingText(mine, mine.held, result));
  if (mine.bets.length > 0) parts.push(journalText(mine, mine.bets));
  if (parts.length === 0) parts.push(`${estimateText(mine)}.`);
  return parts.join(' ');
}

/**
 * Rows 1 and 12: a market of the user's resolved.
 * @param {object} mine — from yourMarkets()
 * @param {'YES'|'NO'|'VOID'} result
 */
export function resolvedText(mine, result) {
  return `${result === 'VOID' ? `${mine.question} resolved with no winner. Each share pays 50¢.` : `${mine.question} resolved: ${wonText(mine, result)}.`} ${yoursText(mine, result)}`;
}

/** A sentence that ends with `question`, which mostly has its own mark. */
const end = (question) => (/[?!.]$/.test(question) ? question : `${question}.`);
const saysText = (mine, result) => (result === 'VOID' ? 'there is no winner' : wonText(mine, result));

/** Rows 5, 15 and 16, for the panel and the lists; '' when there is nothing to say. */
export function statusText(fact) {
  switch (fact?.status) {
    case 'proposed': return 'A result has been proposed. It is not final.';
    case 'disputed': return 'The proposed result is disputed. It is not final.';
    case 'closed': return `Closed for trading. There is no result yet.${finalPrices(fact)}`;
    case 'gone': return 'Polymarket no longer has this market.';
    default: return '';
  }
}
/** Final prices that are not a result. */
export const finalPrices = ({ prices }) => (prices ? ` Its final prices are Yes ${plainPrice(prices[0])} and No ${plainPrice(prices[1])}, which this app cannot read as a result.` : '');

/** Row 17, as part of a sentence. */
export function endMovedText({ before, now }) {
  const day = dayText(before) === dayText(now) ? dayTimeText : dayText;
  return `the scheduled end moved from ${day(before)} to ${day(now)}`;
}

/** Rows 4 to 6 and 15 to 17: what the website changed about a market of the user's. See marketFacts.js. */
const NEWS = {
  rules: (mine) => `${mine.question}: Polymarket changed the rules.`,
  disputed: (mine, { again }) => (again
    ? `${mine.question}: The proposed result was disputed, and a result has been proposed again. It is not final.`
    : `${mine.question}: The proposed result is disputed. It is not final.`),
  changed: (mine, { before, at, result }) => `${mine.question}: Polymarket now says ${saysText(mine, result)}. It said ${before === 'VOID' ? 'there was no winner' : sideLabel(mine, before)} on ${dayText(at)}.`,
  closed: (mine, fact) => `${mine.question} closed for trading. There is no result yet.${finalPrices(fact)}`,
  gone: (mine) => `${mine.question}: Polymarket no longer has this market.`,
  end: (mine, change) => `${mine.question}: ${endMovedText(change)}.`,
  question: (_, { before, now }) => `${before} is now called ${end(now)}`,
};
export function newsText(mine, { kind, ...details }) {
  const yours = kind === 'gone' && mine.held.length === 0 && mine.bets.length === 0 ? `${estimateText(mine)}, which cannot be scored.` : yoursText(mine, details.result);
  return `${NEWS[kind](mine, details)} ${yours}`;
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
  const markets = `${count} markets ${YOURS[whys.size > 1 ? 'both' : items[0].why]}`;
  if (kind === 'rules') return `Polymarket changed the rules of ${markets}.`;
  if (kind === 'disputed') return `The proposed results of ${markets} are disputed. They are not final.`;
  if (kind === 'changed') return `Polymarket changed the results of ${markets}.`;
  const away = items.every((i) => i.away);
  return `${away ? 'While you were away, ' : ''}${markets} resolved.`;
}
