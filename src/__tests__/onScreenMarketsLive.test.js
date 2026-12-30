// @vitest-environment jsdom
/**
 * Every market on screen gets live prices: also one beyond the 5,000 the
 * stream is subscribed to, and one opened from a link that is not in the list.
 * The real App and stream, with a fake socket and market list.
 */
import { createElement as h, useState } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, fireEvent, cleanup, screen } from '@testing-library/react';

const ctl = vi.hoisted(() => ({ markets: [], linked: null, baseRatesRef: { current: null }, refresh: () => {} }));
vi.mock('../api', async (original) => ({ ...(await original()), fetchOrderBook: vi.fn(async () => null), fetchPriceHistory: vi.fn(async () => null), fetchMarketBySlug: vi.fn(async () => ({ markets: [ctl.linked] })) }));
vi.mock('../dataApi', async (original) => ({ ...(await original()), dataApiGet: vi.fn(async () => ({ ok: true, hasMore: false, rows: [] })) }));
vi.mock('../TradeFlowEngine', async (original) => ({
  ...(await original()), fetchMarketTrades: vi.fn(async () => null), fetchLeaderboard: vi.fn(async () => null), fetchTopHolders: vi.fn(async () => null),
}));
vi.mock('../hooks/useMarkets', () => ({
  useMarkets: () => {
    const [rawMarkets, setRawMarkets] = useState(ctl.markets);
    return { rawMarkets, setRawMarkets, loading: false, error: null, progress: 0, lastFetch: null, baseRatesLoading: false, gammaRateLimited: false, refresh: ctl.refresh, baseRatesRef: ctl.baseRatesRef };
  },
}));
vi.mock('recharts', () => Object.fromEntries(['AreaChart', 'Area', 'XAxis', 'YAxis', 'Tooltip', 'ResponsiveContainer', 'ReferenceLine', 'CartesianGrid'].map((n) => [n, () => null])));

import App from '../App';
import { processMarket } from '../processMarket';
import { RefreshManager } from '../RefreshManager';
import { makeMarket } from './helpers/marketFixtures';

let socket;
class FakeSocket {
  static OPEN = 1;
  constructor() { this.readyState = 0; this.sent = []; socket = this; }
  open() { this.readyState = 1; this.onopen?.(); }
  send(m) { if (m !== 'PING') this.sent.push(JSON.parse(m)); }
  close() { this.readyState = 3; this.onclose?.({ code: 1006, reason: '' }); }
  book(asset, bid, ask) { this.onmessage?.({ data: JSON.stringify({ event_type: 'book', asset_id: asset, bids: [{ price: String(bid), size: '1' }], asks: [{ price: String(ask), size: '1' }] }) }); }
  /** The assets the server would be sending prices for. */
  get live() { const s = new Set(); for (const m of this.sent) for (const id of m.assets_ids ?? []) { if (m.operation === 'subscribe') s.add(id); if (m.operation === 'unsubscribe') s.delete(id); } return s; }
}
const raw = (id, over = {}) => makeMarket({ id, question: `Will ${id} win?`, slug: `will-${id.toLowerCase()}-win`, clobTokenIds: JSON.stringify([`${id}-yes`, `${id}-no`]), outcomePrices: JSON.stringify(['0.5', '0.5']), volume: 50000, ...over });
const plain = processMarket(raw('X'));
const make = (id) => ({ ...plain, id, question: `Will ${id} win?`, slug: `will-${id.toLowerCase()}-win`, clobTokenIds: [`${id}-yes`, `${id}-no`] });
const wait = (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** Up to 5 seconds for `check`; the simulated page draws slowly. */
const until = async (check) => { for (let i = 0; i < 50 && !check(); i++) await wait(100); expect(check()).toBe(true); };
const price = (id) => row(id)?.firstElementChild.children[1].textContent;
const row = (id) => screen.queryByText(`Will ${id} win?`, { selector: 'a' })?.closest('.market-row');
const search = () => screen.getByPlaceholderText(/Search markets/);

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('Worker', class { postMessage() {} terminate() {} });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')));
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb) { this.cb = cb; }
    observe(target) { this.cb([{ target, contentRect: { width: 1200, height: 800 }, borderBoxSize: [{ blockSize: 44, inlineSize: 1200 }] }], this); }
    unobserve() {} disconnect() {}
  });
  for (const m of ['log', 'warn', 'error', 'debug', 'info']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a short list gets live prices', () => {
  it('a search for a market beyond the first 5,000', async () => {
    ctl.markets = Array.from({ length: 5010 }, (_, i) => make(`M${i}`));
    render(h(App)); act(() => socket.open());
    for (let i = 0; i < 3 && socket.live.size < 10_000; i++) await wait(4000); // sent in parts, 7 s in all
    expect(socket.live.size).toBe(10_000);
    expect(socket.live.has('M5005-yes')).toBe(false);
    fireEvent.change(search(), { target: { value: 'M5005' } });
    await until(() => price('M5005') === '50.0¢');
    await until(() => socket.live.has('M5005-yes'));
    act(() => socket.book('M5005-yes', 0.61, 0.63));
    await until(() => price('M5005') === '62.0¢');
    // Off the screen it gives its place up; the first 5,000 keep theirs
    fireEvent.change(search(), { target: { value: 'M4999' } });
    await until(() => price('M4999') === '50.0¢');
    await until(() => !socket.live.has('M5005-yes'));
    expect(socket.live.size).toBe(10_000);
  }, 30_000);

  it('a market you hold beyond the first 5,000, whichever tab is open', async () => {
    localStorage.setItem('polymarket-portfolio-manual', JSON.stringify([{ marketId: 'M5007', side: 'YES', size: 100, entryPrice: 0.4, addedAt: 1 }]));
    ctl.markets = Array.from({ length: 5010 }, (_, i) => make(`M${i}`));
    render(h(App)); act(() => socket.open());
    for (let i = 0; i < 3 && !socket.live.has('M5007-yes'); i++) await wait(4000); // sent in parts, 7 s in all
    expect(socket.live.has('M5007-yes')).toBe(true);
    fireEvent.change(search(), { target: { value: 'M5005' } }); // other markets come on screen
    await until(() => socket.live.has('M5005-yes'));
    expect(socket.live.has('M5007-yes')).toBe(true);
    fireEvent.click(screen.getByText('Portfolio', { selector: 'button' }));
    await wait(500);
    act(() => socket.book('M5007-yes', 0.61, 0.63));
    await until(() => document.body.textContent.includes('62.0¢'));
  }, 30_000);

  it('a pasted link to a market that is not in the list', async () => {
    ctl.markets = [make('Alice')]; ctl.linked = raw('Linked');
    render(h(App)); act(() => socket.open());
    fireEvent.paste(search(), { clipboardData: { getData: () => 'https://polymarket.com/event/will-linked-win' } });
    await until(() => price('Linked') === '50.0¢');
    await until(() => socket.live.has('Linked-yes'));
    act(() => socket.book('Linked-yes', 0.61, 0.63));
    await until(() => price('Linked') === '62.0¢');
  }, 15_000);
});

