/**
 * What the website says about each of the user's markets, and what it changed:
 * the rules, the question, the scheduled end, a proposed or disputed result, a
 * close without a result, a result that was changed later, or that it does not
 * have the market any more. Each change is reported once, however many tabs are
 * open, and also when it happened while the app was closed.
 *
 * The first time a market is seen, its state is only noted.
 *
 * A fact: { question, conditionId, end, rules, status, prices?, disputed?, missingSince?, changes?, result?, resultAt?, askedAt? }
 *   status: 'open', 'proposed', 'disputed', 'closed' (without a result), 'resolved' or 'gone'
 *   prices: [yes, no], the final ones, when they are not a result
 *   disputed: a result of it has been disputed before
 *   changes: { rules?, end?, question? }, each { before, now }: shown in its panel until that has been closed
 *   result, resultAt: how and when it resolved (ms); askedAt: when that was last checked
 */
import { correctOutcome } from './estimates';
import { correctJournal } from './KellyEngine';
import { newsText } from './messageText';
import { storedNotes } from './storedNotes';
import { listedPrices, outcomeOf } from './utils/outcomes';
import { namesOf, yourMarkets } from './yourMarkets';

export const FACTS_KEY = 'pm_market_facts';

const AT_ONCE = 100;                       // markets per request
const GONE_AFTER_MS = 24 * 3_600_000;
const ASK_RESULT_EVERY_MS = 24 * 3_600_000;
const ASK_RESULT_FOR_MS = 30 * 86_400_000;

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const words = (text) => (text ?? '').replace(/\s+/g, ' ').trim();
const list = (json) => { try { const x = typeof json === 'string' ? JSON.parse(json) : json; return Array.isArray(x) ? x : []; } catch { return []; } };

/** Where a market's fact is: under its Gamma ID, or its condition ID while that is all there is. */
function keyOf(markets, names) {
  const direct = names.find((name) => markets[name]);
  return direct ?? Object.keys(markets).find((key) => names.includes(markets[key].conditionId));
}
/** @param {object} markets — from getState() */
export function factOf(markets, market) {
  return market ? markets[keyOf(markets, namesOf(market))] : undefined;
}

/** The result that the app itself saved of a market: { result, at }, or null. `result` is null where an earlier version only took it from the last prices. */
function savedResult({ record, bets }) {
  if (record?.outcome) return { result: record.outcome.result, at: Date.parse(record.outcome.closedAt ?? record.outcome.recordedAt) || null };
  const entry = bets.find((e) => e.autoResolved && e.result) ?? bets.find((e) => e.autoResolved);
  return entry ? { result: entry.result ?? null, at: Date.parse(entry.resolvedAt) || null } : null;
}

/** Whether a saved estimate has another result than the fact: it could not be stored, or came back with an import. */
const isUncorrected = (fact, { record }) => fact?.result != null && record?.outcome != null && record.outcome.result !== fact.result;

