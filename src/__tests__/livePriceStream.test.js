/**
 * Live price path: WebSocketPriceStream event parsing and RefreshManager's
 * conversion of per-token quotes into market yes/no prices.
 * Payloads are the documented examples from
 * docs.polymarket.com/market-data/websocket/market-channel.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

// Capture the callbacks RefreshManager hands to the stream, without opening a socket
const wsInstances = [];
vi.mock('../WebSocketPriceStream', async (importOriginal) => {
  const actual = await importOriginal();
  class MockStream {
    constructor(opts) {
      this.opts = opts;
      this.subscribedAssets = new Set();
      this.unsubscribed = [];
      wsInstances.push(this);
    }
    connect() {}
    subscribe(ids) { ids.forEach((id) => this.subscribedAssets.add(id)); }
    unsubscribe(ids) { ids.forEach((id) => this.subscribedAssets.delete(id)); this.unsubscribed.push(...ids); }
  }
  return { ...actual, RealWebSocketPriceStream: actual.WebSocketPriceStream, WebSocketPriceStream: MockStream };
});

const { RealWebSocketPriceStream: WebSocketPriceStream } = await import('../WebSocketPriceStream');
const { RefreshManager } = await import('../RefreshManager');

const YES = '107505882767731489358349912513945399560393482969656700824895970500493757150417';
const NO = '7305630249804085635496399869905769372294302716159034447326228509068694952392';

function makeStream() {
  const onPriceChange = vi.fn();
  const onResolution = vi.fn();
  const onNewMarket = vi.fn();
  const stream = new WebSocketPriceStream({ onPriceChange, onResolution, onNewMarket });
  return { stream, onPriceChange, onResolution, onNewMarket };
}

describe('WebSocketPriceStream — price_change', () => {
  const docExample = {
    event_type: 'price_change',
    market: '0x747dc809fb79e1b05be09c42d6179459a58de2ef3e40f02484a4e1260f741f75',
    price_changes: [{
      asset_id: YES, price: '0.08', size: '33343.4', side: 'BUY',
      hash: '56621a121a47ed9333273e21c83b660cff37ae50', best_bid: '0.08', best_ask: '0.09',
    }],
    timestamp: '1782753357257',
  };

  it('emits the best bid and ask, not the changed book level', () => {
    const { stream, onPriceChange } = makeStream();
    stream._handleMessage(JSON.stringify(docExample));
    expect(onPriceChange).toHaveBeenCalledTimes(1);
    const [assetId, update] = onPriceChange.mock.calls[0];
    expect(assetId).toBe(YES);
    expect(update).toMatchObject({ bestBid: 0.08, bestAsk: 0.09 });
  });

  it('ignores the level price even when it is far from the touch', () => {
    const { stream, onPriceChange } = makeStream();
    const deepLevel = {
      ...docExample,
      price_changes: [{ ...docExample.price_changes[0], price: '0.02', best_bid: '0.64', best_ask: '0.66' }],
    };
    stream._handleMessage(JSON.stringify(deepLevel));
    expect(onPriceChange.mock.calls[0][1]).toMatchObject({ bestBid: 0.64, bestAsk: 0.66 });
  });

  it('skips entries that do not say both, or are crossed', () => {
    const { stream, onPriceChange } = makeStream();
    const entries = [
      { asset_id: YES, price: '0.5', best_bid: null, best_ask: '0.6' },
      { asset_id: YES, price: '0.5', best_bid: '0.4' },
      { asset_id: YES, price: '0.5', best_bid: 'n/a', best_ask: '0.6' },
      { asset_id: YES, price: '0.5', best_bid: '0.7', best_ask: '0.6' }, // crossed
    ];
    stream._handleMessage(JSON.stringify({ event_type: 'price_change', price_changes: entries, timestamp: '1' }));
    expect(onPriceChange).not.toHaveBeenCalled();
  });

  it('a bid of 0 or an ask of 1 says that nobody offers on that side', () => {
    const { stream, onPriceChange } = makeStream();
    const entries = [
      { asset_id: YES, price: '0.5', best_bid: '0', best_ask: '0.6' },
      { asset_id: NO, price: '0.5', best_bid: '0.4', best_ask: '1' },
    ];
    stream._handleMessage(JSON.stringify({ event_type: 'price_change', price_changes: entries, timestamp: '1' }));
    expect(onPriceChange.mock.calls.map(([id, { bestBid, bestAsk }]) => [id, bestBid, bestAsk])).toEqual([[YES, null, 0.6], [NO, 0.4, null]]);
  });
});

describe('WebSocketPriceStream — best_bid_ask', () => {
  it('emits both offers from the documented payload', () => {
    const { stream, onPriceChange } = makeStream();
    stream._handleMessage(JSON.stringify({
      event_type: 'best_bid_ask',
      market: '0x747d',
      asset_id: YES,
      best_bid: '0.08', best_ask: '0.09', spread: '0.01',
      timestamp: '1782753357257',
    }));
    expect(onPriceChange.mock.calls[0][0]).toBe(YES);
    expect(onPriceChange.mock.calls[0][1]).toMatchObject({ bestBid: 0.08, bestAsk: 0.09 });
  });
});

describe('WebSocketPriceStream — market_resolved', () => {
  it('emits the winning asset and outcome from the documented payload', () => {
    const { stream, onResolution } = makeStream();
    stream._handleMessage(JSON.stringify({
      event_type: 'market_resolved',
      id: '123456',
      market: '0x747d',
      assets_ids: [YES, NO],
      winning_asset_id: YES,
      winning_outcome: 'Yes',
      timestamp: '1782753357257',
    }));
    expect(onResolution).toHaveBeenCalledWith(YES, {
      winningOutcome: 'Yes',
      assetIds: [YES, NO],
      timestamp: '1782753357257',
    });
  });

  it('ignores a malformed resolution without winning_asset_id', () => {
    const { stream, onResolution } = makeStream();
    stream._handleMessage(JSON.stringify({ event_type: 'market_resolved', asset_id: YES, price: '1' }));
    expect(onResolution).not.toHaveBeenCalled();
  });
});

describe('RefreshManager — live price mapping', () => {
  function makeManager() {
    const onPriceUpdate = vi.fn();
    const onResolution = vi.fn();
    const mgr = new RefreshManager({ onPriceUpdate, onResolution });
    mgr.rebuildAssetIndex([{ id: 'm1', clobTokenIds: [YES, NO] }]);
    return { mgr, onPriceUpdate, onResolution };
  }

  it('derives NO as 1 − YES from a YES-token quote', () => {
    const { mgr, onPriceUpdate } = makeManager();
    mgr._flushPriceUpdates(new Map([[YES, { bestBid: 0.64, bestAsk: 0.66 }]]));
    const update = onPriceUpdate.mock.calls[0][0].get('m1');
    expect(update.yesPrice).toBeCloseTo(0.65, 10);
    expect(update.noPrice).toBeCloseTo(0.35, 10);
  });

  it('derives YES as 1 − NO from a NO-token quote', () => {
    const { mgr, onPriceUpdate } = makeManager();
    mgr._flushPriceUpdates(new Map([[NO, { bestBid: 0.29, bestAsk: 0.31 }]]));
    const update = onPriceUpdate.mock.calls[0][0].get('m1');
    expect(update.yesPrice).toBeCloseTo(0.70, 10);
    expect(update.noPrice).toBeCloseTo(0.30, 10);
  });

  it('prefers the YES-token quote when both sides update in one batch', () => {
    const { mgr, onPriceUpdate } = makeManager();
    // NO first, then YES — and the reverse order
    const [yes, no] = [[YES, { bestBid: 0.61, bestAsk: 0.63 }], [NO, { bestBid: 0.39, bestAsk: 0.41 }]];
    mgr._flushPriceUpdates(new Map([no, yes]));
    mgr._flushPriceUpdates(new Map([yes, no]));
    for (const [updates] of onPriceUpdate.mock.calls) {
      expect(updates.get('m1')).toEqual({ bestBid: 0.61, bestAsk: 0.63, spread: 0.02, yesPrice: 0.62, noPrice: 0.38 });
    }
  });

  it('settles prices and notifies on resolution', () => {
    const { mgr, onPriceUpdate, onResolution } = makeManager();
    mgr._startWebSocket();
    const stream = wsInstances.at(-1);
    stream.opts.onResolution(NO, { winningOutcome: 'No', assetIds: [YES, NO] });

    expect(onPriceUpdate.mock.calls[0][0].get('m1')).toEqual({ yesPrice: 0, noPrice: 1 });
    expect(onResolution).toHaveBeenCalledWith('m1', 'NO');
  });
});

describe('WebSocketPriceStream — trade prints and heartbeat', () => {
  it('last_trade_price is no offer', () => {
    const { stream, onPriceChange } = makeStream();
    stream._handleMessage(JSON.stringify({ event_type: 'last_trade_price', asset_id: YES, price: '0.42', size: '10', side: 'BUY' }));
    expect(onPriceChange).not.toHaveBeenCalled();
  });

  it('handles PONG while paused (tab hidden) so the pong timeout is cleared', () => {
    const { stream } = makeStream();
    stream._pongTimer = setTimeout(() => {}, 10_000);
    stream.pause();
    stream._handleMessage('PONG');
    expect(stream._pongTimer).toBeNull();
    clearTimeout(stream._pauseDisconnectTimer);
  });

  describe('a connection that stops answering', () => {
    const sockets = [];
    // Like Chromium with a dead server: close() does not fire onclose for a minute
    class SilentSocket {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2;
      constructor() { this.readyState = 1; this.sent = []; sockets.push(this); }
      send(m) { this.sent.push(m); }
      close() { this.readyState = 2; setTimeout(() => this.onclose?.({ code: 1006, reason: '' }), 60_000); }
    }
    const start = () => {
      sockets.length = 0;
      vi.useFakeTimers();
      vi.stubGlobal('WebSocket', SilentSocket);
      for (const m of ['log', 'warn']) vi.spyOn(console, m).mockImplementation(() => {});
      const statuses = [];
      const stream = new WebSocketPriceStream({ onPriceChange() {}, onResolution() {}, onNewMarket() {}, onStatusChange: (s) => statuses.push(s) });
      stream.connect();
      sockets[0].onopen();
      return { stream, statuses };
    };
    afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

    it('is reported and replaced about 20 seconds after the last answer', () => {
      const { stream, statuses } = start();
      vi.advanceTimersByTime(20_000);
      expect(statuses).toEqual(['connecting', 'connected', 'disconnected']);
      vi.advanceTimersByTime(2_000);
      expect(sockets).toHaveLength(2);
      sockets[1].onopen();
      vi.advanceTimersByTime(9_000); // before the replacement's first PING
      expect(stream.status).toBe('connected');
      stream.disconnect();
    });

    it('a connection that answers every PING stays open', () => {
      const { stream, statuses } = start();
      for (let i = 0; i < 60; i++) { vi.advanceTimersByTime(10_000); stream._handleMessage('PONG'); }
      expect(statuses).toEqual(['connecting', 'connected']);
      expect(sockets).toHaveLength(1);
      stream.disconnect();
    });
  });

  it('still drops price events while paused', () => {
    const { stream, onPriceChange } = makeStream();
    stream.pause();
    stream._handleMessage(JSON.stringify({ event_type: 'best_bid_ask', asset_id: YES, best_bid: '0.4', best_ask: '0.5' }));
    expect(onPriceChange).not.toHaveBeenCalled();
    clearTimeout(stream._pauseDisconnectTimer);
  });
});

describe('RefreshManager — resolution ordering and background fetches', () => {
  async function managerWithBatcher() {
    const { PriceUpdateBatcher } = await import('../PriceUpdateBatcher');
    const onPriceUpdate = vi.fn();
    const mgr = new RefreshManager({ onPriceUpdate, onResolution: vi.fn() });
    mgr.rebuildAssetIndex([{ id: 'm1', clobTokenIds: [YES, NO] }]);
    mgr._batcher = new PriceUpdateBatcher((b) => mgr._flushPriceUpdates(b)); // not started: flush manually
    mgr._startWebSocket();
    return { mgr, onPriceUpdate, stream: wsInstances.at(-1) };
  }

  it('settlement replaces a quote already queued in the batcher', async () => {
    const { mgr, onPriceUpdate, stream } = await managerWithBatcher();
    stream.opts.onPriceChange(YES, { bestBid: 0.96, bestAsk: 0.98 });            // queued pre-resolution quote
    stream.opts.onResolution(YES, { winningOutcome: 'Yes', assetIds: [YES, NO] });
    mgr._batcher._flush();
    expect(onPriceUpdate).toHaveBeenCalledTimes(1);
    expect(onPriceUpdate.mock.calls[0][0].get('m1')).toEqual({ yesPrice: 1, noPrice: 0 });
  });

  it('ignores quotes for resolved assets', async () => {
    const { mgr, onPriceUpdate, stream } = await managerWithBatcher();
    stream.opts.onResolution(YES, { winningOutcome: 'Yes', assetIds: [YES, NO] });
    mgr._batcher._flush();
    stream.opts.onPriceChange(YES, { bestBid: 0.49, bestAsk: 0.51 });
    stream.opts.onPriceChange(NO, { bestBid: 0.49, bestAsk: 0.51 });
    mgr._batcher._flush();
    expect(onPriceUpdate).toHaveBeenCalledTimes(1);
  });

  it('background fetches carry a signal that stop() aborts', () => {
    const fetchSpy = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchSpy);
    const mgr = new RefreshManager({});
    mgr._bgController = new AbortController();
    mgr._bgFetch('/gamma-api/events?limit=1');
    const { signal } = fetchSpy.mock.calls[0][1];
    expect(signal.aborted).toBe(false);
    mgr._bgController.abort();
    expect(signal.aborted).toBe(true);
    vi.unstubAllGlobals();
  });

  it('background fetches time out even without a stop()', () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchSpy);
    new RefreshManager({})._bgFetch('/gamma-api/events?limit=1');
    const { signal } = fetchSpy.mock.calls[0][1];
    vi.advanceTimersByTime(10_001);
    expect(signal.aborted).toBe(true);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});

describe('RefreshManager — asset index rebuild', () => {
  it('unsubscribes assets that dropped out of the catalog', () => {
    const mgr = new RefreshManager({});
    mgr.rebuildAssetIndex([{ id: 'm1', clobTokenIds: [YES, NO] }, { id: 'm2', clobTokenIds: ['y2', 'n2'] }]);
    mgr._startWebSocket();
    const stream = wsInstances.at(-1);
    expect([...stream.subscribedAssets].sort()).toEqual([NO, YES, 'n2', 'y2'].sort());

    // Tier 3 refresh: m1 resolved and was removed, m3 is new
    mgr.rebuildAssetIndex([{ id: 'm2', clobTokenIds: ['y2', 'n2'] }, { id: 'm3', clobTokenIds: ['y3', 'n3'] }]);
    expect(stream.unsubscribed.sort()).toEqual([NO, YES].sort());
    expect([...stream.subscribedAssets].sort()).toEqual(['n2', 'n3', 'y2', 'y3']);
  });

  it('keeps WS subscriptions in sync while on the polling fallback (queued for reconnect)', () => {
    const mgr = new RefreshManager({});
    mgr.rebuildAssetIndex([{ id: 'm1', clobTokenIds: [YES, NO] }]);
    mgr._startWebSocket();
    const stream = wsInstances.at(-1);
    mgr._usePolling = true; // WS gave up; polling took over
    mgr.rebuildAssetIndex([{ id: 'm3', clobTokenIds: ['y3', 'n3'] }]);
    // Previously skipped while polling, so m3 had no live prices after the WS came back
    expect([...stream.subscribedAssets].sort()).toEqual(['n3', 'y3']);
    expect(stream.unsubscribed.sort()).toEqual([NO, YES].sort());
  });

  it('frees WS capacity: dropped assets are removed before new ones subscribe', () => {
    const mgr = new RefreshManager({});
    mgr.rebuildAssetIndex([{ id: 'm1', clobTokenIds: [YES, NO] }]);
    mgr._startWebSocket();
    const stream = wsInstances.at(-1);
    const order = [];
    const unsub = stream.unsubscribe.bind(stream);
    const sub = stream.subscribe.bind(stream);
    stream.unsubscribe = (ids) => { order.push('unsubscribe'); unsub(ids); };
    stream.subscribe = (ids) => { order.push('subscribe'); sub(ids); };
    mgr.rebuildAssetIndex([{ id: 'm3', clobTokenIds: ['y3', 'n3'] }]);
    expect(order).toEqual(['unsubscribe', 'subscribe']);
  });
});

describe('RefreshManager — Tier 2 discovery respects the catalog floor', () => {
  it('requests volume_min (the param /events honours) and keeps every market of qualifying events', async () => {
    const { CATALOG_MIN_VOLUME } = await import('../engineConfig');
    const event = {
      id: 'evt-new', slug: 'new-event', active: true,
      markets: [
        { id: 'keep', question: 'Keep?', volume: String(CATALOG_MIN_VOLUME + 1), outcomePrices: '["0.5","0.5"]', clobTokenIds: '["k1","k2"]' },
        { id: 'drop', question: 'Drop?', volume: '50', outcomePrices: '["0.5","0.5"]', clobTokenIds: '["d1","d2"]' },
      ],
    };
    const urls = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      urls.push(url);
      return new Response(JSON.stringify(urls.length === 1 ? [event] : []), { status: 200 });
    }));
    const onNewMarkets = vi.fn();
    const mgr = new RefreshManager({ onNewMarkets, getCurrentMarkets: () => [] });
    mgr._enabled = true;
    await mgr._runTier2();
    expect(urls[0]).toContain(`volume_min=${CATALOG_MIN_VOLUME}`);
    expect(urls[0]).not.toContain('volume_num_min');
    // Event-level floor: low-volume markets in a qualifying event are kept
    expect(onNewMarkets.mock.calls[0][0].map((m) => m.id)).toEqual(['keep', 'drop']);
    vi.unstubAllGlobals();
  });
});
