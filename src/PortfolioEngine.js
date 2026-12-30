/**
 * PortfolioEngine.js — what you hold: fetching a wallet's positions, matching
 * them and the ones entered by hand to their markets, pricing them, and
 * storing them in this browser.
 */

import { dataApiGet, toV1Row } from './dataApi';
import { processMarket } from './processMarket';
import { lowestAsk } from './utils/quotePrice';
import { keepSetting, readSetting } from './keptSettings';
import { hasStored } from './storageFailure';

// ── localStorage keys (grouped at top for visibility) ──
export const MANUAL_KEY = 'polymarket-portfolio-manual';
/** Copies of stored positions that could not be read, made before saving over them. */
export const MANUAL_BACKUP_PREFIX = 'polymarket-portfolio-manual-unreadable:';
export const WALLET_KEY = 'polymarket-portfolio-wallet';
const PORTFOLIO_CACHE_KEY = 'polymarket-portfolio-cache';

// ── Position Fetching ──

// v2 returns 100 positions per page; follow the cursor so large portfolios
// aren't truncated (20 pages = 2,000 positions, a safety cap).
const MAX_POSITION_PAGES = 20;

export async function fetchPositions(walletAddress) {
  let positions = null;
  let incomplete = null; // set when the rows below are only part of the portfolio

  // Data API v2: the default status filter is OPEN, which includes winners
  // whose market has settled but that aren't redeemed yet (redeemable: true).
  // Entry price comes from each position's avgPrice, so no trade history fetch.
  try {
    const res = await dataApiGet('/v2/positions', { user: walletAddress }, { maxPages: MAX_POSITION_PAGES });
    // ok with no rows = a wallet with no open positions: an empty portfolio,
    // not a failure (it used to report "Could not fetch positions")
    // (a position that moved to a later page between two requests comes twice)
    if (res.ok) positions = [...new Map(res.rows.map((r) => toV1Row(r, 'position')).map((p) => [p.asset ?? p, p])).values()];
    if (!res.ok) console.warn(`[PortfolioEngine] /v2/positions ${res.status}${res.error ? `: ${res.error}` : ''}`);
    else if (res.incomplete) console.warn(`[PortfolioEngine] positions incomplete — a later page failed (${res.incomplete.status ?? 'network'}${res.incomplete.error ? `: ${res.incomplete.error}` : ''})`);
    else if (res.hasMore) console.warn(`[PortfolioEngine] positions truncated at ${MAX_POSITION_PAGES} pages`);
    if (res.ok && (res.incomplete || res.hasMore)) incomplete = 'Only part of your portfolio could be loaded from Polymarket.';
    console.debug('[PortfolioEngine] /v2/positions returned', positions?.length ?? 0, 'positions');
  } catch (e) {
    console.warn('[PortfolioEngine] /v2/positions failed:', e.message);
  }

  if (!positions) return { positions: [], error: 'Could not fetch positions from Polymarket.' };

  return { positions, error: null, incomplete };
}

/**
 * Normalize raw position data into our standard format.
 * Handles various field name conventions from the API.
 */
export function normalizePosition(raw) {
  return {
    marketId: raw.market_id || raw.marketId || raw.condition_id || raw.conditionId || null,
    conditionId: raw.condition_id || raw.conditionId || null,
    tokenId: raw.token_id || raw.tokenId || raw.asset || null,
    size: parseFloat(raw.size || raw.shares || raw.amount || raw.balance || 0),
    entryPrice: raw.avg_price != null ? parseFloat(raw.avg_price) :
      raw.avgPrice != null ? parseFloat(raw.avgPrice) :
      raw.entry_price != null ? parseFloat(raw.entry_price) : null,
    side: null, // determined after matching
    currentPrice: null,
    currentValue: 0,
    unrealizedPnl: 0,
    market: null, // attached after matching
    source: 'wallet', // 'wallet' or 'manual'
    // As Polymarket reported them. The price is what a share pays once the market has resolved.
    // Before that it is the middle of any two offers, however far apart, and is not used
    reportedPrice: reportedPrice(raw),
    resolved: hasResolved(raw),
    reportedSide: reportedSide(raw),
    title: raw.title || null,
  };
}

/** The side of a wallet row: its outcome's name, or for other names the first outcome is Yes. */
function reportedSide(raw) {
  const name = String(raw.outcome ?? '').toUpperCase();
  if (name === 'YES' || name === 'NO') return name;
  return raw.outcomeIndex === 0 ? 'YES' : raw.outcomeIndex === 1 ? 'NO' : null;
}

