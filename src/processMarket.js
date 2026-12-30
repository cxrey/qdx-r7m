import { marketFee } from './feeCalculator';
import { otherSide, quoteFields, settledFields } from './utils/quotePrice';
import { outcomeOf, yesFirst } from './utils/outcomes';

/**
 * Polymarket's main sections: the slug of the tag it puts on an event → what
 * it calls the section. A market's categories are the ones its event is tagged
 * with, and nothing is inferred from the title.
 */
const SECTIONS = new Map([
  ['politics', 'Politics'], ['elections', 'Elections'], ['geopolitics', 'Geopolitics'], ['world', 'World'],
  ['sports', 'Sports'], ['esports', 'Esports'], ['crypto', 'Crypto'], ['finance', 'Finance'], ['economy', 'Economy'],
  ['business', 'Business'], ['tech', 'Tech'], ['ai', 'AI'], ['pop-culture', 'Culture'], ['science', 'Science'],
  ['climate-science', 'Climate & Science'], ['weather', 'Weather'], ['mentions', 'Mentions'],
]);
export const ALL_CATEGORIES = [...SECTIONS.values()];

function categoriesOf(market) {
  const tags = market.tags ?? market.events?.[0]?.tags;
  if (!Array.isArray(tags)) return [];
  const slugs = new Set(tags.map((tag) => String(tag?.slug ?? '').toLowerCase()));
  return [...SECTIONS].filter(([slug]) => slugs.has(slug)).map(([, name]) => name);
}

/** A JSON-encoded array (Gamma's clobTokenIds) or a plain array (positionIds) → array of strings. */
function decodeIdList(value) {
  const list = typeof value === 'string' ? JSON.parse(value) : value;
  if (!Array.isArray(list)) throw new Error('not an array');
  return list.map(String);
}

/**
 * The market's trading asset IDs ([YES, NO]) for its protocol version:
 * "v2" → positionIds, "v1" → clobTokenIds (JSON text). A missing version is
 * treated as v1 (older payloads and direct lookups predate the field). An
 * unknown version yields no IDs rather than possibly-wrong ones — the docs
 * say to reject it — so the market simply gets no book/WS data.
 * @returns {string[]}
 */
export function tradingAssetIds(market) {
  const version = market.version ?? 'v1';
  const source = version === 'v2' ? market.positionIds : version === 'v1' ? market.clobTokenIds : undefined;
  if (source === undefined) {
    if (version !== 'v1' && version !== 'v2') console.warn(`[processMarket] Unsupported market version "${version}" for`, market.id);
    return [];
  }
  if (source == null) return [];
  try {
    return decodeIdList(source);
  } catch (e) {
    console.warn(`[processMarket] Malformed ${version === 'v2' ? 'positionIds' : 'clobTokenIds'} for`, market.id, e.message);
    return [];
  }
}

/** `outcomes` or `outcomePrices`: JSON text or an array → array, or [] with a warning. */
function decodeList(market, field) {
  const value = market[field];
  if (value == null || value === '') return [];
  try {
    const list = typeof value === 'string' ? JSON.parse(value) : value;
    if (Array.isArray(list)) return list;
  } catch { /* not JSON */ }
  console.warn(`[processMarket] Malformed ${field} for`, market.id);
  return [];
}

/** The value as a number from `min` to `max`, or null: missing, unreadable or impossible. */
function numberIn(value, min, max = Infinity) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return n >= min && n <= max && Number.isFinite(n) ? n : null;
}

/** A best bid or offer: a price something can trade at. Polymarket sends 0 and 1 for an empty side. */
function quote(value) {
  const price = numberIn(value, 0, 1);
  return price > 0 && price < 1 ? price : null;
}

/** The scheduled end as ISO text, or null. */
function endOf(market) {
  const date = new Date(market.endDate || market.events?.[0]?.endDate || NaN);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * A raw Gamma market as the app uses it: what Polymarket sent, decoded and
 * checked. Yes is always first. A value that is missing or impossible is null,
 * and so are the prices when they cannot be relied on: see quotePrice.js.
 */
export function processMarket(market) {
  const names = decodeList(market, 'outcomes').map(String);
  let bestBid = quote(market.bestBid);
  let bestAsk = quote(market.bestAsk);
  let lastTradePrice = numberIn(market.lastTradePrice, 0, 1);
  if (bestBid > bestAsk && bestAsk != null) console.warn('[processMarket] Crossed book for', market.id, `bid=${bestBid} ask=${bestAsk}`);
  // These three are of the market's first outcome
  if (names.length === 2 && yesFirst(names, names) !== names) {
    [bestBid, bestAsk, lastTradePrice] = [otherSide(bestAsk), otherSide(bestBid), otherSide(lastTradePrice)];
  }
  const result = outcomeOf(market);

  return {
    id: market.id,
    question: market.question || market.title || 'Untitled',
    eventTitle: market.events?.[0]?.title || null,
    slug: market.events?.[0]?.slug || market.slug || '', // the event's, shared by its markets
    marketSlug: market.slug || '',
    description: market.description || '',
    outcomes: names.length === 2 ? yesFirst(names, names) : null, // what the two sides are called
    // bestBid, bestAsk, spread, yesPrice, noPrice. The website's own `outcomePrices`
    // are not used: they have the middle of any two offers, also of 2 and 95¢
    ...quoteFields(bestBid, bestAsk),
    ...(market.closed && settledFields(result)),
    lastTradePrice, // of Yes: the list does not have trades of No
    lastTradeAt: null, // ms; the list does not say
    volume: numberIn(market.volume, 0),
    volume24hr: numberIn(market.volume24hr, 0),
    endDateIso: endOf(market),
    categories: categoriesOf(market),
    feeParams: marketFee(market),
    conditionId: market.conditionId || market.condition_id || null,
    // The outcome IDs used for order books, prices and WebSocket subscriptions.
    // Kept under the historical name `clobTokenIds`, but per the Protocol V2
    // migration (docs.polymarket.com/migrate/polymarket-v2/api-integrations)
    // they depend on the market's `version`: see tradingAssetIds.
    clobTokenIds: yesFirst(names, tradingAssetIds(market)),
    version: market.version ?? 'v1',
    active: market.active,
    closed: market.closed,
    result, // 'YES', 'NO', 'VOID' (50/50), or null without a result
  };
}
