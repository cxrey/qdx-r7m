// @vitest-environment jsdom
/**
 * A price from the live stream is newer than one from a downloaded chart
 * history or market list, so neither may replace it. Without a live price
 * they still can.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import { WebSocketPriceStream } from '../WebSocketPriceStream';

let socket;
class FakeSocket {
  static OPEN = 1;
  constructor() { this.readyState = 0; socket = this; }
  open() { this.readyState = 1; this.onopen?.(); }
  sent = [];
  send(m) { this.sent.push(m); }
  close() { this.readyState = 3; this.onclose?.({ code: 1006, reason: '' }); }
  quote(asset, bid, ask) { this.onmessage?.({ data: JSON.stringify({ event_type: 'best_bid_ask', asset_id: asset, best_bid: String(bid), best_ask: String(ask) }) }); vi.advanceTimersByTime(200); }
}
const mkt = (id, yesPrice) => ({ id, question: `${id}?`, yesPrice, noPrice: 1 - yesPrice, clobTokenIds: [`${id}-y`, `${id}-n`] });

function hook(refresh = () => {}) {
  const markets = [mkt('a', 0.5), mkt('b', 0.5)];
  const { result } = renderHook(() => useAutoRefresh({ rawMarkets: markets, setRawMarkets: () => {}, baseRatesRef: { current: null }, refresh }));
  act(() => socket.open());
  // What App's price tick would apply next
  const pending = () => { const p = result.current.pendingPriceUpdatesRef.current; result.current.pendingPriceUpdatesRef.current = new Map(); return Object.fromEntries([...p].map(([id, u]) => [id, u.yesPrice])); };
  return { result, pending };
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('Worker', class { postMessage() {} terminate() {} });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')));
  for (const m of ['log', 'warn', 'error', 'debug']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a downloaded price never replaces a live one', () => {
  it('chart history: ignored for a market with a live price, used for one without', () => {
    const { result, pending } = hook();
    act(() => socket.quote('a-y', 0.19, 0.20));
    expect(pending()).toEqual({ a: 0.195 });
    act(() => { result.current.handleHistoryPrice('a', 0.325, 0.675); result.current.handleHistoryPrice('b', 0.4, 0.6); });
    expect(pending()).toEqual({ b: 0.4 });
  });

  it('chart history: used again once the connection is lost', () => {
    const { result, pending } = hook();
    act(() => socket.quote('a-y', 0.19, 0.20)); pending();
    act(() => socket.close());
    act(() => result.current.handleHistoryPrice('a', 0.325, 0.675));
    expect(pending()).toEqual({ a: 0.325 });
  });

  it('Refresh button: live prices are put back after the market list is reloaded', async () => {
    let loaded; const { result, pending } = hook(() => new Promise((r) => { loaded = r; }));
    act(() => socket.quote('a-y', 0.04, 0.041)); pending();
    act(() => { result.current.handleManualRefresh(); });
    expect(pending()).toEqual({});
    await act(async () => loaded()); // the list, with its older 3.5c, is on screen now
    expect(pending()).toEqual({ a: 0.0405 });
  });

  it('prices from before the tab was hidden are not live any more', async () => {
    let loaded; const { result, pending } = hook(() => new Promise((r) => { loaded = r; }));
    act(() => socket.quote('a-y', 0.19, 0.20)); pending();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    act(() => { result.current.handleManualRefresh(); });
    await act(async () => loaded());
    expect(pending()).toEqual({});
  });
});

it('the prices of all 10,000 tokens are requested within 7 seconds of connecting', async () => {
  const stream = new WebSocketPriceStream({ onPriceChange() {}, onResolution() {}, onNewMarket() {} });
  stream.connect(); socket.open();
  stream.subscribe(Array.from({ length: 10_000 }, (_, i) => `t${i}`));
  await vi.advanceTimersByTimeAsync(7000);
  expect(socket.sent.flatMap((m) => JSON.parse(m).assets_ids ?? [])).toHaveLength(10_000);
  stream.disconnect();
});
