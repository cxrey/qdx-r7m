import { truncateSlugNumerics } from './utils/detectMarketLink';
import { withTimeout, TIMEOUT_GAMMA_PAGE } from './fetchUtils';
import { throwIfRateLimited } from './clobErrorHandler';
import { parseGammaMarkets, parseOrderBook } from './schemas';

import { GAMMA_API, CLOB_API } from './apiConfig';
import { dataApiGet } from './dataApi';
import { pauseGamma } from './gammaPause';
import { CATALOG_MIN_VOLUME } from './engineConfig';

const PAGE_SIZE = 100;
const MAX_PAGES = 200; // Safety cap across all bands: 200 pages × 100 events/page = 20K events max (markets are nested per event, so more markets)
const PAGE_ATTEMPTS = 2; // One retry for a timed-out / 5xx / network-failed page — a cursor chain can't skip a page
const RETRY_DELAY_MS = 1_000; // Pause before that retry, so a struggling server isn't hit again instantly

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// Gamma's offset pagination rejects offset > 2000 with 422 ("use /events/keyset
// for deeper pagination"), which capped the catalog at ~2,100 events. The crawl
// uses /events/keyset cursors instead. A cursor chain is strictly sequential, so
// to keep the parallelism of the old 5-way offset batches, the catalog is split
// into volume bands with one cursor chain each. Edges are rough quantiles of
// active events at or above the catalog floor (Oct 2026); uneven bands only
// cost wall-clock time, never coverage. Bands are listed in descending volume,
// so concatenating them preserves the global order=volume desc ordering. The
// bottom band starts at CATALOG_MIN_VOLUME: events below it (by TOTAL event
// volume) are not loaded; all markets inside qualifying events are.
const VOLUME_BANDS = [
  [250_000, null],
  [80_000, 250_000],
  [40_000, 80_000],
  [22_000, 40_000],
  [CATALOG_MIN_VOLUME, 22_000],
];

// ── Request-level timeouts ──────────────────────────────────────
// Prevents hung fetches from blocking a band's cursor chain indefinitely.
// TIMEOUT_GAMMA_PAGE (10s) imported from fetchUtils.js
const TIMEOUT_ORDER_BOOK = 5_000;    // 5s per order book request
const TIMEOUT_LOOKUP = 8_000;        // 8s per direct lookup request

/**
 * Whether a market nested in an open event is actually listed for trading.
 * `closed=false` on /events filters EVENTS, not their markets. An open event
 * still carries markets that have resolved (closed, prices settled at 0/1) and
 * placeholder slots like "Person X" (inactive, never traded, no prices) — in
 * Oct 2026, 43% of the markets in qualifying events.
 */
export function isListedMarket(market) {
  return market.active !== false && market.closed !== true && market.archived !== true;
}

/**
 * Flatten an array of event objects into individual listed market objects.
 * Injects parent event metadata (tags, slug, openInterest, etc.) into each
 * nested market so processMarket can read market.events[0].tags etc.
 */
export function flattenEventsToMarkets(events) {
  const markets = [];
  for (const event of events) {
    const { markets: nestedMarkets, ...eventData } = event;
    if (!Array.isArray(nestedMarkets)) continue;
    for (const market of nestedMarkets) {
      if (!isListedMarket(market)) continue;
      market.events = [eventData];
      markets.push(market);
    }
  }
  return markets;
}

/**
 * One page of open events. A page that timed out, got a 5xx or no connection
 * is asked for once more: a cursor chain can't skip a page. The time in the
 * address gets it as it is now, see fetchClosedMarkets.
 *
 * @param {string} query — what follows the page size and `closed=false`
 * @returns {Promise<{ events: object[], next: string|null } | { status: number, retryAfter: string|null } | null>}
 *   `status`: the HTTP status with which the request was refused (4xx). null:
 *   no answer, or one without a list of events. Throws only when `signal` aborts.
 */
