/**
 * Finds out when one of the user's markets resolves, and reports it once:
 * however the app learns of it, however often, in however many tabs, and also
 * when it happened while the app was closed.
 *
 * Stored is, for each of these markets, whether its result is known. A market
 * that had already resolved when it became the user's (at the first start of
 * this version, in a wallet that was just connected, in an imported file) is
 * known from then on, without a word.
 */
import { updateOutcomes } from './estimates';
import { outcomeNames, outcomeOf, yesFirst } from './utils/outcomes';
import { resolvedText } from './messageText';
import { findYours, namesOf, yourMarkets } from './yourMarkets';
import { getManualPositions } from './PortfolioEngine';

export const WATCH_KEY = 'pm_watched_results';

const KNOWN = 0;      // the result has been reported, or was there before
const OPEN = 1;       // no result yet: when there is one, it is news
const UNCHECKED = 2;  // it may have resolved long ago: the next check says

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/**
 * @param {object} opts
 * @param {object} opts.messages — see createMessages
 * @param {function} opts.lookup — async (marketIds) => the raw ones that have closed; throws on failure
 * @param {function} [opts.onSettled] — (mine) => called when one of the user's markets has a result
 */
export function createResultWatch({ messages, lookup, onSettled = () => {}, hidden = () => document.hidden }) {
  const listeners = new Set();
  let unstored = null;       // what is known, while the browser refuses to store it
  let checked = false;       // whether this start has looked for what happened before it
  let running = null;
  const seenLive = new Set(); // the live connection tells it again after each list refresh
  let state = null;

  const read = () => {
    if (unstored) return unstored;
    try {
      const stored = JSON.parse(localStorage.getItem(WATCH_KEY));
      if (isObject(stored) && isObject(stored.markets)) return stored;
    } catch { /* unreadable, or no storage: as at the first start */ }
    return null;
  };
  const write = (next) => {
    try {
      localStorage.setItem(WATCH_KEY, JSON.stringify(next));
      unstored = null;
    } catch (e) {
      console.warn('[resultWatch] What is known could not be stored:', e.message);
      unstored = next;
    }
  };
  const known = (stored, names) => names.map((name) => stored?.markets[name]).find((value) => value !== undefined);
  /** @param {[object, number][]} marks — markets, and what is known of each */
  const mark = (marks) => {
    const stored = read() ?? { markets: {} };
    const changed = marks.flatMap(([mine, value]) => namesOf(mine).map((name) => [name, value])).filter(([name, value]) => stored.markets[name] !== value);
    if (changed.length > 0) write({ ...stored, markets: { ...stored.markets, ...Object.fromEntries(changed) } });
  };
  const publish = (any) => {
    const { checkedAt = null, failed = false } = read() ?? {};
    state = { any, checkedAt, failed };
    listeners.forEach((listener) => listener());
  };

  /** Take note of the user's markets. `wallet`: its address, null without one, undefined while its list is not complete. */
  const note = (mine, { wallet, added = OPEN } = {}) => {
    const stored = read();
    const fresh = stored ? added : UNCHECKED;
    const newWallet = wallet && stored?.wallet !== wallet;
    const next = { ...stored, markets: {} };
    for (const m of mine) {
      const names = namesOf(m);
      const onlyInWallet = !m.asked;
      let value = known(stored, names);
      if (value === undefined && onlyInWallet && !wallet) continue; // not before its list is complete
      if (value === undefined) value = m.result && (newWallet || !onlyInWallet) ? KNOWN : onlyInWallet ? OPEN : fresh;
      else if (newWallet && onlyInWallet && m.result) value = KNOWN;
      for (const name of names) next.markets[name] = value;
    }
    // Those that are not the user's any more are forgotten, if the list is complete
    if (wallet === undefined && stored) next.markets = { ...stored.markets, ...next.markets };
    else if (wallet !== undefined) next.wallet = wallet;
    if (JSON.stringify(next) !== JSON.stringify(stored)) write(next);
  };

  /** A market of the user's has a result. */
  const settled = (mine, result) => {
    const names = namesOf(mine);
    onSettled(mine);
    if (known(read(), names) === KNOWN) return;
    const away = hidden() || !checked;
    messages.later(`resolved:${names[0]}`, () => {
      if (known(read(), names) === KNOWN) return null; // another tab, or another way, was first
      mark([[mine, KNOWN]]);
      const pop = mine.held.length > 0 || mine.bets.length > 0;
      return { kind: 'resolved', why: mine.held.length > 0 ? 'held' : pop ? 'journal' : 'estimate', pop, away, market: mine.id ?? mine.conditionId, text: resolvedText(mine, result) };
    });
  };

  async function lookForResults({ positions, wallet }) {
    const mine = yourMarkets(positions);
    note(mine, { wallet });
    const before = read();
    const waiting = mine.filter((m) => known(before, namesOf(m)) !== KNOWN);
    for (const m of waiting) if (m.result && known(before, namesOf(m)) === OPEN) settled(m, m.result);
    const asked = waiting.filter((m) => m.asked && !m.result && /^\d+$/.test(m.id ?? ''));

    const { failed } = await updateOutcomes(lookup, {
      ids: asked.map((m) => m.id),
      onAnswer(closed, ids) {
        const answers = new Map(closed.map((raw) => [String(raw.id), raw]));
        const now = read();
        const marks = [];
        for (const m of asked) {
          if (!ids.includes(m.id)) continue;
          const raw = answers.get(m.id);
          const result = outcomeOf(raw);
          if (!result) marks.push([m, OPEN]);
          else if (known(now, namesOf(m)) === UNCHECKED) marks.push([m, KNOWN]);
          else settled({ ...m, question: m.question ?? raw.question, outcomes: m.outcomes ?? yesFirst(outcomeNames(raw), outcomeNames(raw)) }, result);
        }
        mark(marks);
      },
    });
    checked = true;
    const stored = read() ?? { markets: {} };
    write({ ...stored, failed, checkedAt: failed ? stored.checkedAt ?? null : Date.now() });
    publish(mine.length > 0);
    return { failed };
  }

  publish(false);

  return {
    /** Take note of what the user has just entered, or now holds. */
    note(positions) {
      const mine = yourMarkets(positions);
      note(mine);
      if (state.any !== mine.length > 0) publish(mine.length > 0);
    },
    /** A file was imported: what it brought may have resolved long ago. */
    imported() { note(yourMarkets(getManualPositions()), { added: UNCHECKED }); },
    /** The live connection says that a market resolved. Without a winner, the website is asked what that means. */
    live(positions, marketId, result) {
      if ((result !== 'YES' && result !== 'NO') || seenLive.has(marketId)) return;
      seenLive.add(marketId);
      const mine = findYours(yourMarkets(positions), { id: marketId });
      if (mine) settled(mine, result);
    },
    /** Whether the result of this market of the user's is known. */
    knows: (mine) => known(read(), namesOf(mine)) === KNOWN,
    /** The computer slept, or nobody could see the app for a while: what the next check finds happened meanwhile. */
    woke() { checked = false; },
    /**
     * Look for results. At the same time only once.
     * @param {object} now — { positions, wallet }, see `note`
     * @returns {Promise<{ failed: boolean }>}
     */
    check(now) {
      running ??= lookForResults(now).finally(() => { running = null; });
      return running;
    },
    /** { any: whether there is anything to check, checkedAt: when that last worked (ms) or null, failed } */
    getState: () => state,
    listen(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}
