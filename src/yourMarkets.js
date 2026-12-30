/**
 * The user's markets: those held, those with a journal entry, and those with an
 * estimate. One market can be all three, and is one item here.
 */
import { listEstimates } from './estimates';
import { getAllJournalEntries } from './KellyEngine';

/**
 * A market's names: its Gamma ID, its condition ID, or both. A position in a
 * wallet can have the condition ID only.
 */
export function namesOf({ id, conditionId }) {
  const names = [];
  if (id != null && !/^0x/i.test(id)) names.push(String(id));
  const condition = conditionId ?? (/^0x/i.test(id ?? '') ? id : null);
  if (condition) names.push(String(condition).toLowerCase());
  return names;
}

/** How the wallet's list says that a position's market was settled, or null. */
function resultInWallet({ resolved, reportedPrice, side }) {
  if (!resolved || (side !== 'YES' && side !== 'NO')) return null;
  if (reportedPrice === 0.5) return 'VOID';
  if (reportedPrice === 1) return side;
  return reportedPrice === 0 ? (side === 'YES' ? 'NO' : 'YES') : null;
}

/**
 * @param {object[]} positions — what is held, as usePortfolio lists it
 * @returns {object[]} each: { id, conditionId, question, outcomes, held, bets, record, asked, result }
 *   held: its positions; bets: its journal entries that the user has not given a result;
 *   record: what is saved of the estimate, or null;
 *   asked: whether only the website can say that it resolved, not the wallet's list;
 *   result: how it resolved, when what is stored here or the wallet's list says so
 */
export function yourMarkets(positions) {
  const found = new Set();
  const byName = new Map();
  const at = (market) => {
    const names = namesOf(market);
    if (names.length === 0) return null;
    let mine = names.map((name) => byName.get(name)).find(Boolean);
    if (!mine) found.add(mine = { id: null, conditionId: null, question: null, outcomes: null, held: [], bets: [], record: null, asked: false, result: null });
    for (const name of names) byName.set(name, mine);
    if (market.id != null && !/^0x/i.test(market.id)) mine.id ??= String(market.id);
    mine.conditionId ??= market.conditionId ?? (/^0x/i.test(market.id ?? '') ? market.id : null);
    mine.question ??= market.question;
    mine.outcomes ??= market.outcomes;
    return mine;
  };

  for (const p of positions) {
    const mine = p.size > 0 && at({ id: p.market?.id ?? p.marketId, conditionId: p.market?.conditionId ?? p.conditionId, question: p.market?.question ?? p.title, outcomes: p.market?.outcomes });
    if (!mine) continue;
    mine.held.push(p);
    if (p.source === 'wallet') mine.result ??= resultInWallet(p);
    else {
      mine.asked = true;
      mine.result ??= p.market?.result ?? null;
    }
  }
  for (const entry of getAllJournalEntries()) {
    if (entry.resolved && !entry.autoResolved) continue;
    const mine = at({ id: entry.marketId, conditionId: entry.conditionId, question: entry.marketQuestion });
    if (!mine) continue;
    mine.bets.push(entry);
    mine.asked = true;
  }
  for (const record of listEstimates().records) {
    const mine = record.versions.length > 0 && at({ id: record.marketId, conditionId: record.conditionId, question: record.question, outcomes: record.outcomes });
    if (!mine) continue;
    mine.record = record;
    mine.asked = true;
    mine.result ??= record.outcome?.result ?? null;
  }
  return [...found];
}

/** The one with this Gamma ID or condition ID, or undefined. */
export function findYours(mine, market) {
  const names = namesOf(market);
  return mine.find((m) => namesOf(m).some((name) => names.includes(name)));
}
