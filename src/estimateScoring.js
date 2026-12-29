/**
 * Are the user's estimates more accurate than the market's prices?
 *
 * Both are scored on the same markets at the same moments by squared error:
 * (probability of YES − 1 if YES happened, else 0)². Lower is better.
 *
 * Related markets are not separate evidence, so they form one group, and each
 * group counts once: every figure is an average over groups of the average in
 * the group. The grouping rules are those of the study in
 * research/default-estimate-vs-market (METHOD.md §5); a test keeps them equal.
 *
 * The interval may be looked at at any time (confidenceSequence.js). For that,
 * when a group starts to count must not depend on how its markets turned out:
 *  - A market counts from its scheduled end on, even if it settled before. "Will X happen
 *    by December?" settles early only if X happened.
 *  - A group counts once all of it is due. Until then its average could still change.
 *  - While a market that is due has no outcome yet, the interval covers both outcomes.
 *  - An estimate entered after the results of its group were known starts a new group.
 */
import { isLate, marketEstimate, scoredVersion } from './estimates';
import { confidenceSequence } from './confidenceSequence';

// ─── Groups ─────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const text = (t) => new Date(t).toISOString().slice(0, 10);
// Each gives the name of the period a time lies in, and when that period is over
const day = (t) => [text(t), (Math.floor(t / DAY_MS) + 1) * DAY_MS];
const week = (t) => { // named after its Monday
  const d = Math.floor(t / DAY_MS);
  const monday = d - ((d + 3) % 7);
  return [text(monday * DAY_MS), (monday + 7) * DAY_MS];
};
const month = (t) => [text(t).slice(0, 7), Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth() + 1)];

const CRYPTO_ASSET = /\b(bitcoin|btc|ethereum|eth|solana|sol|xrp|dogecoin|doge|bnb|hyperliquid|hype|cardano|litecoin|crypto market cap)\b/i;
const PRICE_WORDS = /\b(above|below|between|reach|hit|dip|less than|greater than|up or down|price|all[- ]time high|outperform|close)\b|\$\d/i;
/** Markets driven by one story: [name, Polymarket tags, how long one group lasts]. */
const THEMES = [
  ['markets', ['equities', 'stocks', 'commodities', 'oil', 'finance-updown', 'hit-price', 'pyth-finance', 'indices', 'forex', 'nymex-crude-oil-futures'], week],
  ['macro', ['fed', 'fed-rates', 'macro-indicators', 'inflation', 'economic-policy', 'jobs', 'jerome-powell'], month],
  ['tweets', ['tweets-markets'], week],
  ['weather', ['weather'], day],
  ['mideast', ['iran', 'israel', 'middle-east', 'strait-of-hormuz', 'gaza', 'lebanon', 'syria', 'yemen', 'houthi', 'trump-iran'], month],
  ['ukraine', ['ukraine', 'russia', 'ukraine-map', 'ukraine-peace-deal'], month],
];

/** [the group a market belongs to, when that group can get no more markets — for those of one story and period] */
function locate({ marketId, question, outcome }) {
  // "mlb-chc-cle-2026-04-05-more-markets" is about the match "mlb-chc-cle-2026-04-05"
  const match = outcome.gameId != null && /^(.+?-\d{4}-\d\d-\d\d)(?:-|$)/.exec(outcome.eventSlug ?? '');
  if (match) return [`match:${match[1]}`];
  const tags = new Set(outcome.tags);
  const closed = Date.parse(outcome.closedAt ?? outcome.endDate ?? outcome.recordedAt);
  const story = (name, period) => { const [label, over] = period(closed); return [`${name}:${label}`, over]; };
  if (tags.has('crypto-prices') || (CRYPTO_ASSET.test(question) && PRICE_WORDS.test(question))) return story('crypto', week);
  for (const [name, list, period] of THEMES) if (list.some((t) => tags.has(t))) return story(name, period);
  return [`event:${outcome.eventId ?? `of market ${marketId}`}`];
}

/** The group a settled market belongs to: its match, else its story and period, else its event. */
export const groupOf = (record) => locate(record)[0];

// ─── The comparison ─────────────────────────────────────────────────

const mean = (list) => list.reduce((sum, x) => sum + x, 0) / list.length;

