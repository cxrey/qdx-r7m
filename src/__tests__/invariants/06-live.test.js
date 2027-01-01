// @vitest-environment jsdom
/**
 * Conditions that the code relies on: live prices and refresh. See INVARIANTS.md.
 * The socket is a fake; the catalog crawl and worker are mocked.
 */
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { proved, tested, broken, TICKS, rng } from '../helpers/invariant';

vi.mock('../../api', async (importOriginal) => ({ ...(await importOriginal()), fetchCatalog: vi.fn() }));
vi.mock('../../workerManager', () => ({ processAllInWorker: vi.fn(async (raw) => raw.map((m) => ({ ...m }))) }));

import { fetchCatalog } from '../../api';
import { RefreshManager } from '../../RefreshManager';
import { WebSocketPriceStream } from '../../WebSocketPriceStream';
import { PriceUpdateBatcher } from '../../PriceUpdateBatcher';
import { useAutoRefresh } from '../../hooks/useAutoRefresh';
import { mergePendingPrice } from '../../utils/pendingPrices';
import { diffPriceSnapshot } from '../../utils/priceSnapshot';

const sockets = [];
class FakeSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  constructor() { this.readyState = 0; this.sent = []; sockets.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  send(m) { this.sent.push(m); }
  close() { this.readyState = 3; this.onclose?.({ code: 1006, reason: '' }); }
  message(o) { this.onmessage?.({ data: JSON.stringify(o) }); }
  ids(op) { return this.sent.filter((m) => m !== 'PING').map((m) => JSON.parse(m)).filter((m) => m.operation === op).flatMap((m) => m.assets_ids); }
}
const quote = (asset, bid, ask, timestamp = '1') => ({ event_type: 'best_bid_ask', asset_id: asset, best_bid: String(bid), best_ask: String(ask), timestamp });
const mkt = (id, yesPrice, over = {}) => ({ id, question: `${id}?`, yesPrice, noPrice: 1 - yesPrice, clobTokenIds: [`${id}-y`, `${id}-n`], ...over });