export async function fetchEventPage(query, signal) {
  for (let attempt = 1; attempt <= PAGE_ATTEMPTS; attempt++) {
    if (attempt > 1) await delay(RETRY_DELAY_MS);
    signal?.throwIfAborted();
    try {
      const res = await fetch(`${GAMMA_API}/events/keyset?limit=${PAGE_SIZE}&closed=false${query}&_=${Date.now()}`, { signal: withTimeout(signal, TIMEOUT_GAMMA_PAGE) });
      if (res.ok) {
        const data = await res.json();
        // Even an empty page has a list; without one this is not Gamma's answer
        if (Array.isArray(data?.events)) return { events: data.events, next: data.next_cursor || null };
        console.warn('[fetchEventPage] The page has no list of events:', query);
        return null;
      }
      if (res.status !== 429) console.warn(`[fetchEventPage] HTTP ${res.status}:`, query);
      // A 4xx (e.g. a rejected cursor) won't change on retry
      if (res.status < 500) return { status: res.status, retryAfter: res.headers?.get('retry-after') ?? null };
    } catch (err) {
      // A caller abort ends the whole crawl; a withTimeout abort is just a failed page
      if (signal?.aborted) throw err;
      console.warn('[fetchEventPage] Page failed:', query, err.message);
    }
  }
  return null;
}

/**
 * Follow one volume band's keyset cursor chain to the end.
 * Pushes each page's events into `events` (so partial results survive a stop)
 * and shares the page budget / rate-limit flag with the other bands via `crawl`.
 *
 * @returns {Promise<boolean>} true only if the band reached the natural end of
 *   its cursor chain. false means it stopped early (failed page, rate limit,
 *   page cap, abort), so its markets are an incomplete set.
 * Throws only on caller abort.
 */
async function crawlVolumeBand([volumeMin, volumeMax], events, crawl, signal) {
  let cursor = null;
  const seen = new Set(); // ids of this band's events
  while (crawl.pages < MAX_PAGES && !crawl.rateLimited) {
    if (signal?.aborted) return false;
    crawl.pages++;

    let query = `&order=volume&ascending=false&volume_min=${volumeMin}`;
    if (volumeMax != null) query += `&volume_max=${volumeMax}`;
    if (cursor) query += `&after_cursor=${encodeURIComponent(cursor)}`;

    const page = await fetchEventPage(query, signal);
    if (page?.status === 429) {
      crawl.rateLimited = true;
      pauseGamma(page.status, page.retryAfter);
    }
    if (!page?.events) return false;

    const seenBefore = seen.size;
    for (const e of page.events) seen.add(e.id);
    events.push(...page.events);
    // Progress counts listed markets in unique, active events only — the same
    // filters applied to the final result — so the counter never overshoots.
    for (const e of page.events) {
      if (e.active === false || crawl.countedEvents.has(e.id)) continue;
      crawl.countedEvents.add(e.id);
      if (Array.isArray(e.markets)) crawl.marketCount += e.markets.filter(isListedMarket).length;
    }
    if (crawl.onProgress && crawl.marketCount > 0) crawl.onProgress(crawl.marketCount);

    if (!page.next || page.events.length === 0) return true; // natural end of band
    if (page.next === cursor && seen.size === seenBefore) { // the same page again
      console.warn(`[fetchAllMarkets] Band ≥${volumeMin} repeats its cursor`);
      return false;
    }
    cursor = page.next;
  }
  return false; // page cap or rate limit stopped the band
}

/**
 * Crawl the active catalog and report whether the crawl was complete.
 *
 * @returns {Promise<{ markets: object[], complete: boolean, rateLimited?: true }>}
 *   complete is false when any band stopped early. Callers that REPLACE
 *   their market set (Tier 3) must not treat markets missing from an
 *   incomplete crawl as removed — a single failed page ends its whole band.
 *   Even a complete crawl can lack an event whose volume moved it past the
 *   page being read (see mergeCrawl).
 */
