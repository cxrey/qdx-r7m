/**
 * TradeFlowEngine.js — who traded a market in the last 24 hours and who holds
 * it: counts and dollar amounts from Polymarket's Data API, and nothing about
 * what they might mean. No React dependencies.
 */

import { CACHE_TTL_24H, CACHE_TTL_5M } from './engineConfig';
import { parseLeaderboard } from './schemas';
import { dataApiGet, toV1Row } from './dataApi';

const LEADERBOARD_CACHE_KEY = 'pm_leaderboard_cache';
const LEADERBOARD_TTL = CACHE_TTL_24H;
const WALLET_HISTORY_PREFIX = 'pm_wallet_hist_';
const WALLET_HISTORY_TTL = CACHE_TTL_24H;
const TRADE_FLOW_CACHE_PREFIX = 'pm_tradeflow_';
const TRADE_FLOW_TTL = CACHE_TTL_5M;

// How many of Polymarket's traders with the largest all-time profit are loaded
export const LEADERBOARD_SIZE = 50;

// ─── Data Fetching ──────────────────────────────────────────────────

// Trades come newest first, 200 per page. A busy market can fill one page in a
// few hours, so follow the cursor until the 24h window is covered — capped so
// the busiest markets cost at most 5 requests (analyzeTradeFlow reports how many
// hours the trades cover).
const TRADE_PAGE_SIZE = 200;
const MAX_TRADE_PAGES = 5;
const TRADE_WINDOW_SEC = 86_400;

/**
 * @returns {Promise<object[] | null>} trades (newest first) — `[]` when the
 *   market genuinely has none, `null` when the request failed, so callers
 *   can cache "no trades" without caching a failure as one. If a later page
 *   failed, the trades fetched so far are returned with `incomplete: true` —
 *   usable for display, but not a full 24h window, so not to be cached. If
 *   they are all the trades there are, they carry `complete: true`.
 * @throws on 429/403 (with .status)
 */
export async function fetchMarketTrades(conditionId) {
  const since = Date.now() / 1000 - TRADE_WINDOW_SEC;
  try {
    const res = await dataApiGet('/v2/trades', { condition: conditionId, limit: TRADE_PAGE_SIZE }, {
      maxPages: MAX_TRADE_PAGES,
      stopWhen: (page) => page.length === 0 || (page[page.length - 1].timestamp ?? 0) < since,
    });
    if (!res.ok) {
      if (res.error) console.warn(`[TradeFlow] /v2/trades ${res.status}: ${res.error}`);
      return null;
    }
    const trades = res.rows.map((r) => toV1Row(r, 'trade'));
    if (res.incomplete) trades.incomplete = true;
    else if (!res.hasMore && trades.length > 0) trades.complete = true;
    return trades;
  } catch (e) {
    if (e?.status === 429 || e?.status === 403) throw e;
    return null;
  }
}

export async function fetchMarketHolders(conditionId) {
  try {
    const res = await dataApiGet('/v2/holders', { condition: conditionId, limit: 20 });
    if (!res.ok || res.rows.length === 0) return null;
    // One group per outcome token: [{ token, holders: [...] }]
    return res.rows.map((r) => toV1Row(r, 'holderGroup'));
  } catch (e) {
    if (e?.status === 429 || e?.status === 403) throw e;
    // Holders data not available — feature works without it
    return null;
  }
}

export async function fetchLeaderboard() {
  // Check localStorage cache first
  try {
    const cached = localStorage.getItem(LEADERBOARD_CACHE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Date.now() - parsed.ts < LEADERBOARD_TTL) {
        return parsed.data;
      }
    }
  } catch { /* ignore */ }

  // Data API v2: /v2/leaderboard. Params: timePeriod (not "window"),
  // orderBy PNL|VOL, limit (cursor pagination; first page is enough here).
  try {
    const res = await dataApiGet('/v2/leaderboard', { timePeriod: 'ALL', orderBy: 'PNL', limit: LEADERBOARD_SIZE });
    if (!res.ok) {
      console.warn(`[TradeFlow] Leaderboard fetch failed: ${res.status}${res.error ? ` — ${res.error}` : ''}`);
      return null;
    }
    const raw = res.rows.map((r) => toV1Row(r, 'leaderboard'));
    const list = raw.length > 0 ? parseLeaderboard(raw) : raw;
    if (list.length > 0) {
      try {
        localStorage.setItem(LEADERBOARD_CACHE_KEY, JSON.stringify({ data: list, ts: Date.now() }));
      } catch { /* storage full */ }
      return list;
    }
  } catch (err) {
    if (err.name !== 'AbortError') {
      console.warn('[TradeFlow] Leaderboard fetch error:', err.message);
    }
  }

  console.info('[TradeFlow] Leaderboard API returned no data — trades will be shown without trader ranks');
  return null;
}

const MAX_WALLET_HISTORIES = 20; // about 75 KB each, of the browser's 5 MB

/**
 * Delete the public trades of other traders that earlier versions of the app
 * saved, once they are over 24 hours old, and all but the `keep` newest others.
 * Nothing reads or writes them any more, but storage is shared with the user's
 * own data, which must not run out of room. Touches no other key.
 */
