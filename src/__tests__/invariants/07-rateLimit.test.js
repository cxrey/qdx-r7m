// @vitest-environment jsdom
/**
 * Conditions that the code relies on: rate limiting. See INVARIANTS.md.
 * Simulated clock and fetch only.
 */
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { proved, tested, broken, rng } from '../helpers/invariant';
import {
  handleRateLimit, isClobRateLimited, clearClobRateLimit, onClobRateLimitChange, getClobRecoverySeconds,
  acquireClobSlot, getClobConcurrencyStats, resetClobConcurrency, getBackoffMultiplier, resetBackoff,
} from '../../ApiHealthManager';
import { RefreshManager } from '../../RefreshManager';
import { runSpreadBatch, resetEmptyResults } from '../../batchFetchUtils';
import { useFetchWithCache } from '../../hooks/useFetchWithCache';

const reset = () => { clearClobRateLimit(); resetClobConcurrency(); resetBackoff(); resetEmptyResults(); };
beforeEach(() => {
  vi.useFakeTimers();
  reset();
  for (const m of ['log', 'warn', 'error', 'debug']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { reset(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('module 7: circuit breaker', () => {
  proved('RAT-01', 'for every pair of 429/403 at every second of the first 5 minutes, the pause ends at the later of the two deadlines', () => {
    const LENGTH = { 429: 60, 403: 300 };
    let bad = 0;
    for (const first of [429, 403]) for (const second of [429, 403]) for (let gap = 0; gap < LENGTH[first]; gap++) {
      reset();
      handleRateLimit(first);
      vi.advanceTimersByTime(gap * 1000);
      handleRateLimit(second);
      // A second 429 while already paused is documented as a no-op.
      const end = second === 429 ? LENGTH[first] : gap + 300;
      vi.advanceTimersByTime((end - gap) * 1000 - 1);
      const heldUntilEnd = isClobRateLimited();
      vi.advanceTimersByTime(1);
      if (!heldUntilEnd || isClobRateLimited()) bad++;
    }
    expect(bad).toBe(0);
  });

  broken('RAT-02', 'a 429 received just before the pause ends keeps requests paused for a further 60 s', () => {
    handleRateLimit(429);
    vi.advanceTimersByTime(59_000);
    handleRateLimit(429); // e.g. from Gamma polling or a request already in flight
    vi.advanceTimersByTime(2_000);
    expect(isClobRateLimited()).toBe(true);
  });

  tested('RAT-03', 'the recovery time shown counts down', () => {
    handleRateLimit(403);
    vi.advanceTimersByTime(4 * 60_000);
    expect(getClobRecoverySeconds()).toBe(60);
  });

  tested('RAT-04', 'an exception in one listener does not leave requests paused for good', () => {
    const off = onClobRateLimitChange((limited) => { if (limited) throw new Error('listener bug'); });
    try { handleRateLimit(429); } catch { /* the listener's own error */ }
    off();
    vi.advanceTimersByTime(60 * 60_000);
    expect(isClobRateLimited()).toBe(false);
  });

  broken('RAT-05', 'a rate limit on the Gamma API does not pause order books (a different API)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 429 })));
    const mgr = new RefreshManager({ getCurrentMarkets: () => [] });
    mgr._enabled = true;
    await mgr._runTier2(); // calls Gamma only
    expect(isClobRateLimited()).toBe(false);
  });
});

describe('module 7: concurrency and backoff', () => {
  tested('RAT-06', 'slots in use never exceed the limit in force when they were granted, and all are returned (200 random runs)', async () => {
    const r = rng(7);
    for (let t = 0; t < 200; t++) {
      resetClobConcurrency();
      const held = [];
      const pending = [];
      for (let i = 0; i < 60; i++) {
        if (r() < 0.6) pending.push(acquireClobSlot().then((rel) => {
          const s = getClobConcurrencyStats();
          expect(s.inFlight).toBeLessThanOrEqual(s.maxConcurrent);
          held.push(rel);
        }));
        else if (held.length) { const rel = held.pop(); rel(); rel(); } // double release is harmless
        await Promise.resolve(); await Promise.resolve();
      }
      while (getClobConcurrencyStats().inFlight > 0) { held.splice(0).forEach((f) => f()); await Promise.resolve(); await Promise.resolve(); }
      await Promise.all(pending);
      expect(getClobConcurrencyStats()).toMatchObject({ inFlight: 0, waiting: 0 });
    }
  });

  broken('RAT-07', 'a request waiting for a slot does not start once the API is rate limited', async () => {
    const held = await Promise.all(Array.from({ length: 8 }, () => acquireClobSlot()));
    const fetchSpy = vi.fn(async () => new Response('{"bids":[],"asks":[]}'));
    vi.stubGlobal('fetch', fetchSpy);
    const run = runSpreadBatch([{ id: 'a', clobTokenIds: ['t', 'n'] }], { cache: { has: () => false, set() {} }, acquireSlot: acquireClobSlot });
    await vi.advanceTimersByTimeAsync(10);
    handleRateLimit(429);
    held.forEach((f) => f());
    await vi.advanceTimersByTimeAsync(1000);
    await run;
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  broken('RAT-08', 'every order book request takes a slot, so the limit covers them all', async () => {
    await Promise.all(Array.from({ length: 8 }, () => acquireClobSlot()));
    const fetcher = vi.fn(async () => ({ bids: [], asks: [] }));
    const { result } = renderHook(() => useFetchWithCache({ cacheKey: null, fetcher })); // as MarketDetailPanel does
    await act(async () => { await result.current.refetch(); });
    expect(fetcher).not.toHaveBeenCalled();
  });

  broken('RAT-09', 'recovering from a rate limit does not end with more parallel requests than before it', () => {
    const before = getClobConcurrencyStats().maxConcurrent;
    handleRateLimit(429);
    vi.advanceTimersByTime(30 * 60_000);
    expect(getClobConcurrencyStats().maxConcurrent).toBeLessThanOrEqual(before);
  });

  proved('RAT-10', 'from every reachable backoff value (1, 2, 4, 8), a trip doubles it up to 8 and quiet time halves it down to 1', () => {
    for (const [trips, value] of [[0, 1], [1, 2], [2, 4], [3, 8]]) {
      const reach = () => { reset(); for (let i = 0; i < trips; i++) handleRateLimit(403); };
      reach(); expect(getBackoffMultiplier()).toBe(value);
      handleRateLimit(403); expect(getBackoffMultiplier()).toBe(Math.min(8, value * 2));
      reach(); vi.advanceTimersByTime(5 * 60_000); expect(getBackoffMultiplier()).toBe(Math.max(1, value / 2));
    }
  });
});