export async function fetchCatalog(onProgress, signal) {
  const startTime = Date.now();
  // Fetches from /events (not /markets) to get event-level tags for fee category resolution.
  // Each event contains nested markets which are flattened after fetch.
  const crawl = { pages: 0, marketCount: 0, countedEvents: new Set(), rateLimited: false, onProgress };
  const bandEvents = VOLUME_BANDS.map(() => []);

  // allSettled, not all: on a caller abort every band must have stopped before
  // bandEvents is read below. Aborted bands keep the pages they already fetched.
  const outcomes = await Promise.allSettled(
    VOLUME_BANDS.map((band, i) => crawlVolumeBand(band, bandEvents[i], crawl, signal))
  );
  const failure = outcomes.find((o) => o.status === 'rejected' && o.reason?.name !== 'AbortError');
  if (failure) throw failure.reason;
  const complete = outcomes.every((o) => o.status === 'fulfilled' && o.value === true);

  if (crawl.rateLimited) {
    console.warn('[fetchAllMarkets] Rate limited — using', crawl.marketCount, 'markets fetched so far');
  }
  if (crawl.pages >= MAX_PAGES) {
    console.warn(`[fetchAllMarkets] Hit MAX_PAGES safety cap (${MAX_PAGES}) — ${crawl.marketCount} markets fetched`);
  }

  // Band edges are inclusive and volumes move mid-crawl, so an event can land
  // in two bands — keep the first (higher-volume band) copy. /events/keyset has
  // no `active` filter (offset /events did), so apply it here.
  const seen = new Set();
  const events = bandEvents.flat().filter((e) => {
    if (e.active === false || seen.has(e.id)) return false;
    seen.add(e.id);
    return true;
  });
  const allRaw = flattenEventsToMarkets(events);

  console.log(`[fetchAllMarkets] Fetch ${complete ? 'complete' : 'INCOMPLETE'}: ${allRaw.length} markets (${events.length} events) in ${Date.now() - startTime}ms (${crawl.pages} pages)`);

  return { markets: parseGammaMarkets(allRaw), complete, ...(crawl.rateLimited && { rateLimited: true }) };
}

/** Crawl the active catalog; markets only (see fetchCatalog for completeness). */
export async function fetchAllMarkets(onProgress, signal) {
  return (await fetchCatalog(onProgress, signal)).markets;
}

export async function fetchOrderBook(tokenId, signal) {
  try {
    const res = await fetch(`${CLOB_API}/book?token_id=${tokenId}`, { signal: withTimeout(signal, TIMEOUT_ORDER_BOOK) });
    throwIfRateLimited(res);
    if (res.status === 404) return { bids: [], asks: [], none: true };
    if (!res.ok) return null;
    return parseOrderBook(await res.json());
  } catch (e) {
    if (e?.status === 429 || e?.status === 403) throw e;
    if (e.name !== 'AbortError') console.warn('[fetchOrderBook] Failed:', e.message);
    return null;
  }
}

// Price history moved off the CLOB host to the Data API on 2026-09-04
// (GET /v2/prices-history — docs.polymarket.com/changelog/predictions). Its
// rules differ from the old CLOB route: `token_id` (not `market`),
// `bucket_seconds` of 60–86,400 (not `fidelity` in minutes), intervals
// 1h/6h/1d/1w/1m/all, and start–end spans of at most 15 days — longer ranges
// fetch interval=all and are trimmed here. Rows come back as
// { timestamp, price } and are returned in the old CLOB shape,
// { history: [{ t, p }] }, which the price chart reads.
const PRICE_HISTORY_MAX_SPAN_S = 15 * 86_400;
const PRICE_HISTORY_INTERVAL_ALIASES = { max: 'all' };

/**
 * @param {string} tokenId — the outcome's trading asset ID
 * @param {string} [interval] — 1h, 6h, 1d, 1w, 1m, all (or max)
 * @param {number} [fidelity] — bucket size in MINUTES (CLOB convention), clamped to the Data API's 1 min–1 day
 * @param {number} [startTs] / [endTs] — unix seconds; used instead of interval when both are set
 * @returns {Promise<{ history: { t: number, p: number }[] } | null>}
 */