export function pruneWalletHistories(keep = MAX_WALLET_HISTORIES) {
  try {
    const saved = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(WALLET_HISTORY_PREFIX)) saved.push({ key, ts: savedAt(key) });
    }
    saved.sort((a, b) => b.ts - a.ts);
    saved.forEach(({ key, ts }, i) => {
      if (i >= keep || Date.now() - ts >= WALLET_HISTORY_TTL) localStorage.removeItem(key);
    });
  } catch { /* storage unavailable */ }
}

/** When a history was saved; 0 (long ago) if it can't be read. */
function savedAt(key) {
  try { return JSON.parse(localStorage.getItem(key)).ts || 0; } catch { return 0; }
}

// ─── Leaderboard Index ──────────────────────────────────────────────

let _leaderboardIndex = null;

export function buildLeaderboardIndex(leaderboardData) {
  if (!leaderboardData || !Array.isArray(leaderboardData)) {
    _leaderboardIndex = new Map();
    return _leaderboardIndex;
  }
  const index = new Map();
  leaderboardData.forEach((entry, i) => {
    // API returns: { proxyWallet, userName, rank, pnl, vol, xUsername, verifiedBadge, profileImage }
    const wallet = (entry.proxyWallet || entry.proxy_wallet || '').toLowerCase();
    if (!wallet) return;
    index.set(wallet, {
      rank: entry.rank ? Number(entry.rank) : i + 1,  // API returns rank as string
      profit: entry.pnl || entry.profit || 0,
      volume: entry.vol || entry.volume || 0,          // API uses "vol", not "volume"
      name: entry.userName || entry.name || null,       // API uses "userName", not "name"
      pseudonym: entry.xUsername || entry.pseudonym || null,
    });
  });
  _leaderboardIndex = index;
  return index;
}

export function getLeaderboardIndex() {
  return _leaderboardIndex || new Map();
}

// ─── Trades of the last 24 hours ────────────────────────────────────

const LARGE_TRADE = 1_000; // dollars
const VERY_LARGE_TRADE = 5_000;

/** Which side a trade or holding is of ('YES' | 'NO'), or null when it doesn't say. */
function sideOf(row, market) {
  const token = row.asset ?? row.token;
  const i = token == null || !Array.isArray(market?.clobTokenIds) ? -1 : market.clobTokenIds.indexOf(token);
  if (i >= 0) return i === 0 ? 'YES' : 'NO'; // clobTokenIds are Yes first
  const name = String(row.outcome ?? '').toLowerCase();
  if (name === 'yes' || name === 'no') return name.toUpperCase();
  const index = row.outcomeIndex ?? row.outcome_index;
  return index === 0 ? 'YES' : index === 1 ? 'NO' : null;
}

const walletOf = (row) => (row.proxyWallet || row.proxy_wallet || '').toLowerCase();
const nameOf = (row, ranked) => row.name || row.pseudonym || ranked?.name || ranked?.pseudonym || null;

/**
 * Count the trades of the last 24 hours. Selling No counts with buying Yes, and
 * selling Yes with buying No.
 *
 * @param {object[]} trades — from fetchMarketTrades
 * @param {object[] | null} holders — from fetchMarketHolders; null: not asked for
 * @param {Map} leaderboardIndex — from buildLeaderboardIndex
 * @param {object} [market] — its clobTokenIds say which token is Yes
 */