/** The fact of a market after the website's answer, and what of it is news. */
function compare(fact, mine, raw, now) {
  const news = [];
  if (!raw) {
    const since = fact?.missingSince ?? now;
    const next = { question: mine.question, status: 'open', ...fact, missingSince: since };
    if (now - since < GONE_AFTER_MS || fact?.status === 'gone') return { next, news };
    return { next: { ...next, status: 'gone' }, news: [{ kind: 'gone' }] };
  }
  const conditionId = raw.conditionId ? String(raw.conditionId).toLowerCase() : null;
  const result = outcomeOf(raw);
  if (result) {
    const known = fact?.result ? { result: fact.result, at: fact.resultAt } : savedResult(mine);
    const changed = known?.result != null && known.result !== result;
    if (changed) news.push({ kind: 'changed', before: known.result, at: known.at ?? now, result });
    return { news, next: { question: raw.question, conditionId, status: 'resolved', result, resultAt: changed ? now : known?.at ?? (Date.parse(raw.closedTime?.replace(' ', 'T').replace(/\+00$/, 'Z')) || now), askedAt: now } };
  }

  const uma = raw.umaResolutionStatus;
  const next = {
    question: raw.question, conditionId, end: raw.endDate ?? null, rules: raw.description ?? '',
    status: raw.closed ? 'closed' : uma === 'proposed' || uma === 'disputed' ? uma : 'open',
  };
  const prices = raw.closed && uma === 'resolved' ? listedPrices(raw) ?? fact?.prices : null;
  if (prices?.length === 2 && prices.every(Number.isFinite)) next.prices = prices; // an earlier version saved unreadable ones too
  if (fact?.disputed || uma === 'disputed' || list(raw.umaResolutionStatuses).includes('disputed')) next.disputed = true;
  // Without its rules it was only missing so far; one that had a result is open again
  if (fact?.rules === undefined) return { next, news };

  const changes = { ...fact.changes };
  const change = (kind, before, after) => {
    news.push({ kind, before, now: after });
    changes[kind] = { before: changes[kind]?.before ?? before, now: after };
  };
  if (words(fact.rules) !== words(next.rules)) change('rules', fact.rules, next.rules);
  if (fact.question !== next.question) change('question', fact.question, next.question);
  if (!raw.closed && fact.end && next.end && Date.parse(fact.end) !== Date.parse(next.end)) change('end', fact.end, next.end);
  if (Object.keys(changes).length > 0) next.changes = changes;
  if (next.disputed && !fact.disputed) news.push({ kind: 'disputed', again: next.status !== 'disputed' });
  if (next.status === 'closed' && (fact.status !== 'closed' || (next.prices && !fact.prices))) news.push({ kind: 'closed', prices: next.prices });
  return { next, news };
}

/**
 * @param {object} opts
 * @param {object} opts.messages — see createMessages
 * @param {function} [opts.isSettled] — (mine) => whether the app knows its result already
 * @param {function} opts.ask — async ({ ids?, conditionIds?, closed }) => the raw markets; throws on failure
 */