beforeEach(() => {
  sockets.length = 0;
  vi.stubGlobal('WebSocket', FakeSocket);
  fetchCatalog.mockReset();
  localStorage.clear();
  for (const m of ['log', 'warn', 'error', 'debug']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function openStream() {
  const got = [];
  const statuses = [];
  const stream = new WebSocketPriceStream({ onPriceChange: (id, u) => got.push([id, u]), onResolution: (...a) => got.push(['resolved', ...a]), onNewMarket: () => {}, onStatusChange: (s) => statuses.push(s) });
  stream.connect();
  sockets.at(-1).open();
  return { stream, got, statuses, socket: sockets.at(-1) };
}

/** A manager over an in-memory catalog that applies updates the way App does. */
function manager(markets) {
  const state = { markets };
  const mgr = new RefreshManager({
    getCurrentMarkets: () => state.markets,
    onFullRefresh: (p) => { state.markets = p; },
    onNewMarkets: (p) => { state.markets = [...state.markets, ...p]; },
    onPriceUpdate: (u) => { state.markets = state.markets.map((m) => (u.has(m.id) ? { ...m, ...u.get(m.id) } : m)); },
    onResolution: (id) => { state.markets = state.markets.map((m) => (m.id === id ? { ...m, closed: true } : m)); },
  });
  mgr.rebuildAssetIndex(markets);
  mgr._enabled = true;
  mgr._batcher = new PriceUpdateBatcher((b) => mgr._flushPriceUpdates(b)); // flushed by hand
  mgr._startWebSocket();
  sockets.at(-1).open();
  return { mgr, state, socket: sockets.at(-1), get: (id) => state.markets.find((m) => m.id === id) };
}

describe('module 6: quotes to prices', () => {
  proved('LIV-01', 'for every bid ≤ ask on 0.001 ticks, there is a live price only when they are at most 10c apart; it lies between them, and YES + NO = 1', () => {
    const { got, stream } = openStream();
    const mgr = new RefreshManager({ onPriceUpdate: (u) => { last = u.get('m'); } });
    mgr.rebuildAssetIndex([mkt('m', 0.5)]);
    let last; let bad = 0;
    for (const bid of TICKS) for (const ask of TICKS) {
      if (ask < bid) continue;
      got.length = 0;
      stream._emitQuote('m-y', bid, ask, 1);
      mgr._flushPriceUpdates(new Map(got));
      if (Math.round(1000 * (ask - bid)) > 100 ? last.yesPrice !== null || last.noPrice !== null
        : !(last.yesPrice >= bid && last.yesPrice <= ask && Math.abs(last.yesPrice + last.noPrice - 1) < 1e-12)) bad++;
    }
    expect(bad).toBe(0);
  });

  tested('LIV-02', 'the middle of two offers far apart is never a price', () => {
    // Last traded near 5c. Someone leaves a 1c bid and a 99c offer.
    const { mgr, socket, get } = manager([mkt('thin', 0.05)]);
    socket.message(quote('thin-y', 0.01, 0.99));
    mgr._batcher._flush();
    expect(get('thin')).toMatchObject({ yesPrice: null, noPrice: null, bestBid: 0.01, bestAsk: 0.99 });
  });

  tested('LIV-03', 'a late, older quote does not replace a newer one', () => {
    const { mgr, socket, get } = manager([mkt('m', 0.5)]);
    socket.message(quote('m-y', 0.70, 0.72, '2000'));
    socket.message(quote('m-y', 0.40, 0.42, '1000'));
    mgr._batcher._flush();
    expect(get('m').yesPrice).toBeCloseTo(0.71);
  });

  tested('LIV-04', 'between flushes only the latest quote per token is delivered, and none is lost (500 random runs)', () => {
    const r = rng(5);
    for (let t = 0; t < 500; t++) {
      const out = new Map(); const want = new Map();
      const b = new PriceUpdateBatcher((batch) => { for (const [k, v] of batch) out.set(k, v); });
      for (let i = 0; i < 40; i++) {
        if (r() < 0.2) b._flush();
        const id = `a${Math.floor(r() * 5)}`; const v = r();
        b.enqueue(id, v); want.set(id, v);
      }
      b.stop();
      expect(out).toEqual(want);
    }
  });

  tested('LIV-05', 'a polled price is a number', () => {
    const pending = new Map();
    // What _pollPrices builds from outcomePrices '["n/a","0.4"]'
    mergePendingPrice(pending, 'm', { yesPrice: parseFloat('n/a'), noPrice: parseFloat('0.4') });
    const { priceChanged } = diffPriceSnapshot([mkt('m', 0.5)], pending, 1);
    expect(priceChanged && Number.isNaN(pending.get('m').yesPrice)).toBe(false);
  });

  tested('LIV-06', 'one market with no prices does not stop the whole polling cycle', async () => {
    const { mgr, get } = manager([mkt('a', 0.5), mkt('b', 0.5)]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{ id: 'b', outcomePrices: 'null' }, { id: 'a', outcomePrices: '["0.6","0.4"]', bestBid: 0.59, bestAsk: 0.61 }]))));
    await mgr._pollPrices();
    expect(get('a').yesPrice).toBe(0.6);
  });
});

