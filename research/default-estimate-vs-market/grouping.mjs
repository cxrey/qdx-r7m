// Which markets count as ONE group of evidence (see METHOD.md §5).
// Uses only the market's event, tags, series and dates — never its price or outcome.
import { DAY } from './lib.mjs';

const month = (t) => new Date(t * 1000).toISOString().slice(0, 7);
const week = (t) => { // ISO-style week, starting Monday
  const d = Math.floor(t / DAY);
  return new Date((d - ((d + 3) % 7)) * DAY * 1000).toISOString().slice(0, 10);
};
const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);

/** The match an event belongs to: "mlb-chc-cle-2026-04-05-more-markets" → "mlb-chc-cle-2026-04-05". */
export const matchBase = (m) => {
  const x = /^(.+?-\d{4}-\d\d-\d\d)(?:-|$)/.exec(m.evSlug ?? '');
  return m.gameId != null && x ? x[1] : null;
};

/** The unit that is sampled: a match, else an event. */
export const sampleUnit = (m) => matchBase(m) ?? `ev${m.ev}`;

const CRYPTO_ASSET = /\b(bitcoin|btc|ethereum|eth|solana|sol|xrp|dogecoin|doge|bnb|hyperliquid|hype|cardano|litecoin|crypto market cap)\b/i;
const PRICE_WORDS = /\b(above|below|between|reach|hit|dip|less than|greater than|up or down|price|all[- ]time high|outperform|close)\b|\$\d/i;
const THEMES = [
  // [name, tags, period of the block]
  ['markets', ['equities', 'stocks', 'commodities', 'oil', 'finance-updown', 'hit-price', 'pyth-finance', 'indices', 'forex', 'nymex-crude-oil-futures'], week],
  ['macro', ['fed', 'fed-rates', 'macro-indicators', 'inflation', 'economic-policy', 'jobs', 'jerome-powell'], month],
  ['tweets', ['tweets-markets'], week],
  ['weather', ['weather'], day],
  ['mideast', ['iran', 'israel', 'middle-east', 'strait-of-hormuz', 'gaza', 'lebanon', 'syria', 'yemen', 'houthi', 'trump-iran'], month],
  ['ukraine', ['ukraine', 'russia', 'ukraine-map', 'ukraine-peace-deal'], month],
];

/**
 * Primary group. Same match → one group. Markets driven by one underlying story
 * (crypto prices, financial prices, the Fed, tweet counts, weather, the Middle
 * East, Ukraine) → one group per calendar block. Everything else → its event.
 */
export function groupOf(m) {
  const match = matchBase(m);
  if (match) return `match:${match}`;
  const tags = new Set(m.tags ?? []);
  if (tags.has('crypto-prices') || (CRYPTO_ASSET.test(m.q) && PRICE_WORDS.test(m.q))) return `crypto:${week(m.closed)}`;
  for (const [name, list, block] of THEMES) if (list.some((t) => tags.has(t))) return `${name}:${block(m.closed)}`;
  return `event:${m.ev}`;
}

/** Broad category, from Polymarket's own tags. */
export function categoryOf(m) {
  const tags = new Set(m.tags ?? []);
  const has = (...t) => t.some((x) => tags.has(x));
  if (m.gameId != null || has('sports', 'esports', 'games')) return 'Sports';
  if (has('crypto', 'crypto-prices', 'up-or-down') || CRYPTO_ASSET.test(m.q)) return 'Crypto';
  if (has('finance', 'economy', 'business', 'equities', 'commodities', 'fed', 'fed-rates')) return 'Finance & economy';
  if (has('weather')) return 'Weather';
  if (has('tweets-markets', 'mention-markets')) return 'Tweets & mentions';
  if (has('geopolitics', 'world', 'middle-east', 'ukraine')) return 'Geopolitics';
  if (has('politics', 'elections')) return 'Politics';
  if (has('pop-culture', 'culture', 'tech', 'ai', 'movies', 'music', 'awards')) return 'Culture & tech';
  return 'Other';
}

/** Much coarser groups for the robustness check: league × month for sport, else category × month. */
export function broadGroupOf(m) {
  const c = categoryOf(m);
  return `${c === 'Sports' ? `sports/${m.series ?? 'other'}` : c}:${month(m.closed)}`;
}