export async function fetchPriceHistory(tokenId, interval, fidelity, startTs, endTs, signal) {
  try {
    const params = { token_id: tokenId };
    if (fidelity) params.bucket_seconds = Math.min(86_400, Math.max(60, Math.round(fidelity * 60)));
    let range = null; // trimmed client-side when the span is too long to request
    if (startTs && endTs) {
      if (endTs - startTs <= PRICE_HISTORY_MAX_SPAN_S) {
        params.start = startTs;
        params.end = endTs;
      } else {
        params.interval = 'all';
        range = [startTs, endTs];
      }
    } else if (interval) {
      params.interval = PRICE_HISTORY_INTERVAL_ALIASES[interval] ?? interval;
    }
    const res = await dataApiGet('/v2/prices-history', params, { maxPages: 5, signal });
    if (!res.ok) {
      if (res.error) console.warn(`[fetchPriceHistory] /v2/prices-history ${res.status}: ${res.error}`);
      return null;
    }
    // A cut-short history (page cap reached, or a later page failed) would be
    // shown, cached and pushed to the table as if complete — with the newest
    // points possibly missing. Treat it as a failure instead (not cached;
    // retried on the next load). Pages hold 10,000 rows, so this means an
    // actual error, not normal use.
    if (res.hasMore || res.incomplete) {
      console.warn('[fetchPriceHistory] incomplete history — not using it', res.incomplete ?? 'page cap reached');
      return null;
    }
    const history = [];
    for (const r of res.rows) {
      if (!r || !Number.isFinite(r.timestamp) || !Number.isFinite(r.price)) continue;
      if (range && (r.timestamp < range[0] || r.timestamp > range[1])) continue;
      history.push({ t: r.timestamp, p: r.price });
    }
    history.sort((a, b) => a.t - b.t);
    return { history };
  } catch (e) {
    if (e?.status === 429 || e?.status === 403) throw e;
    if (e.name !== 'AbortError') console.warn('[fetchPriceHistory] Failed:', e.message);
    return null;
  }
}

// --- Direct Lookup API Functions ---
// They return null when Polymarket has no such market, and throw when it could
// not be asked: "rate limited" and "no connection" must not read as "not found".

/** Gamma's answer as JSON, or null when it has no such thing (any 4xx but 403 and 429). */
async function lookUp(path, signal) {
  const res = await fetch(`${GAMMA_API}${path}`, { signal: withTimeout(signal, TIMEOUT_LOOKUP) });
  throwIfRateLimited(res);
  if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
  // A copy is read, so the same reply can answer several lookups
  return res.ok ? res.clone().json() : null;
}

/**
 * Fetch a market directly by its numeric Gamma API ID.
 */
export async function fetchMarketById(id, signal) {
  let data;
  try {
    data = await lookUp(`/markets/${encodeURIComponent(id)}`, signal);
  } catch (err) {
    if (err.name === 'AbortError') return null;
    throw err;
  }
  return data && String(data.id) === String(id) ? { markets: [data], event: null } : null;
}

/**
 * Fetch, of up to 100 markets given by Gamma ID, those that have closed, with
 * their tags. Unlike the lookups below it throws on failure, so "none of them
 * has closed" can be told from "could not ask".
 *
 * Gamma lets every answer be kept for 5 minutes, by the browser and by servers
 * on the way. The time in the address makes it a new question, so that a market
 * that closed a moment ago is not called open.
 */
export const fetchClosedMarkets = (ids, signal) => fetchMarketsNow({ ids, closed: true }, signal);

/**
 * The same for markets that are open, or closed, and by either kind of ID.
 * Those it does not have in that state are left out of the answer.
 * @param {{ ids?: string[], conditionIds?: string[], closed: boolean }} which — one of both lists: Gamma returns nothing for the two together
 */