describe('the markets on screen and the rest of the list', () => {
  const manager = (markets) => {
    const mgr = new RefreshManager({ getCurrentMarkets: () => markets, onPriceUpdate() {}, onPriceStale() {} });
    mgr._enabled = true; mgr._startWebSocket(); return mgr;
  };

  it('the first 5,000 stay live after they were on screen, whichever came first', async () => {
    const markets = Array.from({ length: 5010 }, (_, i) => make(`M${i}`));
    const mgr = manager(markets);
    mgr.watchMarkets(markets.slice(0, 3)); // the table can be drawn before the list is subscribed
    mgr.rebuildAssetIndex(markets);
    mgr.watchMarkets(markets.slice(5005, 5008));
    expect(mgr._ws.subscribedCount).toBe(10_006);
    mgr.watchMarkets([]);
    expect(mgr._ws.subscribedCount).toBe(10_000);
    expect(mgr._ws.subscribedAssets.has('M0-yes')).toBe(true);
  });

  it('a market that left the screen no longer has its old live price put back over a newer download', () => {
    const markets = Array.from({ length: 5010 }, (_, i) => make(`M${i}`));
    const mgr = manager(markets);
    mgr.rebuildAssetIndex(markets);
    act(() => socket.open());
    mgr.watchMarkets([markets[5005]]);
    const quote = () => mgr._flushPriceUpdates(new Map([['M5005-yes', { price: 0.62, bestBid: 0.61, bestAsk: 0.63 }]]));
    quote();
    const isLive = () => mgr._livePrices.has('M5005');
    expect(isLive()).toBe(true);
    mgr.watchMarkets([markets[1]]);
    expect(isLive()).toBe(false);
    quote(); // a quote that was still on its way
    expect(isLive()).toBe(false);
  });

  it('a market opened from a link stays live when the list is refreshed or the connection returns', () => {
    const mgr = manager([make('Alice')]);
    mgr.rebuildAssetIndex([make('Alice')]);
    act(() => socket.open());
    mgr.watchMarkets([make('Linked')]);
    mgr.rebuildAssetIndex([make('Alice'), make('Bob')]);
    expect(socket.live.has('Linked-yes')).toBe(true);
    mgr._ws._ws.close(); mgr._ws.connect(); act(() => socket.open());
    expect(socket.live.has('Linked-yes')).toBe(true);
  });
});
