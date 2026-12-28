// @vitest-environment jsdom
/**
 * Invariant audit, module 8: catalog state and workers. See INVARIANTS.md.
 * Simulated Gamma API and workers only.
 */
import process from 'node:process';
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { tested, broken, given, rng } from '../helpers/invariant';
import { processAllInWorker, splitIntoChunks, terminateAnalysisWorker } from '../../workerManager';
import { processMarket } from '../../processMarket';
import { useMarkets } from '../../hooks/useMarkets';
import { useDirectLookup } from '../../hooks/useDirectLookup';

const raw = (id, over = {}) => ({
  id: String(id), question: `Will event ${id} happen?`, slug: `event-${id}`, description: 'Resolves YES if it happens.',
  active: true, closed: false, volume: '100000', volume24hr: 500, endDate: '2027-06-01T00:00:00Z', createdAt: '2026-06-01T00:00:00Z',
  outcomePrices: '["0.4","0.6"]', clobTokenIds: `["y${id}","n${id}"]`, conditionId: `0x${id}`, ...over,
});
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

/** Runs analysisWorker's logic behind structuredClone, like a real Worker. */
class InlineWorker {
  constructor() { this.l = { message: new Set(), error: new Set() }; }
  addEventListener(t, f) { this.l[t].add(f); }
  removeEventListener(t, f) { this.l[t].delete(f); }
  terminate() { this.dead = true; }
  postMessage(m) {
    const { markets, requestId } = structuredClone(m);
    queueMicrotask(() => {
      if (this.dead) return;
      let data;
      try { data = { type: 'COMPLETE', markets: markets.map((x) => processMarket(x)), requestId }; } catch (e) { data = { type: 'ERROR', message: e.message, requestId }; }
      for (const f of this.l.message) f({ data: structuredClone(data) });
    });
  }
}