export async function fetchMarketsNow({ ids = [], conditionIds = [], closed }, signal) {
  // Gamma refuses the whole request over one bad ID
  const query = [
    ...ids.filter((id) => /^\d+$/.test(id)).map((id) => `id=${id}`),
    ...conditionIds.filter((id) => /^0x[0-9a-f]{64}$/i.test(id)).map((id) => `condition_ids=${id}`),
  ].join('&');
  if (!query) return [];
  // Without `limit` Gamma returns 20 markets at most
  const res = await fetch(`${GAMMA_API}/markets?closed=${closed}&include_tag=true&limit=100&${query}&_=${Date.now()}`, { signal: withTimeout(signal, TIMEOUT_LOOKUP) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const markets = await res.json();
  if (!Array.isArray(markets)) throw new Error('unexpected reply');
  return markets;
}

/**
 * Fetch markets/events by slug. Tries events first, then markets,
 * then truncated slug variants, then text search as last resort. /markets
 * leaves out closed ones unless they are asked for; /events does not.
 * Only the exact slug counts, except that a link may carry numbers that the
 * slug itself no longer has; `exact` is false for a market found that way.
 */
export async function fetchMarketBySlug(slug, signal) {
  const truncated = truncateSlugNumerics(slug);
  const named = (name) => `slug=${encodeURIComponent(name)}`;
  const isThis = (m) => !m.slug || m.slug === slug;
  // The same words with other numbers is another market: "above-500" is not "above-900"
  const isNotAnother = (m) => isThis(m) || !new RegExp(`^${truncated}(-\\d+)+$`).test(m.slug);
  const stages = [
    [`/events?${named(slug)}`, true],
    [`/markets?${named(slug)}`, false],
    [`/markets?closed=true&${named(slug)}`, false],
    ...(truncated ? [[`/events?${named(truncated)}`, true, isNotAnother], [`/markets?${named(truncated)}`, false, isNotAnother]] : []),
    [`/markets?_q=${encodeURIComponent((truncated || slug).replace(/-/g, ' '))}&limit=5`, false, isThis],
  ];

  let failure = null;
  for (const [path, areEvents, accept] of stages) {
    let data;
    try {
      data = await lookUp(path, signal);
    } catch (err) {
      if (signal?.aborted || err.status) throw err;
      failure = err;
      continue;
    }
    if (!Array.isArray(data) || data.length === 0) continue;
    const event = areEvents ? data[0] : null;
    const found = areEvents ? event.markets || [] : data;
    const markets = accept ? found.filter(accept) : found;
    if (markets.length > 0 || !accept) return { markets, event, exact: !accept || markets.every((m) => m.slug === slug) };
  }
  if (failure) throw failure;
  return null;
}

/** Raw Gamma market's outcome IDs: CTF token IDs (JSON text) and V2 position IDs. */
function rawOutcomeIds(m) {
  const ids = [];
  for (const v of [m.clobTokenIds, m.positionIds]) {
    try {
      const list = typeof v === 'string' ? JSON.parse(v) : v;
      if (Array.isArray(list)) ids.push(...list.map(String));
    } catch { /* malformed — no ids */ }
  }
  return ids;
}

/**
 * Fetch a market by condition ID. Gamma's filter is `condition_ids`; the
 * old `condition_id` is silently ignored and returns 20 unrelated markets
 * (verified 2026-10-26), so results are also checked to actually match.
 */
export async function fetchMarketByConditionId(conditionId, signal) {
  const wanted = String(conditionId).toLowerCase();
  for (const closed of ['', 'closed=true&']) { // closed markets are left out unless they are asked for
    const data = await lookUp(`/markets?${closed}condition_ids=${encodeURIComponent(conditionId)}`, signal);
    const matches = Array.isArray(data)
      ? data.filter((m) => String(m.conditionId || m.condition_id || '').toLowerCase() === wanted)
      : [];
    if (matches.length > 0) return { markets: matches, event: null };
  }
  return null;
}

/**
 * Fetch a market by an outcome's asset ID: a CTF token ID (clob_token_ids)
 * or, for Protocol V2, a position ID (position_ids). Gamma ignores filter
 * names it doesn't know and returns unrelated markets, so only these two
 * verified names are used (2026-10-26: `positionIds` / `position_id` are
 * ignored; `position_ids` filters) — and results are checked to actually
 * hold the ID, in case a filter is ever ignored again.
 */
export async function fetchMarketByTokenId(tokenId, signal) {
  const wanted = String(tokenId);
  let failure = null;
  for (const param of ['clob_token_ids', 'position_ids', 'closed=true&clob_token_ids', 'closed=true&position_ids']) {
    try {
      const data = await lookUp(`/markets?${param}=${encodeURIComponent(tokenId)}`, signal);
      const matches = Array.isArray(data) ? data.filter((m) => rawOutcomeIds(m).includes(wanted)) : [];
      if (matches.length > 0) return { markets: matches, event: null };
    } catch (e) {
      if (signal?.aborted || e.status) throw e;
      failure = e;
    }
  }
  if (failure) throw failure;
  return null;
}