/** One market: the squared errors if known, how far apart they could be, and when it is due. */
function score(record, version, outcome) {
  const p = version.yes;
  const q = marketEstimate(version);
  const [ifYes, ifNo] = [(p - 1) ** 2 - (q - 1) ** 2, p ** 2 - q ** 2]; // mine − market's
  const range = { min: Math.min(ifYes, ifNo), max: Math.max(ifYes, ifNo) };
  const end = Date.parse(version.endDate);
  const [group, over = -Infinity] = locate({ ...record, outcome });
  const item = { record, version, group, marketYes: q, ...range, entered: Date.parse(version.at) };
  if (!record.outcome) return { ...item, low: range.min, high: range.max, due: Math.max(over, end) };
  const y = record.outcome.result === 'YES' ? 1 : 0;
  const closed = Date.parse(outcome.closedAt ?? outcome.endDate ?? outcome.recordedAt);
  const difference = y ? ifYes : ifNo;
  return { ...item, mine: (p - y) ** 2, market: (q - y) ** 2, difference, low: difference, high: difference, due: Math.max(over, closed, end || -Infinity) };
}

/** Markets without an outcome that have an estimate to score. What is not known yet about their group is taken from a settled market of the same event. */
function pending(waiting, scored) {
  const known = new Map(scored.filter((s) => s.record.slug).map((s) => [s.record.slug, s.record.outcome]));
  return waiting.flatMap((record) => {
    const version = record.versions.filter((v) => !isLate(v)).at(-1);
    if (!version || marketEstimate(version) == null || !Number.isFinite(Date.parse(version.endDate))) return [];
    const event = record.slug ? `with ${record.slug}` : null;
    return [score(record, version, { eventId: event, eventSlug: record.slug, tags: [], ...known.get(record.slug), closedAt: version.endDate })];
  });
}

/** Related markets together, except those estimated after the group was due. */
function intoGroups(items) {
  const groups = [];
  const latest = new Map();
  for (const item of [...items].sort((a, b) => a.entered - b.entered)) {
    let group = latest.get(item.group);
    if (!group || item.entered >= group.due) {
      group = { items: [], due: -Infinity };
      latest.set(item.group, group);
      groups.push(group);
    }
    group.items.push(item);
    group.due = Math.max(group.due, item.due);
  }
  return groups;
}

/**
 * @param {object[]} records — saved markets (estimates.js)
 * @returns {{ scored: object[], waiting: object[], leftOut: Array<{ record: object, reason: string }>, summary: object }}
 *   scored: each with `counted`, whether it is in the summary yet, and `countsFrom` (ms), when its group is due.
 *   summary: { markets, groups, mine, market, difference, low, high, verdict } of what counts. `difference`
 *   is mine − market, so below zero means the user was more accurate. `verdict` is 'mine' or
 *   'market', and null until the interval (low to high) leaves out zero.
 */
export function compareWithMarket(records, now = Date.now()) {
  const settled = [];
  const waiting = [];
  const leftOut = [];
  for (const record of records) {
    const { status, version, reason } = scoredVersion(record);
    if (status === 'scored') settled.push(score(record, version, record.outcome));
    else if (status === 'waiting') waiting.push(record);
    else leftOut.push({ record, reason });
  }

  const sequence = confidenceSequence();
  const counted = [];
  const state = new Map();
  for (const { items, due } of intoGroups([...settled, ...pending(waiting, settled)])) {
    const counts = due <= now && items.every((i) => i.record.outcome);
    for (const item of items) state.set(item, { counted: counts, countsFrom: due });
    if (due > now) continue;
    const average = (key) => mean(items.map((i) => i[key]));
    sequence.add({ low: average('low'), high: average('high'), min: average('min'), max: average('max') });
    if (counts) counted.push({ size: items.length, mine: average('mine'), market: average('market'), difference: average('difference') });
  }

  const summary = {
    markets: counted.reduce((sum, g) => sum + g.size, 0), groups: counted.length,
    mine: null, market: null, difference: null, low: null, high: null, verdict: null,
  };
  if (counted.length > 0) {
    for (const key of ['mine', 'market', 'difference']) summary[key] = mean(counted.map((g) => g[key]));
  }
  if (counted.length > 1) {
    Object.assign(summary, sequence.interval());
    summary.verdict = { [-1]: 'mine', 0: null, 1: 'market' }[sequence.leavesOutZero()];
  }
  return { scored: settled.map((s) => ({ ...s, ...state.get(s) })), waiting, leftOut, summary };
}
