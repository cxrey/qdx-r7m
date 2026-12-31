// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('../clobRateLimit', () => ({ isClobRateLimited: vi.fn(() => false) }));
vi.mock('../clobErrorHandler', () => ({
  handleClobError: vi.fn((err) => err?.status === 429 || err?.status === 403),
  rateLimitMessage: vi.fn(() => 'CLOB API rate limited — paused for 60s'),
}));

import { isClobRateLimited } from '../clobRateLimit';
import { handleClobError } from '../clobErrorHandler';
import { cacheSet, useFetchWithCache } from '../hooks/useFetchWithCache';

const rateLimited = () => Object.assign(new Error('Rate limited'), { status: 429 });
let n = 0;
const key = () => `k-${++n}`; // the cache is module-level

beforeEach(() => vi.clearAllMocks());

describe('useFetchWithCache refetch', () => {
  it('serves a fresh cache entry by default, and fetches anew with { force: true } (a Refresh button)', async () => {
    const k = key();
    let call = 0;
    const fetcher = vi.fn(async () => ({ version: ++call }));
    const { result } = renderHook(() => useFetchWithCache({ cacheKey: k, fetcher }));
    await act(() => result.current.refetch());
    await act(() => result.current.refetch());
    expect(fetcher).toHaveBeenCalledTimes(1); // second load came from the cache
    expect(result.current.data).toEqual({ version: 1 });

    await act(() => result.current.refetch({ force: true }));
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.current.data).toEqual({ version: 2 });
  });

  it('an event object passed by an onClick handler is not mistaken for force', async () => {
    const k = key();
    const fetcher = vi.fn(async () => ({ ok: 1 }));
    const { result } = renderHook(() => useFetchWithCache({ cacheKey: k, fetcher }));
    await act(() => result.current.refetch());
    await act(() => result.current.refetch({ type: 'click', target: {} }));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('useFetchWithCache — key changes and late responses', () => {
  it("never returns the previous key's data under a new key (e.g. YES data after switching to No)", async () => {
    const yesKey = key();
    const noKey = key();
    let resolveNo;
    const fetcher = vi.fn((k) => (k === yesKey ? Promise.resolve({ side: 'yes' }) : new Promise((r) => { resolveNo = r; })));
    const { result, rerender } = renderHook(({ k }) => useFetchWithCache({ cacheKey: k, fetcher: () => fetcher(k), clobProtected: false }), { initialProps: { k: yesKey } });
    await act(() => result.current.refetch());
    expect(result.current.data).toEqual({ side: 'yes' });

    rerender({ k: noKey });
    expect(result.current.data).toBeNull(); // not { side: 'yes' }
    const pending = act(() => result.current.refetch());
    resolveNo({ side: 'no' });
    await pending;
    expect(result.current.data).toEqual({ side: 'no' });

    rerender({ k: yesKey }); // back: the cached YES data shows at once
    expect(result.current.data).toEqual({ side: 'yes' });
  });

  it('a slow response for an earlier key does not overwrite the current one', async () => {
    const slowKey = key(); // e.g. the 1Y history
    const fastKey = key(); // e.g. 7D
    let resolveSlow;
    const { result, rerender } = renderHook(({ k }) => useFetchWithCache({
      cacheKey: k, clobProtected: false,
      fetcher: () => (k === slowKey ? new Promise((r) => { resolveSlow = r; }) : Promise.resolve({ view: '7D' })),
    }), { initialProps: { k: slowKey } });

    let slowRequest;
    act(() => { slowRequest = result.current.refetch(); });
    rerender({ k: fastKey });
    await act(() => result.current.refetch());
    expect(result.current.data).toEqual({ view: '7D' });

    await act(async () => { resolveSlow({ view: '1Y' }); await slowRequest; });
    expect(result.current.data).toEqual({ view: '7D' }); // not overwritten
    expect(result.current.state).toBe('shown');
    rerender({ k: slowKey }); // …but the 1Y result was cached for its own key
    expect(result.current.data).toEqual({ view: '1Y' });
  });
});

it('useFetchWithCache: of two downloads for one key, the answer of the earlier one does not replace that of the later', async () => {
  const answers = [];
  const { result } = renderHook(() => useFetchWithCache({ cacheKey: 'one-key-twice', fetcher: () => new Promise((resolve) => { answers.push(resolve); }) }));
  await act(async () => { result.current.refetch({ force: true }); result.current.refetch({ force: true }); });
  await act(async () => { answers[1]('later'); });
  expect(result.current).toMatchObject({ state: 'shown', data: 'later' });
  await act(async () => { answers[0]('earlier'); });
  expect(result.current).toMatchObject({ state: 'shown', data: 'later' });
});

it('useFetchWithCache: a download does not replace a newer one that somebody else kept for that key meanwhile', async () => {
  const [chart, other] = [key(), key()];
  const answers = [];
  const { result, rerender } = renderHook(({ k }) => useFetchWithCache({
    cacheKey: k, fetcher: () => (k === chart ? new Promise((resolve) => { answers.push(resolve); }) : Promise.resolve('other')),
  }), { initialProps: { k: chart } });
  act(() => { result.current.refetch(); });
  rerender({ k: other });
  await act(() => result.current.refetch());
  cacheSet(chart, 'newer', 60_000, Date.now() + 1);
  rerender({ k: chart });
  await act(() => result.current.refetch());
  await act(async () => { answers[0]('earlier'); });
  expect(result.current).toMatchObject({ state: 'shown', data: 'newer' });
});

it('useFetchWithCache: an answer for an earlier key does not take away what is shown, also when the cache no longer has that', async () => {
  const [slowKey, fastKey] = [key(), key()];
  let resolveSlow;
  const { result, rerender } = renderHook(({ k }) => useFetchWithCache({
    cacheKey: k, cacheTtl: -1, clobProtected: false,
    fetcher: () => (k === slowKey ? new Promise((r) => { resolveSlow = r; }) : Promise.resolve('fast')),
  }), { initialProps: { k: slowKey } });
  act(() => { result.current.refetch(); });
  rerender({ k: fastKey });
  await act(() => result.current.refetch());
  await act(async () => { resolveSlow('slow'); });
  expect(result.current).toMatchObject({ state: 'shown', data: 'fast' });
});

describe('useFetchWithCache says how far it is', () => {
  /** A loader whose answers are given by hand. */
  const byHand = (cacheKey = key()) => {
    const answers = [];
    const fetcher = () => new Promise((resolve, reject) => { answers.push({ resolve, reject }); });
    const { result, rerender } = renderHook(({ k }) => useFetchWithCache({ cacheKey: k, fetcher, clobProtected: false }), { initialProps: { k: cacheKey } });
    const finish = (how, value) => act(async () => { answers.shift()[how](value); });
    const load = () => act(async () => { result.current.refetch({ force: true }); });
    const now = () => { const { state, data, error } = result.current; return { state, data, error }; };
    return { load, finish, now, result, switchTo: (k) => rerender({ k }) };
  };

  it('nothing to show yet, also before anybody asked', async () => {
    const { load, now } = byHand();
    expect(now()).toEqual({ state: 'loading', data: null, error: null });
    await load();
    expect(now()).toEqual({ state: 'loading', data: null, error: null });
  });

  it.each([['answers with nothing', 'resolve', null, 'Request failed'], ['throws', 'reject', new Error('offline'), 'offline']])('nothing to show, as the first load %s', async (_, how, value, error) => {
    const { load, finish, now } = byHand();
    await load();
    await finish(how, value);
    expect(now()).toEqual({ state: 'failed', data: null, error });
    await load(); // again
    expect(now()).toEqual({ state: 'loading', data: null, error: null });
  });

  it('showing data while newer data loads, and then that', async () => {
    const { load, finish, now } = byHand();
    await load();
    await finish('resolve', 'old');
    expect(now()).toEqual({ state: 'shown', data: 'old', error: null });
    await load();
    expect(now()).toEqual({ state: 'reloading', data: 'old', error: null });
    await finish('resolve', 'new');
    expect(now()).toEqual({ state: 'shown', data: 'new', error: null });
  });

  it.each([['answers with nothing', 'resolve', null, 'Request failed'], ['throws', 'reject', new Error('offline'), 'offline']])('showing data after a reload that %s, with the time of that data', async (_, how, value, error) => {
    const { load, finish, now, result } = byHand();
    await load();
    await finish('resolve', 'old');
    const { fetchedAt } = result.current;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    await load();
    await finish(how, value);
    expect(now()).toEqual({ state: 'reload failed', data: 'old', error });
    expect(result.current.fetchedAt).toBe(fetchedAt);
    expect(result.current.triedAt).toBeGreaterThan(fetchedAt);
    await load();
    expect(now()).toEqual({ state: 'reloading', data: 'old', error: null });
  });

  it('a failure belongs to what was asked for, not to what is shown next', async () => {
    const { load, finish, now, switchTo } = byHand();
    await load();
    await finish('reject', new Error('offline'));
    switchTo(key());
    expect(now()).toEqual({ state: 'loading', data: null, error: null });
  });
});

describe('useFetchWithCache rate-limit handling', () => {
  it('CLOB requests (default): a 429 opens the CLOB breaker', async () => {
    const k = key();
    const { result } = renderHook(() => useFetchWithCache({ cacheKey: k, fetcher: async () => { throw rateLimited(); } }));
    await act(() => result.current.refetch());
    expect(handleClobError).toHaveBeenCalled();
    expect(result.current.error).toBe('CLOB API rate limited — paused for 60s');
  });

  it('other APIs (clobProtected: false): a 429 does not touch the CLOB breaker', async () => {
    const k = key();
    const { result } = renderHook(() => useFetchWithCache({ cacheKey: k, fetcher: async () => { throw rateLimited(); }, clobProtected: false }));
    await act(() => result.current.refetch());
    expect(handleClobError).not.toHaveBeenCalled();
    expect(result.current.error).toBe('Rate limited — try again shortly');
  });

  it('other APIs still fetch while the CLOB breaker is open', async () => {
    isClobRateLimited.mockReturnValue(true);
    const fetcher = vi.fn(async () => ({ ok: 1 }));
    const k = key(); // stable across renders
    const { result } = renderHook(() => useFetchWithCache({ cacheKey: k, fetcher, clobProtected: false }));
    await act(() => result.current.refetch());
    expect(fetcher).toHaveBeenCalled();
    expect(result.current.data).toEqual({ ok: 1 });
    isClobRateLimited.mockReturnValue(false);
  });
});