describe('module 6: coverage and connection', () => {
  broken('LIV-07', 'every loaded market has a live subscription while the header says "Live"', () => {
    const markets = Array.from({ length: 6000 }, (_, i) => mkt(`m${i}`, 0.5));
    const { mgr } = manager(markets);
    expect(mgr.wsStatus).toBe('connected');
    expect(mgr._ws.subscribedCount).toBe(12_000);
  });

  tested('LIV-08', 'price moves that happen while the tab is hidden are shown when it returns', () => {
    const { mgr, socket, get } = manager([mkt('m', 0.5)]);
    mgr._ws.pause();
    socket.message(quote('m-y', 0.90, 0.92));
    mgr._ws.resume(); // under 5 minutes: same socket, no new snapshot requested
    mgr._batcher._flush();
    const askedAgain = socket.ids('subscribe').filter((id) => id === 'm-y').length > 1;
    expect(get('m').yesPrice > 0.8 || askedAgain).toBe(true);
  });

  tested('LIV-09', 'a market that resolves while the tab is hidden is marked closed on return', () => {
    const { mgr, socket, get } = manager([mkt('m', 0.5)]);
    mgr._ws.pause();
    socket.message({ event_type: 'market_resolved', winning_asset_id: 'm-n', winning_outcome: 'No', assets_ids: ['m-y', 'm-n'] });
    mgr._ws.resume();
    mgr._batcher._flush();
    expect(get('m').closed).toBe(true);
  });

  tested('LIV-10', 'a connection that stops answering PING is closed and replaced', () => {
    vi.useFakeTimers();
    const { statuses } = openStream();
    vi.advanceTimersByTime(5 * 60_000); // five minutes, no PONG
    expect(statuses).toContain('disconnected');
  });

  tested('LIV-11', 'a server that accepts and then drops every connection leads to the polling fallback', () => {
    vi.useFakeTimers();
    const { statuses } = openStream();
    for (let i = 0; i < 100; i++) { sockets.at(-1).close(); vi.advanceTimersByTime(31_000); sockets.at(-1).open(); }
    expect(statuses).toContain('error');
  });

  tested('LIV-12', 'after 10 failed connections in a row the stream reports an error, so polling starts', () => {
    vi.useFakeTimers();
    const statuses = [];
    const s = new WebSocketPriceStream({ onPriceChange() {}, onResolution() {}, onNewMarket() {}, onStatusChange: (x) => statuses.push(x) });
    s.connect();
    for (let i = 0; i < 12; i++) { sockets.at(-1).onclose?.({ code: 1006 }); vi.advanceTimersByTime(31_000); }
    expect(statuses).toContain('error');
    expect(sockets.length).toBe(11);
  });

  tested('LIV-13', 'a market removed while subscriptions are being sent stays unsubscribed', async () => {
    vi.useFakeTimers();
    const { stream, socket } = openStream();
    stream.subscribe(Array.from({ length: 200 }, (_, i) => `t${i}`)); // sent 50 at a time
    stream.unsubscribe(['t199']);
    await vi.advanceTimersByTimeAsync(2000);
    const lastFor = socket.sent.filter((m) => m.includes('"t199"')).at(-1);
    expect(JSON.parse(lastFor).operation).toBe('unsubscribe');
  });
});

describe('module 6: the price before the first quote', () => {
  // Polymarket sends each token's order book when it is subscribed, best prices last
  const book = (asset, bids, asks) => ({ event_type: 'book', asset_id: asset, timestamp: '1', bids: bids.map((p) => ({ price: String(p), size: '10' })), asks: asks.map((p) => ({ price: String(p), size: '10' })) });

  tested('LIV-21', 'a market shows the current price once it is subscribed, after a reconnect too, before any quote changes', () => {
    vi.useFakeTimers();
    const { mgr, socket, get } = manager([mkt('m', 0.645)]); // the market list is behind
    socket.message(book('m-y', [0.01, 0.62, 0.63], [0.99, 0.65, 0.64])); mgr._batcher._flush();
    expect(get('m').yesPrice).toBeCloseTo(0.635);
    socket.close(); // the price moves while the connection is down
    vi.advanceTimersByTime(1000);
    sockets.at(-1).open();
    expect(sockets.at(-1).ids('subscribe')).toContain('m-y');
    sockets.at(-1).message(book('m-y', [0.40, 0.44], [0.60, 0.46])); mgr._batcher._flush();
    expect(get('m').yesPrice).toBeCloseTo(0.45);
  });
});