/** Whether the market has resolved: its winning shares can be collected. */
const hasResolved = (raw) => raw.redeemable === true || raw.status === 'REDEEMABLE';

/** The price in a wallet row, 0 and 1 included, or null. */
function reportedPrice(raw) {
  const price = parseFloat(raw.curPrice ?? raw.current_price);
  return price >= 0 && price <= 1 ? price : null;
}

/** The price of `side` in a market, or null when the side is not known. */
function sidePrice(side, market) {
  return side === 'YES' ? market?.yesPrice : side === 'NO' ? market?.noPrice : null;
}

/**
 * Price, value and P&L of a position. Without a reliable price they are unknown, not $0.
 * @param {object|null} market — what is known now of its market, as processed; null: nothing.
 *   `quoted` says which: with offers but without a price, the range of the price can be shown
 */
function valuedAt(pos, market) {
  const price = sidePrice(pos.side, market) ?? (pos.resolved ? pos.reportedPrice : null);
  const quoted = Boolean(market);
  if (!Number.isFinite(price)) {
    return { currentPrice: null, currentValue: null, unrealizedPnl: null, priceUnavailable: true, quoted };
  }
  const size = pos.size || 0;
  return {
    currentPrice: price,
    currentValue: size * price,
    unrealizedPnl: pos.entryPrice != null ? (price - pos.entryPrice) * size : 0,
    priceUnavailable: false,
    quoted,
  };
}

/** The most that a share without a reliable price counts as in a limit: its lowest offer to sell, or $1 when there is none. */
export function shareLimit(pos) {
  return (pos.quoted && pos.side && pos.market ? lowestAsk(pos.market, pos.side) : null) ?? 1;
}

/**
 * Match positions to already-loaded scanner markets. A position in any other
 * market (resolved, or under the volume floor) is kept, with what the wallet
 * reply says about it.
 */
export function matchPositionsToMarkets(positions, loadedMarkets) {
  const byCondition = new Map();
  const byId = new Map();
  const byToken = new Map();

  for (const m of loadedMarkets) {
    if (m.conditionId) byCondition.set(m.conditionId, m);
    byId.set(String(m.id), m);
    if (m.clobTokenIds) {
      for (const tid of m.clobTokenIds) {
        byToken.set(String(tid), m);
      }
    }
  }

  return positions.map((pos) => {
    let market = null;

    // Match by conditionId
    if (pos.conditionId && byCondition.has(pos.conditionId)) {
      market = byCondition.get(pos.conditionId);
    }
    // Match by market ID
    if (!market && pos.marketId && byId.has(String(pos.marketId))) {
      market = byId.get(String(pos.marketId));
    }
    // Match by token ID
    if (!market && pos.tokenId && byToken.has(String(pos.tokenId))) {
      market = byToken.get(String(pos.tokenId));
    }

    if (market) {
      // The token says which side it is; failing that, the wallet reply does. If
      // neither does, the side stays unknown and only what it paid out counts.
      const isYes = market.clobTokenIds?.[0] && String(market.clobTokenIds[0]) === String(pos.tokenId);
      const isNo = market.clobTokenIds?.[1] && String(market.clobTokenIds[1]) === String(pos.tokenId);
      pos.side = isYes ? 'YES' : isNo ? 'NO' : pos.side ?? pos.reportedSide ?? null;
      Object.assign(pos, valuedAt(pos, market));
      pos.market = market;
    } else {
      pos.side = pos.reportedSide ?? pos.side;
      Object.assign(pos, valuedAt(pos, null));
      pos.market = { id: pos.marketId ?? pos.tokenId, conditionId: pos.conditionId, question: pos.title || 'Unknown market' };
    }

    return pos;
  });
}

// ── Positions in markets the catalog doesn't hold ──
// A manual position saves a copy of its market when added. If that market
// later leaves the loaded catalog (it resolved, or its event is under the
// volume floor), the copy's price is frozen at the day it was added. The
// wallet's own list has the middle of any two offers as the price. These
// helpers let the portfolio look such markets up directly and price from that.

/**
 * What a raw Gamma market says about its prices, as a processed market has it:
 * the best offers and the last trade, and the prices if they are reliable, or
 * what a share paid once the market has resolved.
 */
export function pricesFromGammaMarket(raw) {
  if (!raw) return null;
  const { yesPrice, noPrice, bestBid, bestAsk, spread, lastTradePrice, outcomes, result } = processMarket(raw);
  return { yesPrice, noPrice, bestBid, bestAsk, spread, lastTradePrice, outcomes, result, closed: raw.closed === true };
}

