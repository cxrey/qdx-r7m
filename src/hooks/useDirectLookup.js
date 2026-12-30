import { useState, useCallback, useRef, useEffect } from 'react';
import { detectMarketLink } from '../utils/detectMarketLink';
import {
  fetchMarketById,
  fetchMarketBySlug,
  fetchMarketByConditionId,
  fetchMarketByTokenId,
} from '../api';
import { processMarkets } from '../processMarkets';

// Shared empty result: clearing state with a fresh [] each time would change
// fetchedMarkets' identity and force an extra filterAndSort in App.
const NONE = [];

const lower = (text) => String(text ?? '').toLowerCase();

/** The loaded markets a link or ID names. An event's link names all its markets. */
function findLoaded(markets, { type, extracted, marketSlug }) {
  if (type === 'MARKET_ID') return markets.filter((m) => String(m.id) === extracted);
  if (type === 'CONDITION_ID') return markets.filter((m) => lower(m.conditionId) === extracted);
  // Decimal IDs are trading IDs, never condition IDs
  if (type === 'TOKEN_ID') return markets.filter((m) => m.clobTokenIds?.some((t) => String(t) === extracted));
  // `slug` is the event's. Only the whole slug counts: "btc-above-100k" is not
  // "btc-above-100k-by-june-30".
  if (marketSlug) return markets.filter((m) => lower(m.marketSlug) === marketSlug);
  const byMarket = markets.filter((m) => lower(m.marketSlug) === extracted);
  return type === 'MARKET_URL' && byMarket.length > 0 ? byMarket : [...new Set([...markets.filter((m) => lower(m.slug) === extracted), ...byMarket])];
}

/** The markets Polymarket has for a link or ID → { markets, event, exact? } or null. */
async function askPolymarket({ type, extracted, marketSlug }, signal) {
  if (type === 'MARKET_ID') return fetchMarketById(extracted, signal);
  if (type === 'CONDITION_ID') return fetchMarketByConditionId(extracted, signal);
  if (type === 'TOKEN_ID') return fetchMarketByTokenId(extracted, signal);
  const result = await fetchMarketBySlug(extracted, signal);
  if (!result?.event) return result;
  // A nested market lacks what it shares with its event, such as the category
  const { markets: _nested, ...event } = result.event;
  const markets = result.markets.map((m) => ({ ...m, events: m.events ?? [event] }));
  const named = markets.filter((m) => marketSlug && lower(m.slug) === marketSlug);
  const open = markets.filter((m) => !m.closed && m.active !== false);
  return { ...result, markets: named.length > 0 ? named : open.length > 0 ? open : markets };
}

/**
 * Hook that manages direct market lookup by URL/slug/ID.
 *
 * @param {Array} rawMarkets - The loaded markets array
 * @returns {Object} lookup state and actions
 */
export function useDirectLookup(rawMarkets) {
  // Detection result from the last input
  const [detection, setDetection] = useState(null);
  // Fetched markets from API (not found in loaded data)
  const [fetchedMarkets, setFetchedMarkets] = useState(NONE);
  // The IDs of the markets found in loaded data
  const [foundIds, setFoundIds] = useState(NONE);
  // Loading state
  const [lookupLoading, setLookupLoading] = useState(false);
  // Error message
  const [lookupError, setLookupError] = useState(null);

  const abortRef = useRef(null);
  const debounceRef = useRef(null);

  // Read markets through a ref: listing rawMarkets as a dependency gave
  // runLookup a new identity on every price tick, which re-ran App's lookup
  // effect ~once per second and kept aborting in-flight fetches.
  const marketsRef = useRef(rawMarkets);
  marketsRef.current = rawMarkets;

  // The last immediate (paste) lookup: { value, marketsLoaded }. When the
  // debounced search catches up to the pasted text ~300ms later, App calls
  // runLookup again with the same value — without this, that echo aborted
  // the in-flight paste fetch and restarted it after a further 500ms.
  // Markets finishing loading is NOT an echo: a link pasted mid-load must be
  // re-checked against the loaded set, so loaded-state is part of the key.
  const lastImmediateRef = useRef(null);

  const stopPending = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    clearTimeout(debounceRef.current);
    debounceRef.current = null;
  }, []);

  /** Set the whole state at once. */
  const show = useCallback((det, { fetched = NONE, ids = NONE, loading = false, error = null } = {}) => {
    setDetection(det);
    setFetchedMarkets(fetched);
    setFoundIds(ids);
    setLookupLoading(loading);
    setLookupError(error);
  }, []);

  /**
   * Run the full detection + lookup pipeline.
   * Called immediately on paste, or after debounce on typing.
   */
  const runLookup = useCallback(
    (inputValue, immediate = false) => {
      const marketsLoaded = marketsRef.current.length > 0;
      if (immediate) {
        lastImmediateRef.current = { value: inputValue, marketsLoaded };
      } else {
        const last = lastImmediateRef.current;
        if (last && last.value === inputValue && last.marketsLoaded === marketsLoaded) return;
        lastImmediateRef.current = null;
      }
      stopPending();

      const det = detectMarketLink(inputValue);
      // Not a link — clear lookup state, let normal search handle it
      if (det.type === 'TEXT') {
        show(null);
        return;
      }

      if (det.type === 'OTHER_URL') {
        show(det, { error: 'This link is not to an event or a market. Open the one you want on Polymarket and copy its link.' });
        return;
      }

      // Step 1: search loaded data
      const found = findLoaded(marketsRef.current, det);
      if (found.length > 0) {
        show(det, { ids: found.map((m) => m.id) });
        return;
      }
      show(det);

      // Step 2: fetch from API (with debounce for rapid input, immediate for paste)
      const doFetch = async () => {
        const controller = new AbortController();
        abortRef.current = controller;
        setLookupLoading(true);
        const answer = await askPolymarket(det, controller.signal).then((result) => {
          const markets = processMarkets(result?.markets ?? []).map((m) => ({ ...m, _fromLookup: true }));
          if (markets.length === 0) {
            return { error: det.type === 'MARKET_ID' ? 'No market has this number as its ID. It is searched for as a word.'
              : 'No market found for this link. It may have been removed or the URL may be incorrect.' };
          }
          return { fetched: markets, error: result.exact === false ? 'No market has exactly this link. This is the one with the closest link.' : null };
        }, (err) => ({
          error: err?.status ? 'Gamma API rate limited — try again later' : 'Failed to look up market. Please try again.',
        }));
        if (!controller.signal.aborted) show(det, answer);
      };

      if (immediate) doFetch();
      else debounceRef.current = setTimeout(doFetch, 500);
    },
    [show, stopPending]
  );

  /**
   * Clear all lookup state (called when search bar is cleared).
   */
  const clearLookup = useCallback(() => {
    stopPending();
    lastImmediateRef.current = null;
    show(null);
  }, [show, stopPending]);

  // Cleanup on unmount — cancel pending debounce/fetch
  useEffect(() => clearLookup, [clearLookup]);

  return {
    // State
    detection,         // { type, extracted, outcomeId, marketSlug? } or null
    fetchedMarkets,    // Array of processed markets from API
    foundIds,          // IDs of the markets found in loaded data
    foundInLoadedId: foundIds[0] ?? null, // the one to open
    lookupLoading,     // Boolean
    lookupError,       // String or null
    isLookupActive: detection !== null,

    // Actions
    runLookup,
    clearLookup,
  };
}