/** Gamma: `events` in one page for the top band, nothing in the others. */
function gamma(state) {
  return vi.fn(async (url) => {
    if (!String(url).includes('/events/keyset')) return json([]); // resolved markets for base rates
    state.calls = (state.calls || 0) + 1;
    if (state.status && state.status !== 200) return json({}, state.status);
    if (state.failBelow && !String(url).includes('volume_min=250000')) return json({}, 404);
    return json({ events: String(url).includes('volume_min=250000') ? state.top : (state.rest || []) });
  });
}
const ev = (id, markets) => ({ id: String(id), slug: `ev-${id}`, active: true, markets });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', InlineWorker);
  localStorage.clear();
  for (const m of ['log', 'warn', 'error', 'debug', 'info']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { terminateAnalysisWorker(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const flush = (ms = 20_000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('module 8: workers', () => {
  tested('CAT-01', 'splitting for up to 8 workers keeps every market once and in order (1 to 3,000 markets)', () => {
    let bad = 0;
    for (let n = 1; n <= 3000; n++) for (let k = 1; k <= 8; k++) {
      const chunks = splitIntoChunks(Array.from({ length: n }, (_, i) => i), k);
      let next = 0;
      for (const c of chunks) for (const x of c) if (x !== next++) bad++;
      if (next !== n || chunks.length > k) bad++;
    }
    expect(bad).toBe(0);
  });

  tested('CAT-02', 'a processed market is unchanged by the copy from worker to page (300 random markets)', () => {
    const r = rng(8);
    for (let i = 0; i < 300; i++) {
      const m = processMarket(raw(i, { outcomePrices: JSON.stringify([String(r()), String(r())]), bestBid: r(), bestAsk: r() }));
      expect(structuredClone(m)).toEqual(m);
    }
  });

  broken('CAT-03', 'one market that cannot be processed does not stop the rest from loading', async () => {
    let result = null;
    processAllInWorker([raw(1), raw(2, { category: 7 }), raw(3)]).then((x) => { result = x; });
    const swallow = () => {}; // the fallback's error surfaces as an unhandled rejection
    process.on('unhandledRejection', swallow);
    await vi.advanceTimersByTimeAsync(120_000);
    process.off('unhandledRejection', swallow);
    expect(result === null ? 'still waiting after 2 minutes' : 'loaded').toBe('loaded');
  });
});

describe('module 8: loading', () => {
  broken('CAT-04', 'a refresh that only partly succeeds does not remove markets', async () => {
    const state = { top: [ev(1, [raw(1)])], rest: [ev(2, [raw(2)]), ev(3, [raw(3)])] };
    vi.stubGlobal('fetch', gamma(state));
    const { result } = renderHook(() => useMarkets());
    await flush();
    given(result.current.rawMarkets.length === 3, 'all three markets load at first');
    state.failBelow = true; // the lower volume bands fail
    await act(async () => { result.current.refresh(); await vi.advanceTimersByTimeAsync(20_000); });
    expect(result.current.rawMarkets.length).toBe(3);
  });

  tested('CAT-05', 'a refresh that fails entirely keeps the current markets and shows an error', async () => {
    const state = { top: [ev(1, [raw(1)])] };
    vi.stubGlobal('fetch', gamma(state));
    const { result } = renderHook(() => useMarkets());
    await flush();
    given(result.current.rawMarkets.length === 1, 'the market loads at first');
    state.status = 500;
    await act(async () => { result.current.refresh(); await vi.advanceTimersByTimeAsync(120_000); });
    expect(result.current.rawMarkets.length).toBe(1);
    expect(result.current.error).toMatch(/Failed to fetch/);
    expect(result.current.loading).toBe(false);
  });

  broken('CAT-06', 'a 429 during loading stops further requests for a while', async () => {
    const state = { top: [], status: 429 };
    vi.stubGlobal('fetch', gamma(state));
    renderHook(() => useMarkets());
    await flush(0);
    const first = state.calls;
    given(first > 0, 'the crawl has started');
    await flush(30_000);
    expect(state.calls).toBe(first);
  });

  tested('CAT-07', 'when two refreshes overlap, only the newer one is shown', async () => {
    const waiting = [];
    vi.stubGlobal('fetch', vi.fn((url) => (String(url).includes('volume_min=250000') ? new Promise((r) => waiting.push(r)) : Promise.resolve(json({ events: [] })))));
    const { result } = renderHook(() => useMarkets());
    await flush(0);
    await act(async () => { result.current.refresh(); await vi.advanceTimersByTimeAsync(0); });
    waiting[1](json({ events: [ev(2, [raw(2)])] }));
    await flush();
    waiting[0](json({ events: [ev(1, [raw(1)])] }));
    await flush();
    expect(result.current.rawMarkets.map((m) => m.id)).toEqual(['2']);
  });
});

describe('module 8: finding a pasted link', () => {
  const lookup = (markets) => renderHook(() => useDirectLookup(markets, { current: null })).result;
  const m = (id, slug, question = `Q${id}?`) => ({ id, slug, question });
  const paste = (res, slug) => { act(() => res.current.runLookup(`https://polymarket.com/event/${slug}`, true)); return res.current.foundInLoadedId; };

  broken('CAT-08', 'a link finds the market with exactly that slug, whatever the order of the list', () => {
    const res = lookup([m('early', 'fed-cut'), m('exact', 'fed-cut-in-march')]);
    expect(paste(res, 'fed-cut-in-march')).toBe('exact');
  });

  broken('CAT-09', 'a link to a market that is not loaded does not open a different one', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const res = lookup([m('june', 'btc-above-100k-by-june-30')]);
    expect(paste(res, 'btc-above-100k')).toBeNull();
  });

  broken('CAT-10', 'every title keeps some characters once cleaned for matching', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const res = lookup([m('cn', 'zh-market', '比特币会涨吗？')]);
    expect(paste(res, 'will-it-rain-in-paris')).toBeNull();
  });

  broken('CAT-11', 'when several markets share an event link, more than the first is shown', () => {
    // processMarket stores the EVENT slug as `slug`, so all of an event's markets match equally.
    const res = lookup([m('a', 'fed-decision'), m('b', 'fed-decision'), m('c', 'fed-decision')]);
    paste(res, 'fed-decision');
    const shown = res.current.foundInLoadedId ? 1 : 0;
    expect(shown).toBe(3);
  });
});
