import { useState, useEffect, useRef, useCallback } from 'react';
import { RefreshManager } from '../RefreshManager';
import { mergePendingPrice } from '../utils/pendingPrices';
import { closeMarket } from '../utils/priceSnapshot';

const LS_KEY = 'polymarket-scanner-auto-refresh';

/**
 * useAutoRefresh — React hook that wires RefreshManager into the app.
 *
 * @param {object} opts
 * @param {object[]} opts.rawMarkets       — current market array
 * @param {function} opts.setRawMarkets    — state setter for markets
 * @param {function} opts.refresh          — manual refresh function (for Tier 3 timer reset)
 * @param {function} [opts.onRefreshed]    — () => void, after a background refresh replaced the list
 * @param {function} [opts.onResolved]     — (marketId, result) => void, also for a market that is not in rawMarkets
 */
export function useAutoRefresh({ rawMarkets, setRawMarkets, refresh, onRefreshed, onResolved }) {
  const [enabled, setEnabled] = useState(() => {
    try {
      const saved = localStorage.getItem(LS_KEY);
      return saved !== null ? saved === 'true' : true; // default ON if no saved preference
    } catch { return true; }
  });
  const [wsStatus, setWsStatus] = useState('disconnected'); // 'connecting'|'connected'|'disconnected'|'polling'|'error'
  const [statusMessage, setStatusMessage] = useState(null);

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

      onFullRefresh: (processed) => {
        setRawMarkets(processed);
        marketsRef.current = processed;
        onRefreshed?.();
      },

      onResolution: (marketId, result) => {
        // Mark closed so the row stops looking tradeable; settled prices
        // (1/0) arrive via onPriceUpdate. The next Tier-3 crawl removes it.
        onResolvedRef.current?.(marketId, result);
        setRawMarkets((prev) => closeMarket(prev, marketId, result));
      },

      onStatusChange: ({ ws, message }) => {
        setWsStatus(ws);
        setStatusMessage(message);
      },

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
    setEnabled((prev) => {
      const next = !prev;
      try { localStorage.setItem(LS_KEY, String(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  // Reset Tier 3 timer when manual refresh is triggered
  const handleManualRefresh = useCallback(async () => {
    if (managerRef.current && enabled) {
      managerRef.current.resetTier3Timer();
    }
    await refresh();
    managerRef.current?.restoreLivePrices();
  }, [refresh, enabled]);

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
    statusMessage,
    handleManualRefresh,
    handleHistoryPrice,
    watchMarkets,
    restoreLivePrices,
    noteClosed,
    pricesDirtyRef,
    pendingPriceUpdatesRef,
  };
}
