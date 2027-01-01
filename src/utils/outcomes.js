/**
 * Polymarket gives a market's names, prices and token IDs as lists in the same
 * order, and the app calls the first one Yes. When the list is ["No", "Yes"],
 * the first one is No: this puts Yes first in any list that goes with it.
 */
export function yesFirst(outcomes, list) {
  const lower = Array.isArray(outcomes) ? outcomes.map((name) => String(name).toLowerCase()) : [];
  return lower.length === 2 && lower[0] === 'no' && lower[1] === 'yes' ? [list[1], list[0]] : list;
}

/** `outcomes` of a raw market, which is JSON text or a list, as a list. */
export function outcomeNames(raw) {
  try {
    const names = typeof raw?.outcomes === 'string' ? JSON.parse(raw.outcomes) : raw?.outcomes;
    return Array.isArray(names) ? names : [];
  } catch {
    return [];
  }
}

/** "Yes", or "Yes (Over)" when the market's first outcome is called something else. */
export function sideLabel(market, side) {
  const plain = side === 'YES' ? 'Yes' : 'No';
  const name = market.outcomes?.[side === 'YES' ? 0 : 1];
  return !name || name.toLowerCase() === plain.toLowerCase() ? plain : `${plain} (${name})`;
}

/**
 * The prices that the website lists for a raw market, [yes, no], or null when
 * they are missing or cannot be read. Of an open market they are the middle of
 * any two offers, however far apart, so they are no price: see quotePrice.js.
 */
export function listedPrices(raw) {
  let prices = raw?.outcomePrices;
  try { if (typeof prices === 'string') prices = JSON.parse(prices); } catch { return null; }
  if (!Array.isArray(prices)) return null;
  const [yes, no] = yesFirst(outcomeNames(raw), prices).map(Number);
  return Number.isFinite(yes) && Number.isFinite(no) ? [yes, no] : null;
}

/**
 * How a raw Gamma market settled: 'YES', 'NO', 'VOID' (50/50), or null while it
 * hasn't. A closed market shows its last prices until it is resolved, so only
 * exact 0/1 prices count without Polymarket saying it is resolved.
 */
export function outcomeOf(raw) {
  const prices = raw?.closed === true ? listedPrices(raw) : null;
  if (!prices) return null;
  const [yes, no] = prices;
  if (yes === 1 && no === 0) return 'YES';
  if (yes === 0 && no === 1) return 'NO';
  if (raw.umaResolutionStatus !== 'resolved') return null;
  if (yes >= 0.99 && no <= 0.01) return 'YES';
  if (yes <= 0.01 && no >= 0.99) return 'NO';
  return yes === 0.5 && no === 0.5 ? 'VOID' : null;
}

/** Which side a trade or holding is of ('YES' | 'NO'), or null when it doesn't say. */
export function sideOf(row, market) {
  const token = row.asset ?? row.token;
  const i = token == null || !Array.isArray(market?.clobTokenIds) ? -1 : market.clobTokenIds.indexOf(token);
  if (i >= 0) return i === 0 ? 'YES' : 'NO'; // clobTokenIds are Yes first
  const name = String(row.outcome ?? '').toLowerCase();
  if (name === 'yes' || name === 'no') return name.toUpperCase();
  const index = row.outcomeIndex ?? row.outcome_index;
  return index === 0 ? 'YES' : index === 1 ? 'NO' : null;
}
