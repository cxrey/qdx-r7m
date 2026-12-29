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
