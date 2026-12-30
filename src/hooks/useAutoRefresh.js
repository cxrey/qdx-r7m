import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { RefreshManager } from '../RefreshManager';
import { gammaPauseEnds } from '../gammaPause';
import { AUTO_KEY, keepSetting, readSetting } from '../keptSettings';
import { mergePendingPrice } from '../utils/pendingPrices';
import { closeMarket } from '../utils/priceSnapshot';

/**
 * useAutoRefresh — React hook that wires RefreshManager into the app.
 *
 * @param {object} opts
 * @param {object[]} opts.rawMarkets       — current market array
 * @param {function} opts.setRawMarkets    — state setter for markets
 * @param {function} opts.refresh          — manual refresh function (for Tier 3 timer reset)
 * @param {function} [opts.onRefreshed]    — (complete) => void, after a background refresh replaced the list
 * @param {function} [opts.onRefreshFailed] — () => void, after one that brought nothing
 * @param {boolean}  [opts.refused]        — whether the website refused the last load of the list, because of too many requests
 * @param {function} [opts.onResolved]     — (marketId, result) => void, also for a market that is not in rawMarkets
 */
export function useAutoRefresh({ rawMarkets, setRawMarkets, refresh, onRefreshed, onRefreshFailed, refused = false, onResolved }) {
  const [enabled, setEnabled] = useState(() => (readSetting(AUTO_KEY) ?? 'true') === 'true');
  const [wsStatus, setWsStatus] = useState('disconnected'); // 'connecting'|'connected'|'disconnected'|'polling'|'error'

  const managerRef = useRef(null);
  const marketsRef = useRef(rawMarkets);
  marketsRef.current = rawMarkets;
  const onResolvedRef = useRef(onResolved);
  onResolvedRef.current = onResolved;

  // Dirty flag: set true when a price update arrives.
  // Read by App.jsx's throttle to skip filterAndSort when idle.
  const pricesDirtyRef = useRef(false);

  // Accumulated price updates — written by onPriceUpdate, drained by App.jsx throttle.
  // Avoids Immer produce() on every 150ms batcher flush (was the primary memory leak).
  const pendingPriceUpdatesRef = useRef(new Map());

  // Initialize manager
  useEffect(() => {
    const manager = new RefreshManager({
      onPriceUpdate: (updates) => {
        // Accumulate into ref — no Immer, no setRawMarkets, no re-render.
        // App.jsx's throttle drains pendingPriceUpdatesRef once per tick and
        // derives price flashes there, so a 150ms batcher flush never renders.
        for (const [marketId, update] of updates) {
          mergePendingPrice(pendingPriceUpdatesRef.current, marketId, update);
        }

        pricesDirtyRef.current = true;
      },

      onPriceStale: (stale) => {
        for (const [marketId, priceStale] of stale) {
          mergePendingPrice(pendingPriceUpdatesRef.current, marketId, { priceStale });
        }
        pricesDirtyRef.current = true;
      },

      onNewMarkets: (newMarkets) => {
        const prev = marketsRef.current;
        const existingIds = new Set(prev.map((m) => m.id));
        const toAdd = newMarkets.filter((m) => !existingIds.has(m.id));
        if (toAdd.length === 0) return;

        setRawMarkets((prevState) => [...prevState, ...toAdd]);

        // Immediately update ref so getCurrentMarkets() sees new markets
        // before React re-renders. Prevents duplicate Tier 2 discovery.
        marketsRef.current = [...marketsRef.current, ...toAdd];
      },

      onFullRefresh: (processed, complete) => {
        setRawMarkets(processed);
        marketsRef.current = processed;
        onRefreshed?.(complete);
      },

      onRefreshFailed: () => onRefreshFailed?.(),

      onResolution: (marketId, result) => {
        // Mark closed so the row stops looking tradeable; settled prices
        // (1/0) arrive via onPriceUpdate. The next Tier-3 crawl removes it.
        onResolvedRef.current?.(marketId, result);
        setRawMarkets((prev) => closeMarket(prev, marketId, result));
      },

      onStatusChange: ({ ws }) => setWsStatus(ws),

      getCurrentMarkets: () => marketsRef.current,
    });

    managerRef.current = manager;

    return () => {
      manager.destroy();
      managerRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Start/stop based on enabled state
  useEffect(() => {
    const manager = managerRef.current;
    if (!manager) return;

    if (enabled) {
      manager.start();
      // Rebuild asset index with current markets
      manager.rebuildAssetIndex(marketsRef.current);
    } else {
      manager.stop();
    }
  }, [enabled]);

  useEffect(() => { if (refused && enabled) managerRef.current?.refreshAfterPause(); }, [refused, enabled]);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const refusedRef = useRef(refused); // known before the effect has run
  refusedRef.current = refused;

  // Rebuild the asset index when other markets are loaded, and mark again those
  // that have closed. A price tick makes a new array of the same markets, so it
  // is the ids that count.
  const indexedRef = useRef([]);
  useEffect(() => {
    const manager = managerRef.current;
    if (!manager) return;
    const indexed = indexedRef.current;
    indexedRef.current = rawMarkets;
    if (rawMarkets.length === indexed.length && rawMarkets.every((m, i) => m.id === indexed[i].id)) return;
    if (enabled) manager.rebuildAssetIndex(rawMarkets);
    manager.restoreLivePrices();
  }, [rawMarkets, enabled]);

  // Toggle auto-refresh
  const toggleEnabled = useCallback(() => {
    const next = !enabledRef.current;
    keepSetting(AUTO_KEY, String(next));
    setEnabled(next);
  }, []);

  // Reset Tier 3 timer when manual refresh is triggered
  const handleManualRefresh = useCallback(async () => {
    if (managerRef.current && enabled) {
      managerRef.current.resetTier3Timer();
    }
    await refresh();
    managerRef.current?.restoreLivePrices();
  }, [refresh, enabled]);

  // For what the app says about its prices: see RefreshManager
  const dataTimes = useMemo(() => ({
    live: () => managerRef.current?.live,
    nextRefreshAt: () => (enabledRef.current && refusedRef.current && Date.now() < gammaPauseEnds() ? gammaPauseEnds() : managerRef.current?.nextRefreshAt ?? null),
    priceTime: (marketId) => managerRef.current?.priceTime(marketId) ?? 0,
  }), []);

  // The markets on screen, for live prices (see RefreshManager.watchMarkets)
  const watchMarkets = useCallback((markets) => managerRef.current?.watchMarkets(markets), []);

  // Other downloaded copies of the markets on screen came in: their live prices are newer
  const restoreLivePrices = useCallback(() => managerRef.current?.restoreLivePrices(), []);

  // A market was found closed in another way than through the live connection
  const noteClosed = useCallback((marketId, result) => managerRef.current?.noteClosed(marketId, result), []);

  // Newest price of a downloaded chart history. It can be minutes old, so it
  // only counts for a market without a live price.
  const handleHistoryPrice = useCallback((marketId, yesPrice, noPrice) => {
    if (managerRef.current?.hasLivePrice(marketId)) return;
    mergePendingPrice(pendingPriceUpdatesRef.current, marketId, { yesPrice, noPrice });
    pricesDirtyRef.current = true;
  }, []);

  return {
    autoRefreshEnabled: enabled,
    toggleAutoRefresh: toggleEnabled,
    wsStatus,
    dataTimes,
    handleManualRefresh,
    handleHistoryPrice,
    watchMarkets,
    restoreLivePrices,
    noteClosed,
    pricesDirtyRef,
    pendingPriceUpdatesRef,
  };
}