export function createMarketFacts({ messages, ask, isSettled = () => false }) {
  const listeners = new Set();
  const notes = storedNotes(FACTS_KEY, (x) => isObject(x) && isObject(x.markets));
  const read = () => notes.read()?.markets ?? {};
  let state = read();
  const publish = () => { state = read(); listeners.forEach((listener) => listener()); };
  const write = (markets) => { notes.write({ markets }); publish(); };
  const put = (markets, names, raw, next) => {
    const { [keyOf(markets, names)]: _, ...others } = markets;
    return { ...others, [raw?.id ?? names[0]]: next };
  };

  /** What the website said about these markets: [mine, raw or null when it does not have it][]. */
  function take(answers) {
    let markets = read();
    for (const [mine, raw] of answers) {
      if (isBehind(mine, raw)) continue;
      const names = namesOf(mine);
      const fact = markets[keyOf(markets, names)];
      const { next, news } = compare(fact, mine, raw, Date.now());
      if (isUncorrected(fact, mine) && outcomeOf(raw) === fact.result) correctOutcome(mine.record.marketId, raw);
      if (news.length > 0) messages.later(`facts:${names[0]}`, () => report(mine, raw));
      else if (JSON.stringify(next) !== JSON.stringify(fact)) markets = put(markets, names, raw, next);
    }
    if (markets !== state && JSON.stringify(markets) !== JSON.stringify(read())) write(markets);
  }

  /** The live connection tells a result before the website's list has it. */
  const isBehind = (mine, raw) => raw?.closed && !outcomeOf(raw) && isSettled(mine);

  /** The 10 seconds are over. Another tab may have been first: then nothing is news any more. */
  function report(mine, raw) {
    const names = namesOf(mine);
    const markets = read();
    const { next, news } = compare(markets[keyOf(markets, names)], mine, raw, Date.now());
    if (news.length === 0 || isBehind(mine, raw)) return null;
    write(put(markets, names, raw, next));
    const isBet = mine.held.length > 0 || mine.bets.length > 0;
    return news.map((item) => {
      if (item.kind === 'disputed' && !isBet) return null; // the line beside it is enough
      if (item.kind === 'changed') {
        if (mine.record) correctOutcome(mine.record.marketId, raw);
        correctJournal(mine.bets, item.result);
      }
      return {
        kind: item.kind, market: mine.id ?? raw?.id ?? mine.conditionId, text: newsText({ ...mine, question: raw?.question ?? mine.question }, item),
        why: mine.held.length > 0 ? 'held' : isBet ? 'journal' : 'estimate',
        pop: item.kind === 'changed' ? mine.held.length > 0 : isBet && ['rules', 'disputed'].includes(item.kind),
      };
    });
  }

  /** Ask about `mine`, which are open or closed. `control`: a market that the website must have. */
  async function askAbout(mine, closed, control) {
    const answers = [];
    for (const [name, field] of [['ids', 'id'], ['conditionIds', 'conditionId']]) {
      const some = mine.filter((m) => (name === 'ids') === (m.id != null) && m[field] != null);
      const extra = control?.[field] != null ? [String(control[field])] : [];
      for (let i = 0; i < some.length; i += AT_ONCE - extra.length) {
        const batch = some.slice(i, i + AT_ONCE - extra.length);
        try {
          const found = await ask({ ids: undefined, conditionIds: undefined, [name]: [...batch.map((m) => String(m[field])), ...extra], closed });
          const byName = new Map(found.flatMap((raw) => namesOf(raw).map((n) => [n, raw])));
          for (const m of batch) answers.push([m, namesOf(m).map((n) => byName.get(n)).find(Boolean) ?? null, found.length > 0]);
        } catch (e) {
          console.warn('[marketFacts] Could not ask about markets:', e.message);
        }
      }
    }
    return answers;
  }

  return {
    /**
     * Look for changes.
     * @param {object[]} positions — what is held; @param wallet — as for createResultWatch
     * @param {object} [control] — a market that is open and not the user's: when the website does not
     *   have that one either, its answer says nothing about the others
     * @param {boolean} [onlyNew] — ask only about markets that have not been asked about yet
     */
    async check({ positions, wallet, control, onlyNew = false }) {
      const now = Date.now();
      const mine = yourMarkets(positions);
      const markets = read();
      const open = [];
      const settled = [];
      for (const m of mine) {
        const fact = factOf(markets, m);
        if (onlyNew && fact) continue;
        const known = fact?.result ? { at: fact.resultAt } : savedResult(m) ?? (m.result ? { at: null } : null);
        if (!known) open.push(m);
        else if (known.at != null && now - known.at > ASK_RESULT_FOR_MS) continue;
        else if (!(now - fact?.askedAt < ASK_RESULT_EVERY_MS) || isUncorrected(fact, m)) settled.push(m);
      }
      if (wallet !== undefined && !onlyNew) { // the list is complete: those that are not the user's any more are forgotten
        const names = new Set(mine.flatMap(namesOf));
        const kept = Object.entries(markets).filter(([key, { conditionId }]) => names.has(key) || names.has(conditionId));
        if (kept.length < Object.keys(markets).length) write(Object.fromEntries(kept));
      }
      const first = await askAbout(open, false, control);
      take(first.filter(([, raw]) => raw));
      const missing = first.filter(([, raw, normal]) => !raw && normal).map(([m]) => m);
      take(await askAbout(missing, true));
      take((await askAbout(settled, true)).filter(([, raw]) => raw));
    },
    /** The result of a market has come: that it closed is no news any more. */
    settled(id) { messages.forget(`facts:${id}`); },
    /** The panel of a market has been closed, with the changes it showed. */
    seen(id) {
      const markets = read();
      const key = keyOf(markets, namesOf({ id }));
      if (!markets[key]?.changes) return;
      const { changes: _, ...fact } = markets[key];
      write({ ...markets, [key]: fact });
    },
    getState: () => state,
    listen(listener) {
      const onStorage = (e) => { if (e.key === null || e.key === FACTS_KEY) publish(); };
      listeners.add(listener);
      window.addEventListener('storage', onStorage);
      return () => { listeners.delete(listener); window.removeEventListener('storage', onStorage); };
    },
  };
}
