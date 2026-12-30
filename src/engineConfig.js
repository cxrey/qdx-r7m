/** Constants used in more than one file. */

// ─── Time ──────────────────────────────────────────────────────────
export const MS_PER_DAY = 24 * 60 * 60 * 1000;

// ─── Catalog scope ─────────────────────────────────────────────────
// Only EVENTS with at least this total lifetime volume ($) are loaded at the
// start (the text search downloads the rest, see openMarkets.js); every
// listed market inside a qualifying event is loaded, whatever its own volume
// (most sub-markets trade far less than their event; resolved and placeholder
// markets are skipped — see isListedMarket in api.js). The same value is the
// default lower bound of the Volume filter, so by default the table shows
// markets that individually clear it; the slider can go lower to reveal the
// rest of what's loaded. Shared by the catalog crawl, new-market discovery
// and the filter defaults. Lowering it grows the catalog fast (at $15K:
// ~79K markets in qualifying events, ~45K of them listed — Oct 2026), and
// with it first-load time and memory.
export const CATALOG_MIN_VOLUME = 15_000;

// ─── Cache lifetimes ───────────────────────────────────────────────
export const CACHE_TTL_24H = MS_PER_DAY;
export const CACHE_TTL_5M = 5 * 60 * 1000;

// ─── Position sizer: the settings before you change them ───────────
export const KELLY_DEFAULT_BANKROLL = 1000;
export const KELLY_DEFAULT_MAX_POSITION_PCT = 20;
export const KELLY_DEFAULT_FRACTION = 0.25;