describe('module 6: full refresh', () => {
  const crawl = () => { let done; fetchCatalog.mockReturnValue(new Promise((r) => { done = (markets, complete = true) => r({ markets, complete }); })); return (...a) => done(...a); };
  const settle = async (p) => { await p; };

  tested('LIV-14', 'a full refresh does not replace a live price with an older one', async () => {
    const { mgr, socket, get } = manager([mkt('m', 0.5)]);
    const finish = crawl();
    const run = mgr._runTier3();
    socket.message(quote('m-y', 0.79, 0.81)); mgr._batcher._flush(); // moves while the crawl runs
    finish([mkt('m', 0.5), mkt('new', 0.3)]); // the crawl read 50c earlier
    await settle(run);
    expect(get('m').yesPrice).toBeCloseTo(0.8);
  });

  tested('LIV-15', 'a market that resolves during a full refresh stays resolved', async () => {
    const { mgr, socket, get } = manager([mkt('m', 0.6)]);
    const finish = crawl();
    const run = mgr._runTier3();
    socket.message({ event_type: 'market_resolved', winning_asset_id: 'm-n', winning_outcome: 'No', assets_ids: ['m-y', 'm-n'] });
    mgr._batcher._flush();
    expect(get('m')).toMatchObject({ closed: true, yesPrice: 0 });
    finish([mkt('m', 0.6), mkt('new', 0.3)]);
    await settle(run);
    socket.message(quote('m-y', 0.0, 0.01)); mgr._batcher._flush(); // and later quotes cannot correct it
    expect(get('m')).toMatchObject({ closed: true, yesPrice: 0 });
  });

  tested('LIV-16', 'a market discovered during a full refresh is not removed by it', async () => {
    const { mgr, state } = manager([mkt('m', 0.5)]);
    const finish = crawl();
    const run = mgr._runTier3();
    state.markets = [...state.markets, mkt('fresh', 0.4)]; // Tier 2 finds it
    finish([mkt('m', 0.51)]);
    await settle(run);
    expect(state.markets.map((m) => m.id)).toContain('fresh');
  });

  tested('LIV-17', 'a refresh in which only volume, fees or dates changed is applied', async () => {
    const { mgr, get } = manager([mkt('m', 0.5, { daysLeft: 10, volume: 100 })]);
    const finish = crawl();
    const run = mgr._runTier3();
    finish([mkt('m', 0.5, { daysLeft: 9, volume: 900 })]);
    await settle(run);
    expect(get('m')).toMatchObject({ daysLeft: 9, volume: 900 });
  });

  tested('LIV-18', 'an empty catalog is not accepted as a complete refresh', async () => {
    const { mgr, state } = manager(Array.from({ length: 50 }, (_, i) => mkt(`m${i}`, 0.5)));
    const finish = crawl();
    const run = mgr._runTier3();
    finish([], true); // see API-03: HTTP 200 without an events list
    await settle(run);
    expect(state.markets.length).toBe(50);
  });

  tested('LIV-19', 'markets swapped in by a manual refresh get live prices, even if the total barely changes', () => {
    const index = vi.spyOn(RefreshManager.prototype, 'rebuildAssetIndex');
    vi.spyOn(RefreshManager.prototype, 'start').mockImplementation(() => {});
    const set = (tag) => Array.from({ length: 50 }, (_, i) => mkt(`${tag}${i}`, 0.5));
    const props = { setRawMarkets: () => {}, baseRatesRef: { current: null }, refresh: () => {} };
    const { rerender } = renderHook(({ m }) => useAutoRefresh({ ...props, rawMarkets: m }), { initialProps: { m: set('old') } });
    index.mockClear();
    rerender({ m: set('new') });
    expect(index).toHaveBeenCalled();
  });

  tested('LIV-20', 'every resolution names a winner', () => {
    // e.g. a market settled 50/50
    const { mgr, socket, get } = manager([mkt('m', 0.6)]);
    socket.message({ event_type: 'market_resolved', winning_asset_id: null, assets_ids: ['m-y', 'm-n'] });
    mgr._batcher._flush();
    expect(get('m').closed).toBe(true);
  });
});