/** Whether nothing can change in what was looked up. */
export const isSettled = (prices) => prices?.closed === true && prices.result != null;

function findLoadedMarket(mp, marketLookup) {
  return marketLookup.byId.get(String(mp.marketId))
    || (mp.conditionId && marketLookup.byCondition.get(mp.conditionId))
    || null;
}

// ── Live prices ──
// Price ticks replace a changed market's object (Immer) and leave the rest
// as-is. Positions must price from the CURRENT object, and the portfolio
// should only recompute when a market someone holds actually changed.

const EMPTY_LOOKUP = Object.freeze({ byId: new Map(), byCondition: new Map() });

/**
 * Lookup ({ byId, byCondition }) of just the markets positions are in, found
 * in one pass over the loaded markets — no full-catalog maps. With no
 * positions it does no work at all (the hook runs for every user).
 */
export function findHeldMarkets(walletPositions, manualPositions, loadedMarkets) {
  if (walletPositions.length === 0 && manualPositions.length === 0) return EMPTY_LOOKUP;
  const wantedIds = new Set();
  const wantedConditions = new Set();
  for (const p of walletPositions) if (p.market) wantedIds.add(String(p.market.id));
  for (const mp of manualPositions) {
    if (mp.marketId != null) wantedIds.add(String(mp.marketId));
    if (mp.conditionId) wantedConditions.add(mp.conditionId);
  }
  const byId = new Map();
  const byCondition = new Map();
  for (const m of loadedMarkets) {
    const id = String(m.id);
    if (!wantedIds.has(id) && !(m.conditionId && wantedConditions.has(m.conditionId))) continue;
    byId.set(id, m);
    if (m.conditionId) byCondition.set(m.conditionId, m);
  }
  return { byId, byCondition };
}

/**
 * True when both lookups hold the same market objects. Price ticks replace
 * only the markets that changed, so an unchanged held set means no held
 * price moved and the portfolio can keep its previous lookup.
 */
export function sameHeldMarkets(a, b) {
  if (a === b) return true;
  if (a.byId.size !== b.byId.size) return false;
  for (const [id, m] of b.byId) if (a.byId.get(id) !== m) return false;
  return true;
}

/**
 * What table rows need to know about holdings: market, side and size — none
 * of which change with price, so row-facing callbacks built from this stay
 * stable across price ticks.
 */
export function holdingsKey(positions) {
  return JSON.stringify(positions.map((p) => [String(p.market?.id ?? p.marketId), p.side ?? null, p.size ?? null, p.source ?? null]));
}

/**
 * Re-price a wallet position from the current object of its market. Wallet
 * positions are matched to markets once per wallet refresh (5 min); this
 * keeps them on live prices in between, without a request. One whose market is
 * not loaded is priced from what was looked up (`lookedUp`: ID or condition ID
 * → pricesFromGammaMarket result).
 */
export function repriceWalletPosition(pos, heldLookup, lookedUp) {
  const market = pos.market && heldLookup.byId.get(String(pos.market.id));
  const fetched = !market && !pos.resolved ? lookedUp?.get(pos.conditionId?.toLowerCase()) : null;
  if (fetched) return { ...pos, market: { ...pos.market, ...fetched }, ...valuedAt(pos, fetched), pricedAt: fetched.pricedAt };
  if (!market || market === pos.market) return pos;
  return { ...pos, market, ...valuedAt(pos, market) };
}

/** Condition IDs of wallet positions whose market isn't in the loaded catalog, and still open as far as the wallet's list says. */
export function unloadedWalletConditions(walletPositions, heldLookup) {
  return [...new Set(walletPositions.filter((p) => p.conditionId && !p.resolved && !heldLookup.byId.has(String(p.market?.id))).map((p) => p.conditionId.toLowerCase()))];
}

/** Market IDs of manual positions whose market isn't in the loaded catalog. */
export function unloadedManualMarketIds(manualPositions, marketLookup) {
  const ids = new Set();
  for (const mp of manualPositions) {
    if (mp.marketId != null && !findLoadedMarket(mp, marketLookup)) ids.add(String(mp.marketId));
  }
  return [...ids];
}

/**
 * Attach current prices to a manual position. Price source, in order: the
 * loaded market, then prices looked up for a market the catalog doesn't hold
 * (`lookedUp`: marketId → pricesFromGammaMarket result). The saved copy's
 * price dates from the day the position was added, so a position with nothing
 * newer is marked as having no price.
 */
