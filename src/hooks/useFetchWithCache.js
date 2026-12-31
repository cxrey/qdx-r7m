import { useState, useCallback, useRef, useEffect } from 'react';
import { isClobRateLimited } from '../clobRateLimit';
import { handleClobError, rateLimitMessage } from '../clobErrorHandler';

/**
 * Module-level TTL cache shared across all hook instances.
 * Keys are caller-provided strings; values are { data, ts, ttl }.
 */
const cache = new Map();

function cacheEntry(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > entry.ttl) { cache.delete(key); return null; }
  return entry;
}

function cacheGet(key) {
  return cacheEntry(key)?.data ?? null;
}

/** `ts`: when it was asked for. */
function cacheSet(key, data, ttl, ts = Date.now()) {
  cache.set(key, { data, ts, ttl });
}

// Export for tests / external use
export { cacheGet, cacheSet };

/**
 * Loads something, keeps it for others who ask for the same, and says how far that is.
 *
 * @param {object} opts
 * @param {string}   opts.cacheKey   — cache lookup key (null to skip caching)
 * @param {number}   opts.cacheTtl   — TTL in ms (default 60000)
 * @param {function} opts.fetcher    — async () => data. Null, or a throw, is a failure.
 *   `data.askedAt`: when its download began (ms), if that was not when fetcher was called
 * @param {function} [opts.onSuccess] — (data, { cached }) => void, called after fetch succeeds;
 *   `cached` is true when the data came from the cache rather than a new download
 * @param {boolean}  [opts.clobProtected] — CLOB requests (default true): skipped while the CLOB
 *   rate-limit breaker is open, and a 429/403 opens it. Pass false for other APIs (e.g. the
 *   Data API's price history), whose rate limits shouldn't pause CLOB requests.
 * @returns {{ state, data, fetchedAt, triedAt, error, refetch }}
 *   state: without data 'loading' (nothing to show yet) or 'failed',
 *     with data 'shown', 'reloading' (while newer data loads) or 'reload failed'
 *   fetchedAt: when the download of `data` began (Date.now()), null without data: it is at least as current as that
 *   triedAt: when the last download for this key began, null before the first, and if the breaker kept it from being made
 *   error: why the last one failed, or null
 *   refetch({ force: true }) skips the cache (e.g. a Refresh button); plain refetch() serves a fresh cache entry
 */
export function useFetchWithCache({
  cacheKey, cacheTtl = 60000, fetcher, onSuccess, clobProtected = true,
}) {
  // Data and request belong to the key they were made for. After the key
  // changes (a Yes/No or timeframe switch) those of the previous key are never
  // returned as the new key's: the new key's cache entry is shown at once if
  // there is one, otherwise it is loading.
  const [entry, setEntry] = useState(() => ({ key: cacheKey, ...(cacheKey ? cacheEntry(cacheKey) : null) }));
  const [request, setRequest] = useState(null); // the last one: { key, at, running, error }. `at`: null if it was not made
  const current = entry.key === cacheKey ? entry : (cacheKey ? cacheEntry(cacheKey) : null);
  const last = request?.key === cacheKey ? request : null;
  const data = current?.data ?? null;
  const state = data == null ? (last?.error ? 'failed' : 'loading')
    : last?.running ? 'reloading' : last?.error && last.at != null ? 'reload failed' : 'shown';
  const mountedRef = useRef(true);
  // An answer counts only for the key that was asked for last: a slow one for an
  // earlier key (e.g. a 1Y history after the user switched to 7D) must not land
  // on top. And of the downloads for that key, only the latest counts.
  const askedRef = useRef(null); // the key
  const latestRef = useRef(new Map()); // key → its latest download: { at }

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const refetch = useCallback(async (opts) => {
    const key = cacheKey;
    const at = Date.now();
    const mine = { at };
    const isLatest = () => mountedRef.current && askedRef.current === key && latestRef.current.get(key) === mine;
    const failed = (error) => setRequest({ key, at, running: false, error });

    askedRef.current = key;

    // Check cache first, unless forced. (`opts` may be a click event when
    // refetch is used directly as a handler — only an explicit force counts.)
    const force = opts?.force === true;
    if (key && !force) {
      const { data: cached, ts } = cacheEntry(key) ?? {};
      if (cached) {
        setEntry({ key, data: cached, ts });
        setRequest(null);
        // One that runs since then goes on. An earlier one has nothing newer to say
        if (latestRef.current.get(key)?.at < ts) latestRef.current.set(key, mine);
        onSuccess?.(cached, { cached: true });
        return;
      }
    }

    // Rate limit guard
    if (clobProtected && isClobRateLimited()) {
      // One for this key that runs already goes on, and one that failed did fail
      setRequest((r) => (r?.key === key && (r.running || r.error) ? r : { key, at: null, running: false, error: 'CLOB API rate limited — try again later' }));
      return;
    }

    latestRef.current.set(key, mine);
    setRequest({ key, at, running: true, error: null });
    try {
      const result = await fetcher();
      // A result is valid for the key it was fetched for, even if it's no longer current
      const began = result?.askedAt ?? at;
      if (result && key) cacheSet(key, result, cacheTtl, began);
      if (!isLatest()) return;
      if (!result) { failed('Request failed'); return; }
      setEntry({ key, data: result, ts: began });
      setRequest({ key, at: began, running: false, error: null });
      onSuccess?.(result, { cached: false });
    } catch (err) {
      // An outdated request's rate limit is still real: record it either way
      const clobLimited = clobProtected && handleClobError(err);
      if (!isLatest()) return;
      if (clobLimited) failed(rateLimitMessage(err.status));
      else if (err?.status === 429 || err?.status === 403) failed('Rate limited — try again shortly');
      else failed(err?.message || 'Request failed');
    }
  }, [cacheKey, cacheTtl, fetcher, onSuccess, clobProtected]);

  return { state, data, fetchedAt: data == null ? null : current.ts, triedAt: last?.at ?? null, error: last?.error ?? null, refetch };
}
