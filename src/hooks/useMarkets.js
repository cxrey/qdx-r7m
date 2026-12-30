import { useState, useCallback, useEffect, useRef } from 'react';
import { fetchCatalog } from '../api';
import { mergeCrawl } from '../RefreshManager';
import { processAllInWorker, terminateAnalysisWorker } from '../workerManager';

const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 2000;

const FRESH = { failures: 0, partial: false, refused: false };

/**
 * The market list: loaded when the app starts and again on `refresh`.
 * `failures`: how many loads in a row have failed, those in the background too;
 * `partial`: only a part of the list came last time; `refused`: the website said
 * "too many requests" then.
 */
export function useMarkets() {
  const [rawMarkets, setRawMarkets] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [progress, setProgress] = useState(0);
  const [lastFetch, setLastFetch] = useState(null);
  const [state, setState] = useState(FRESH);
  const controllerRef = useRef(null);
  const marketsRef = useRef(rawMarkets);
  marketsRef.current = rawMarkets;
  const missesRef = useRef(new Map()); // see keepUnconfirmedMarkets

  const loadMarkets = useCallback(async () => {
    if (controllerRef.current) controllerRef.current.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const { signal } = controller;

    setLoading(true);
    setError(null);
    setProgress(0);

    try {
      // Retries cover total failures (network down, DNS), not a rate limit:
      // asking again at once would only make that last longer
      let crawl = null;
      for (let attempt = 0; attempt <= MAX_RETRIES && !signal.aborted; attempt++) {
        if (attempt > 0) {
          setProgress(0);
          await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        }
        try {
          crawl = await fetchCatalog((count) => { if (!signal.aborted) setProgress(count); }, signal);
          if (crawl.markets.length > 0 || crawl.rateLimited) break;
        } catch (e) {
          if (e.name === 'AbortError') break;
          console.warn(`[useMarkets] Fetch attempt ${attempt + 1} failed:`, e.message);
        }
      }
      if (signal.aborted) return;
      const refused = crawl?.rateLimited === true;
      if (!crawl?.markets.length) {
        setState((prev) => ({ ...prev, failures: prev.failures + 1, refused }));
        setError(refused
          ? 'Failed to fetch markets: Polymarket is limiting requests. Wait a minute, then click Refresh.'
          : 'Failed to fetch markets after multiple attempts. Click Refresh to try again.');
        return;
      }

      const unique = [...new Map(crawl.markets.map((m) => [m.id, m])).values()];
      const processed = await processAllInWorker(unique);
      if (signal.aborted) return;
      const merged = await mergeCrawl(processed, marketsRef.current, crawl.complete, missesRef.current, signal);
      if (signal.aborted) return;
      setRawMarkets(merged);
      setLastFetch(new Date());
      setState({ ...FRESH, partial: !crawl.complete, refused });
    } catch (err) {
      if (!signal.aborted) {
        setError(err.message);
        setState((prev) => ({ ...prev, failures: prev.failures + 1, refused: false }));
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMarkets();
    return () => {
      if (controllerRef.current) controllerRef.current.abort();
      terminateAnalysisWorker();
    };
  }, [loadMarkets]);

  // A background refresh replaced the list
  const noteRefreshed = useCallback((complete = true) => {
    setLastFetch(new Date());
    setState({ ...FRESH, partial: !complete });
    setError(null);
  }, []);
  const noteRefreshFailed = useCallback(() => setState((prev) => ({ ...prev, failures: prev.failures + 1 })), []);

  return { rawMarkets, setRawMarkets, loading, error, progress, lastFetch, ...state, refresh: loadMarkets, noteRefreshed, noteRefreshFailed };
}
