import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { isClobRateLimited } from '../clobRateLimit';
import { bookCacheKey, BOOK_CACHE_TTL } from '../detailPanelData';
import { downloadBook, useNoBook, MISSING_BOOK } from '../orderBooks';
import { BOOK_MAX_AGE, isOutside, orderBookProblem } from '../utils/orderBookStatus';
import { useFetchWithCache } from './useFetchWithCache';

const RELOAD_MS = 20_000;
const OUTSIDE_MS = 5_000; // between two reloads because the price has left the book
const SETTLE_MS = 2_000; // see `disagree`

/** Whether `ms` have passed since then. Also when the clock was put back: nobody knows then. */
const passed = (since, ms, now) => now < since || now - since > ms;

/**
 * The order book of a side of the open market: the only place that decides when
 * it is downloaded. While the market is open and the tab visible, that is every
 * 20 seconds, and at once when the user returns to the tab, when the connection
 * comes back, and when the live price leaves the book.
 *
 * A timer, because this checks an outside website, and a complete download
 * cannot drift. It would be unnecessary if the app kept the whole book up to
 * date from live messages.
 *
 * @param {'YES'|'NO'} side
 * @param {function} onBook — (book) => void, for each one that is shown
 * @returns {{ book, state, fetchedAt, problem, reload }}
 *   book: { bids, asks }, `none` when the website has none, or null
 *   state: see useFetchWithCache
 *   problem: why no bet can be sized from it (text), or null
 */
export function useOrderBook(market, side, onBook) {
  const { id } = market;
  const [yes, no] = market.clobTokenIds ?? [];
  const token = side === 'YES' ? yes : no;
  const price = side === 'YES' ? market.yesPrice : market.noPrice;
  const none = useNoBook(market); // also once it has closed

  const fetcher = useCallback(async () => (token ? downloadBook({ id, clobTokenIds: [yes, no] }, side) : null), [id, yes, no, token, side]);
  const { state, data, fetchedAt, triedAt, refetch } = useFetchWithCache({
    cacheKey: token ? bookCacheKey(token) : null, cacheTtl: BOOK_CACHE_TTL, fetcher, onSuccess: onBook,
  });
  const book = none ? MISSING_BOOK : data;

  // The first one of this side: a book that is kept from before, or a download.
  // Before look() below, which then sees whether the kept one is too old. One
  // that did not exist may be kept as missing.
  const hadNoneRef = useRef(false);
  useLayoutEffect(() => {
    if (token && !none && !document.hidden) refetch({ force: hadNoneRef.current }); // in a hidden tab, on return
    hadNoneRef.current = none;
  }, [refetch, token, none]);

  const reload = useCallback(() => refetch({ force: true }), [refetch]);
  /** Reload now, unless there is nothing to load, nobody to see it, or the website asked for fewer requests. */
  const reloadIfSeen = useEffectEvent(() => {
    if (token && !none && !document.hidden && !isClobRateLimited()) reload();
  });

  // Price and book come from two connections, and the app draws prices once a
  // second, so one is often ahead of the other for a moment. Until it is known
  // that they disagree, the book, its costs and the bet stay as they are.
  const outside = isOutside(book, price);
  const [disagree, setDisagree] = useState(false);
  useEffect(() => {
    if (!outside) return undefined;
    const timer = setTimeout(() => setDisagree(true), SETTLE_MS);
    return () => { clearTimeout(timer); setDisagree(false); };
  }, [outside]);

  const [expired, setExpired] = useState(false);
  const outsideAtRef = useRef(0); // the last reload for that reason
  const cameRef = useRef(null); // the book on screen, when it came, and the price on screen then

  const look = useEffectEvent(() => {
    const now = Date.now();
    setExpired(fetchedAt != null && passed(fetchedAt, BOOK_MAX_AGE, now));
    if (cameRef.current?.book !== book) cameRef.current = { book, at: now, price };
    if (state === 'reloading') return;
    // The price on screen can still be the one from before this book
    const left = outside && (price !== cameRef.current.price || passed(cameRef.current.at, SETTLE_MS, now));
    if (left && state !== 'reload failed' && passed(outsideAtRef.current, OUTSIDE_MS, now)) {
      outsideAtRef.current = now;
      reloadIfSeen();
    } else if ([fetchedAt, triedAt].every((at) => at == null || passed(at, RELOAD_MS, now))) reloadIfSeen();
  });
  useLayoutEffect(() => { look(); }, [token, price, fetchedAt]);
  useEffect(() => {
    if (fetchedAt == null) return undefined;
    const timer = setTimeout(() => look(), Math.max(0, fetchedAt + BOOK_MAX_AGE + 1 - Date.now())); // to the moment
    return () => clearTimeout(timer);
  }, [fetchedAt]);
  useEffect(() => {
    const timer = setInterval(() => look(), 1000); // one long timer would stop while the computer sleeps
    const onReturn = () => { look(); reloadIfSeen(); };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('online', onReturn);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('online', onReturn);
    };
  }, []);

  const problem = orderBookProblem({ book, token, failed: state === 'failed', price: disagree ? price : null, expired });
  return { book, state, fetchedAt, problem, reload };
}