export function analyzeTradeFlow(trades, holders, leaderboardIndex, market) {
  const lbIndex = leaderboardIndex || new Map();
  const holderConcentration = analyzeHolderConcentration(holders, market, lbIndex);
  if (!trades || trades.length === 0) {
    return { dataAvailable: false, tradeCount24h: 0, totalUniqueWallets: 0, holderConcentration };
  }

  const now = Date.now() / 1000;
  const oneDayAgo = now - TRADE_WINDOW_SEC;
  const oldest = trades.reduce((min, t) => Math.min(min, t.timestamp ?? now), now);
  const recent = trades.filter((t) => (t.timestamp ?? 0) >= oneDayAgo).map((t) => {
    const wallet = walletOf(t);
    const ranked = lbIndex.get(wallet);
    const outcome = sideOf(t, market);
    const action = String(t.side ?? '').toUpperCase();
    const known = outcome && (action === 'BUY' || action === 'SELL');
    return {
      wallet, outcome, action, ts: t.timestamp,
      price: Number(t.price),
      usd: Number(t.usdcSize) || Number(t.size) * Number(t.price) || 0,
      name: nameOf(t, ranked), rank: ranked?.rank ?? null,
      towards: !known ? null : (outcome === 'YES') === (action === 'BUY') ? 'YES' : 'NO',
    };
  });

  // (a trade that doesn't name its wallet can't be counted as anyone's)
  const wallets = (list) => new Set(list.map((t) => t.wallet).filter(Boolean)).size;
  const dollars = (list) => list.reduce((sum, t) => sum + t.usd, 0);
  const yes = recent.filter((t) => t.towards === 'YES');
  const no = recent.filter((t) => t.towards === 'NO');
  const large = recent.filter((t) => t.usd >= LARGE_TRADE);

  const ranked = new Map(); // wallet → its trades
  recent.filter((t) => t.rank != null).forEach((t) => ranked.set(t.wallet, [...(ranked.get(t.wallet) ?? []), t]));

  return {
    dataAvailable: true,
    // Hours the figures cover: under 24 on the busiest markets, whose trades are not all downloaded
    coveredHours: trades.complete || oldest <= oneDayAgo ? 24 : (now - oldest) / 3600,
    tradeCount24h: recent.length,
    totalUniqueWallets: wallets(recent),
    walletCountYes: wallets(yes),
    walletCountNo: wallets(no),
    totalVolume24h: dollars(recent),
    yesBuyVolume: dollars(yes),
    noBuyVolume: dollars(no),
    volumeLast6h: dollars(recent.filter((t) => t.ts >= now - 6 * 3600)),
    largeTradeCount24h: large.length,
    veryLargeTradeCount24h: large.filter((t) => t.usd >= VERY_LARGE_TRADE).length,
    largeWalletCountYes: wallets(large.filter((t) => t.towards === 'YES')),
    largeWalletCountNo: wallets(large.filter((t) => t.towards === 'NO')),
    leaderboardTraders: [...ranked].map(([wallet, list]) => ({
      wallet, name: list[0].name, rank: list[0].rank, trades: list.length,
      yesVolume: dollars(list.filter((t) => t.towards === 'YES')), noVolume: dollars(list.filter((t) => t.towards === 'NO')),
    })).sort((a, b) => a.rank - b.rank),
    largestTrades: large.sort((a, b) => b.usd - a.usd).slice(0, 15),
    holderConcentration,
  };
}

// ─── Largest holders ────────────────────────────────────────────────

/**
 * The largest holders of each side, most shares first, and how much of what
 * they hold together belongs to the first five.
 *
 * @param {object[] | null} groups — one per outcome token: { token, holders }
 */
export function analyzeHolderConcentration(groups, market, leaderboardIndex) {
  if (!groups) return null;
  const lbIndex = leaderboardIndex || new Map();
  const bySide = { YES: [], NO: [] };
  for (const group of groups) {
    for (const holder of group.holders ?? []) {
      const side = sideOf(holder, market) ?? sideOf(group, market);
      const wallet = walletOf(holder);
      const ranked = lbIndex.get(wallet);
      const amount = Number(holder.amount);
      if (side && amount > 0) bySide[side].push({ wallet, amount, name: nameOf(holder, ranked), rank: ranked?.rank ?? null });
    }
  }
  const total = (list) => list.reduce((sum, h) => sum + h.amount, 0);
  const summary = (list) => {
    if (list.length === 0) return null;
    list.sort((a, b) => b.amount - a.amount);
    return { listed: list.length, top5Share: total(list.slice(0, 5)) / total(list), holders: list.slice(0, 5) };
  };
  return { yes: summary(bySide.YES), no: summary(bySide.NO) };
}

// ─── Cache Helpers ──────────────────────────────────────────────────

const flowCache = new Map();
const MAX_FLOW_CACHE = 500; // LRU cap — bounds memory for long sessions

/**
 * Read-only cache lookup — no LRU promotion.
 * Use in render paths (VirtualRow) to avoid mutating the Map on every frame.
 */
export function peekCachedTradeFlow(marketId) {
  const entry = flowCache.get(marketId);
  if (!entry) return null;
  if (Date.now() - entry.ts > TRADE_FLOW_TTL) {
    flowCache.delete(marketId);
    return null;
  }
  return entry.data;
}

/**
 * Cache lookup with LRU promotion (delete + re-set moves to end of iteration order).
 * Use in fetch-loop cache-miss checks where promotion accuracy matters.
 */
export function getCachedTradeFlow(marketId) {
  const entry = flowCache.get(marketId);
  if (!entry) return null;
  if (Date.now() - entry.ts > TRADE_FLOW_TTL) {
    flowCache.delete(marketId);
    return null;
  }
  // Promote to end of Map insertion order (makes eviction true LRU, not FIFO)
  flowCache.delete(marketId);
  flowCache.set(marketId, entry);
  return entry.data;
}

export function setCachedTradeFlow(marketId, data) {
  flowCache.set(marketId, { data, ts: Date.now() });

  // LRU eviction: when cache exceeds cap, evict the least-recently-used entry.
  // Map iteration order is insertion order; getCachedTradeFlow promotes on access,
  // so the first key is the least-recently-used.
  if (flowCache.size > MAX_FLOW_CACHE) {
    const oldestKey = flowCache.keys().next().value;
    flowCache.delete(oldestKey);
  }
}

// ─── Utility ────────────────────────────────────────────────────────

// Re-export from centralized formatters for backward compatibility
export { formatVolume as formatUsdcSize, formatTimeAgo } from './formatters';

export function truncateWallet(addr) {
  if (!addr || addr.length < 12) return addr || 'Unknown';
  return addr.slice(0, 6) + '...' + addr.slice(-4);
}