export function priceManualPosition(mp, marketLookup, lookedUp) {
  const loaded = findLoadedMarket(mp, marketLookup);
  const fetched = !loaded ? lookedUp?.get(String(mp.marketId)) : null;
  const saved = mp.market ?? { id: mp.marketId, question: 'Unknown market' };
  const market = loaded || (fetched ? { ...saved, ...fetched } : saved);

  return { ...mp, market, ...valuedAt(mp, loaded || fetched || null), source: 'manual', pricedAt: fetched?.pricedAt };
}

// ── Manual Position Storage ──

export function getStoredWallet() {
  return readSetting(WALLET_KEY) || null;
}

export function setStoredWallet(address) {
  keepSetting(WALLET_KEY, address || null);
}

/** Calls `listener` when another tab connects or disconnects a wallet. Returns a function that stops it. */
export function onStoredWalletChange(listener) {
  const onStorage = (e) => { if (e.key === null || e.key === WALLET_KEY) listener(); };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

/** Stored text → its positions, and whether all of it could be read. */
function parseManual(text) {
  if (text == null) return { positions: [], readable: true };
  try {
    const stored = JSON.parse(text);
    if (!Array.isArray(stored)) return { positions: [], readable: false };
    const positions = stored.filter((p) => p && typeof p === 'object');
    return { positions, readable: positions.length === stored.length };
  } catch {
    return { positions: [], readable: false };
  }
}

export function getManualPositions() {
  try {
    return parseManual(localStorage.getItem(MANUAL_KEY)).positions;
  } catch {
    return [];
  }
}

/** What of the positions cannot be read: 'all' or 'some' of what is stored, 'earlier' for a copy made before a change, or null. */
export function unreadablePositions() {
  try {
    const { positions, readable } = parseManual(localStorage.getItem(MANUAL_KEY));
    if (!readable) return positions.length > 0 ? 'some' : 'all';
    return hasStored(MANUAL_BACKUP_PREFIX) ? 'earlier' : null;
  } catch { return null; }
}

/** Throws when the browser refuses. If the copy fails so does the save: unreadable text is never lost. */
function writeManual(positions) {
  const stored = localStorage.getItem(MANUAL_KEY);
  if (!parseManual(stored).readable) localStorage.setItem(MANUAL_BACKUP_PREFIX + Date.now(), stored);
  localStorage.setItem(MANUAL_KEY, JSON.stringify(positions));
  return positions;
}

/** @returns {object[]} what is now stored. Throws when the browser refuses to store it. */
export function addManualPosition(position) {
  return writeManual([...getManualPositions(), { ...position, source: 'manual', addedAt: Date.now() }]);
}

/**
 * Removes one stored position, given as it was read from storage or by its
 * place in the list. Another tab may have changed the list since, so a place
 * is only safe right after reading it.
 * @returns {object[]} what is now stored. Throws when the browser refuses to store it.
 */
export function removeManualPosition(which) {
  const positions = getManualPositions();
  const wanted = JSON.stringify(which);
  const index = typeof which === 'number' ? which : positions.findIndex((p) => JSON.stringify(p) === wanted);
  return index in positions ? writeManual(positions.filter((_, i) => i !== index)) : positions;
}

/** Calls `listener` when another tab changes the stored positions. Returns a function that stops it. */
export function onManualPositionsChange(listener) {
  const onStorage = (e) => { if (e.key === null || e.key === MANUAL_KEY) listener(); };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

export function clearManualPositions() {
  localStorage.removeItem(MANUAL_KEY);
}

export function getCachedPositions(wallet) {
  try {
    const cached = JSON.parse(localStorage.getItem(PORTFOLIO_CACHE_KEY) || 'null');
    if (!cached || cached.wallet !== wallet) return null;
    // Expire after 5 minutes
    if (Date.now() - cached.ts > 5 * 60 * 1000) return null;
    return cached.data;
  } catch {
    return null;
  }
}

export function setCachedPositions(data, wallet) {
  try {
    // Strip the attached market objects — each carries the full processed
    // market with its description, which blows the localStorage quota. Markets are re-attached on load via
    // matchPositionsToMarkets anyway.
    const slim = Array.isArray(data)
      ? data.map(({ market: _market, ...rest }) => rest)
      : data;
    localStorage.setItem(PORTFOLIO_CACHE_KEY, JSON.stringify({ data: slim, ts: Date.now(), wallet }));
  } catch { /* quota exceeded — skip caching */ }
}
