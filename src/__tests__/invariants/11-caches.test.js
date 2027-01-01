// @vitest-environment jsdom
/**
 * Conditions that the code relies on: batch fetching and caches. See INVARIANTS.md.
 */
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { broken, tested, proved, given, rng } from '../helpers/invariant';

const { fetchOrderBook, fetchPriceHistory } = vi.hoisted(() => ({ fetchOrderBook: vi.fn(), fetchPriceHistory: vi.fn() }));
vi.mock('../../api', () => ({ fetchOrderBook, fetchPriceHistory }));

import { runGapFill, runSpreadBatch, runBatchSequential, needsSpread, resetEmptyResults, makePlainObjectCache } from '../../batchFetchUtils';
import { createHoverPrefetcher } from '../../hoverPrefetchUtils';
import { useFetchWithCache, cacheSet, cacheGet } from '../../hooks/useFetchWithCache';
import { TIMEFRAMES, DEFAULT_TIMEFRAME, fetchTimeframeHistory, priceCacheKey, bookCacheKey, BOOK_CACHE_TTL } from '../../detailPanelData';
import { clearClobRateLimit } from '../../clobRateLimit';
import { downloadBook } from '../../orderBooks';

const book = { bids: [{ price: '0.49', size: '100' }], asks: [{ price: '0.51', size: '100' }] };
const market = (id) => ({ id, clobTokenIds: [`${id}-yes`, `${id}-no`] });

