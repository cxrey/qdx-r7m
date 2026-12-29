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
 */
import { marketEstimate, scoredVersion } from './estimates';

// ─── Groups ─────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const month = (t) => day(t).slice(0, 7);
const week = (t) => { // named after its Monday
  const d = Math.floor(t / DAY_MS);
  return day((d - ((d + 3) % 7)) * DAY_MS);
};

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

/** The group a settled market belongs to: its match, else its story and period, else its event. */
export function groupOf({ marketId, question, outcome }) {
  // "mlb-chc-cle-2026-04-05-more-markets" is about the match "mlb-chc-cle-2026-04-05"
  const match = outcome.gameId != null && /^(.+?-\d{4}-\d\d-\d\d)(?:-|$)/.exec(outcome.eventSlug ?? '');
  if (match) return `match:${match[1]}`;
  const tags = new Set(outcome.tags);
  const closed = Date.parse(outcome.closedAt ?? outcome.endDate ?? outcome.recordedAt);
  if (tags.has('crypto-prices') || (CRYPTO_ASSET.test(question) && PRICE_WORDS.test(question))) return `crypto:${week(closed)}`;
  for (const [name, list, period] of THEMES) if (list.some((t) => tags.has(t))) return `${name}:${period(closed)}`;
  return `event:${outcome.eventId ?? `of market ${marketId}`}`;
}

// ─── The interval ───────────────────────────────────────────────────

const T975 = [NaN, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228];

/** 97.5th percentile of Student's t: from tables up to 10 degrees of freedom, then by expansion. */
export function t975(df) {
  if (df < T975.length) return T975[df];
  const z = 1.959964;
  return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df ** 2)
    + (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * df ** 3);
}

const mean = (list) => list.reduce((sum, x) => sum + x, 0) / list.length;

/**
 * Half the width of the 95% interval around the average difference.
 *
 * The usual estimate — how much the groups differ from each other — is far too
 * small while something unlikely has not happened yet: 20 longshots that all
 * lost look like 20 identical results. So the interval is never narrower than
 * chance alone would make it if either set of probabilities were right
 * (taking a group's markets as moving together, the widest case).
 */
function halfWidth(groups, difference) {
  const G = groups.length;
  const seen = Math.sqrt(groups.reduce((sum, g) => sum + (g.difference - difference) ** 2, 0) / (G - 1) / G);
  const chance = Math.sqrt(groups.reduce((sum, g) => sum + g.chance ** 2, 0)) / G;
  return t975(G - 1) * Math.max(seen, chance);
}

/** One scored market: both squared errors, and how much chance moves their difference. */
function score(record, version) {
  const p = version.yes;
  const q = marketEstimate(version);
  const y = record.outcome.result === 'YES' ? 1 : 0;
  const mine = (p - y) ** 2;
  const market = (q - y) ** 2;
  return {
    record, version, group: groupOf(record), marketYes: q, mine, market, difference: mine - market,
    chance: 2 * Math.abs(p - q) * Math.sqrt(Math.max(p * (1 - p), q * (1 - q))),
  };
}

/**
 * @param {object[]} records — saved markets (estimates.js)
 * @returns {{ scored: object[], waiting: object[], leftOut: Array<{ record: object, reason: string }>, summary: object }}
 *   summary: { markets, groups, mine, market, difference, low, high, verdict }. `difference` is
 *   mine − market, so below zero means the user was more accurate. `verdict` is 'mine' or
 *   'market', and null until the interval (low to high) leaves out zero.
 */
export function compareWithMarket(records) {
  const scored = [];
  const waiting = [];
  const leftOut = [];
  for (const record of records) {
    const { status, version, reason } = scoredVersion(record);
    if (status === 'scored') scored.push(score(record, version));
    else if (status === 'waiting') waiting.push(record);
    else leftOut.push({ record, reason });
  }

  const byGroup = new Map();
  for (const s of scored) {
    if (!byGroup.has(s.group)) byGroup.set(s.group, []);
    byGroup.get(s.group).push(s);
  }
  const groups = [...byGroup.values()].map((list) => ({
    mine: mean(list.map((s) => s.mine)), market: mean(list.map((s) => s.market)),
    difference: mean(list.map((s) => s.difference)), chance: mean(list.map((s) => s.chance)),
  }));

  const summary = { markets: scored.length, groups: groups.length, mine: null, market: null, difference: null, low: null, high: null, verdict: null };
  if (groups.length > 0) {
    for (const key of ['mine', 'market', 'difference']) summary[key] = mean(groups.map((g) => g[key]));
  }
  if (groups.length > 1) {
    const half = halfWidth(groups, summary.difference);
    summary.low = summary.difference - half;
    summary.high = summary.difference + half;
    if (summary.high < 0) summary.verdict = 'mine';
    else if (summary.low > 0) summary.verdict = 'market';
  }
  return { scored, waiting, leftOut, summary };
}
