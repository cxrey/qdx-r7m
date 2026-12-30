/**
 * What the empty table says during a text search.
 * @param {object} open — OpenMarketList's `current`
 * @param {number} hidden — how many matching markets the filters hide
 */
export function noMatchText({ open, hidden }) {
  const complete = open.state === 'complete';
  if (hidden > 0) return `Your filters hide ${hidden === 1 ? 'the only matching market' : `all ${hidden.toLocaleString()} matching markets`}${complete ? '' : ' so far'}.`;
  return complete ? 'No open market has these words in its question or in the title of its event.' : 'No match so far.';
}