beforeEach(() => {
  vi.useFakeTimers();
  fetchOrderBook.mockReset().mockResolvedValue(book);
  fetchPriceHistory.mockReset().mockResolvedValue({ history: [{ t: 1, p: 0.5 }] });
  resetEmptyResults();
  clearClobRateLimit();
  for (const m of ['warn', 'error', 'debug', 'log']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('module 11: batch fetching', () => {
  tested('CAC-01', 'markets whose book keeps failing do not stop later rows being filled', async () => {
    const spreads = {};
    fetchOrderBook.mockImplementation(async (token) => { if (/^bad/.test(token)) throw new Error('HTTP 500'); return book; });
    const visible = ['bad1', 'bad2', 'bad3', 'good'].map(market);
    for (let pass = 0; pass < 20; pass++) await runGapFill(visible, { spreadCache: makePlainObjectCache(spreads), flowCache: makePlainObjectCache({}) });
    given(fetchOrderBook.mock.calls.length === 60, 'each pass tries three books');
    expect(spreads.good).toBeCloseTo(0.02, 10);
  });

  tested('CAC-02', 'a request slot is always given back, whatever fails or is cancelled (5,000 random batches)', async () => {
    vi.useRealTimers();
    const r = rng(2);
    for (let t = 0; t < 5000; t++) {
      let held = 0; let steps = 0; const stopAt = Math.floor(r() * 20); const ctl = new AbortController();
      await runBatchSequential([1, 2, 3, 4], {
        acquireSlot: async () => { if (r() < 0.1) throw Object.assign(new Error('x'), { name: 'AbortError' }); held++; return () => { held--; }; },
        fetchOne: async () => { if (++steps === stopAt) ctl.abort(); if (r() < 0.3) throw new Error('x'); return r() < 0.3 ? null : {}; },
        processOne: () => { if (r() < 0.1) throw new Error('x'); },
        signal: ctl.signal, isRateLimited: () => r() < 0.05, onError: () => r() < 0.2,
      });
      expect(held).toBe(0);
    }
  });

  broken('CAC-03', 'a book that arrived is kept, even if the user has scrolled on', async () => {
    const spreads = {}; let cancelled = false;
    fetchOrderBook.mockImplementation(async () => { cancelled = true; return book; });
    await runSpreadBatch([market('m')], { cache: makePlainObjectCache(spreads), cancelled: () => cancelled });
    given(fetchOrderBook.mock.calls.length === 1, 'the book was downloaded');
    expect(spreads.m).toBeCloseTo(0.02, 10);
  });

  tested('CAC-04', 'the spread shown in the table is looked up again after an hour', async () => {
    const cache = makePlainObjectCache({});
    const run = runSpreadBatch([market('m')], { cache });
    await vi.advanceTimersByTimeAsync(1000); await run;
    given(cache.has('m'), 'the spread is stored');
    vi.advanceTimersByTime(3_600_000);
    expect(needsSpread(market('m'), cache.has)).toBe(true);
  });
});

describe('module 11: hover prefetch and panel cache', () => {
  broken('CAC-05', 'moving off a row stops its download and frees the slot', async () => {
    let release; const freed = vi.fn();
    fetchOrderBook.mockImplementation(() => new Promise((r) => { release = r; }));
    const p = createHoverPrefetcher({ acquireSlot: async () => freed });
    p.hover('a', market('hover-a'));
    await vi.advanceTimersByTimeAsync(1000);
    given(fetchOrderBook.mock.calls.length === 1, 'the download started');
    p.hoverEnd();
    await vi.advanceTimersByTimeAsync(5000);
    const calls = freed.mock.calls.length;
    release(book);
    expect(calls).toBe(1);
  });

  tested('CAC-06', 'opening a row reuses the download of the order book that its hover already started', async () => {
    fetchOrderBook.mockImplementation(() => new Promise((r) => setTimeout(() => r(book), 2000)));
    const m = market('dup');
    createHoverPrefetcher().hover('dup', m);
    await vi.advanceTimersByTimeAsync(500);
    given(fetchOrderBook.mock.calls.length === 1, 'the prefetch is under way');
    const { result } = renderHook(() => useFetchWithCache({ cacheKey: bookCacheKey('dup-yes'), cacheTtl: BOOK_CACHE_TTL, fetcher: () => downloadBook(m) }));
    await act(async () => { result.current.refetch(); await vi.advanceTimersByTimeAsync(5000); });
    given(result.current.data?.bids === book.bids, 'the panel has the book');
    expect(fetchOrderBook).toHaveBeenCalledTimes(1);
  });

  broken('CAC-12', 'opening a row reuses the download of the price chart that its hover already started', async () => {
    fetchPriceHistory.mockImplementation(() => new Promise((r) => setTimeout(() => r({ history: [{ t: 1, p: 0.5 }] }), 2000)));
    createHoverPrefetcher().hover('chart', market('chart'));
    await vi.advanceTimersByTimeAsync(500);
    given(fetchPriceHistory.mock.calls.length === 1, 'the prefetch is under way');
    const { result } = renderHook(() => useFetchWithCache({ cacheKey: priceCacheKey('chart-yes', DEFAULT_TIMEFRAME), clobProtected: false, fetcher: () => fetchTimeframeHistory('chart-yes', DEFAULT_TIMEFRAME) }));
    await act(async () => { result.current.refetch(); await vi.advanceTimersByTimeAsync(5000); });
    given(result.current.data != null, 'the panel has the chart');
    expect(fetchPriceHistory).toHaveBeenCalledTimes(1);
  });

  broken('CAC-07', 'expired panel data is eventually thrown away', () => {
    const set = vi.spyOn(Map.prototype, 'set');
    cacheSet('first', {}, 1000);
    const cache = set.mock.contexts[set.mock.calls.findIndex((c) => c[0] === 'first')];
    set.mockRestore();
    for (let i = 0; i < 5000; i++) cacheSet(`book-${i}`, {}, 1000);
    vi.advanceTimersByTime(3_600_000);
    cacheSet('last', {}, 1000);
    expect(cache.size).toBeLessThan(5000);
  });

  tested('CAC-08', 'an entry is never served after its lifetime, at 1 ms resolution around the limit', () => {
    for (const ttl of [1, 10_000, 30_000, 60_000]) {
      cacheSet('k', 'v', ttl);
      vi.advanceTimersByTime(ttl); expect(cacheGet('k')).toBe('v');
      vi.advanceTimersByTime(1); expect(cacheGet('k')).toBeNull();
    }
  });

  proved('CAC-09', 'each chart timeframe has its own cache key, separate from the book, and the default is one of them', () => {
    const keys = [...TIMEFRAMES.map((t) => priceCacheKey('1', t)), bookCacheKey('1')];
    expect(new Set(keys).size).toBe(TIMEFRAMES.length + 1);
    expect(TIMEFRAMES).toContain(DEFAULT_TIMEFRAME);
  });

});
