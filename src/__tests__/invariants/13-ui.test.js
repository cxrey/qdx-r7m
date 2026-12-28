// @vitest-environment jsdom
/**
 * Invariant audit, module 13: app shell and market views. See INVARIANTS.md.
 */
import { createElement as h } from 'react';
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, fireEvent, cleanup, screen, within } from '@testing-library/react';
import { broken, tested, given, rng } from '../helpers/invariant';

const { fetchOrderBook, fetchPriceHistory } = vi.hoisted(() => ({ fetchOrderBook: vi.fn(), fetchPriceHistory: vi.fn() }));
vi.mock('../../api', async (original) => ({ ...(await original()), fetchOrderBook, fetchPriceHistory }));
vi.mock('../../TradeFlowEngine', async (original) => ({
  ...(await original()), fetchMarketTrades: vi.fn(async () => null), fetchLeaderboard: vi.fn(async () => null), fetchTopHolders: vi.fn(async () => null),
}));
vi.mock('recharts', () => Object.fromEntries(['AreaChart', 'Area', 'XAxis', 'YAxis', 'Tooltip', 'ResponsiveContainer', 'ReferenceLine', 'CartesianGrid', 'BarChart', 'Bar', 'LineChart', 'Line', 'Cell'].map((n) => [n, () => null])));

import ResultsTable from '../../components/ResultsTable';
import MarketRow from '../../components/MarketRow';
import MarketDetailPanel from '../../components/MarketDetailPanel';
import OrderBookTable from '../../components/OrderBookTable';
import ErrorBoundary from '../../components/ErrorBoundary';
import { PortfolioProvider } from '../../contexts/PortfolioContext';
import { DEFAULT_FILTERS } from '../../filterDefaults';
import { processMarket } from '../../processMarket';
import { makeMarket } from '../helpers/marketFixtures';

const noLookup = { isLookupActive: false, fetchedMarkets: [], foundInLoadedId: null, lookupLoading: false };
const make = (id, yes = 0.5, over = {}) => processMarket(makeMarket({
  id, question: `Will ${id} win?`, clobTokenIds: [`${id}-yes`, `${id}-no`], outcomePrices: JSON.stringify([yes, 1 - yes]), ...over,
}));
const context = (addManualPosition = () => {}) => ({ hasPortfolio: false, isMarketHeld: () => false, getHeldPosition: () => null, addManualPosition });

let history = 0;
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb) { this.cb = cb; }
    observe(target) { const r = { width: 1200, height: 800 }; this.cb([{ target, contentRect: r, borderBoxSize: [{ blockSize: 44, inlineSize: 1200 }] }], this); }
    unobserve() {} disconnect() {}
  });
  fetchOrderBook.mockReset().mockResolvedValue({ bids: [{ price: '0.49', size: '1000' }], asks: [{ price: '0.51', size: '1000' }] });
  fetchPriceHistory.mockReset().mockResolvedValue(null);
  for (const m of ['log', 'warn', 'error', 'debug']) vi.spyOn(console, m).mockImplementation(() => {});
  history++;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function table(props, add) {
  const el = (p) => h(PortfolioProvider, { value: context(add), details: null }, h(ResultsTable, { lookupState: noLookup, filters: DEFAULT_FILTERS, leaderboardReady: false, priceFlashes: {}, onLivePriceUpdate: () => {}, ...p }));
  const view = render(el(props));
  return { ...view, update: (p) => view.rerender(el({ ...props, ...p })) };
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const rowOf = (title) => screen.getByText(title, { selector: 'a' }).closest('.market-row');

describe('module 13: rows and panels belong to one market', () => {
  broken('UI-01', 'the position added is for the market whose "+" was clicked, at the price that was shown', async () => {
    const add = vi.fn(); const [a, b] = [make('Alice', 0.8), make('Bob', 0.2)];
    const t = table({ markets: [a, b] }, add);
    await settle();
    fireEvent.click(within(rowOf('Will Alice win?')).getByTitle('Add to portfolio'));
    given(screen.getByText('Entry Price (cents)').nextSibling.value === '80.0', 'the form is filled in for Alice');
    t.update({ markets: [b, a] }); // a price tick re-sorts the table
    fireEvent.click(screen.getByText('Add'));
    given(add.mock.calls.length === 1, 'a position was added');
    const { marketId, entryPrice } = add.mock.calls[0][0];
    expect({ marketId, entryPrice }).toEqual({ marketId: 'Alice', entryPrice: 0.8 });
  });

  broken('UI-02', 'the open market keeps its settings when its row moves', async () => {
    const [a, b] = [make('Alice', 0.8), make('Bob', 0.2)];
    const t = table({ markets: [a, b] });
    await settle();
    fireEvent.click(rowOf('Will Alice win?').firstChild);
    await settle();
    fireEvent.click(await screen.findByText('7D'));
    given(screen.getByText('7D').className.includes('text-white'), '7D is selected');
    t.update({ markets: [b, a] });
    await settle();
    expect((await screen.findByText('7D')).className).toContain('text-white');
  });

  tested('UI-03', 'a second pasted link opens a fresh panel, not the first market\'s', async () => {
    const [a, b] = [make('Alice', 0.8), make('Bob', 0.2)];
    const found = (m) => ({ markets: [m], lookupState: { isLookupActive: true, fetchedMarkets: [m], foundInLoadedId: null, lookupLoading: false } });
    const t = table(found(a));
    await settle();
    const slider = () => document.querySelector('input[type="range"][min="1"][max="99"]');
    await screen.findByText('Position Sizer (Kelly)', {}, { timeout: 5000 });
    if (!slider()) fireEvent.click(screen.getByText('Position Sizer (Kelly)'));
    given(slider(), 'the sizer is open');
    fireEvent.change(slider(), { target: { value: '95' } });
    given(slider().value === '95', 'the estimate for Alice is 95%');
    t.update(found(b));
    await settle();
    given(screen.getAllByText('Will Bob win?').length === 2, 'the row and the open panel show Bob');
    if (!slider()) fireEvent.click(await screen.findByText('Position Sizer (Kelly)'));
    expect(slider().value).not.toBe('95');
  });

  broken('UI-04', 'filters with the same content do not close the open market', async () => {
    const t = table({ markets: [make('Alice')] });
    await settle();
    fireEvent.click(rowOf('Will Alice win?').firstChild);
    await settle();
    given(await screen.findByText('Market Depth'), 'the panel is open');
    t.update({ filters: { ...DEFAULT_FILTERS } });
    await settle();
    expect(screen.queryByText('Market Depth')).not.toBeNull();
  });

  broken('UI-05', 'a price flash stays with the market whose price moved', () => {
    const [a, b] = [make('Alice', 0.8), make('Bob', 0.7)];
    const row = (market, priceFlash) => h(PortfolioProvider, { value: context(), details: null }, h(MarketRow, { market, priceFlash, expanded: false, onToggle: () => {}, filters: {} }));
    const { container, rerender } = render(row(a, 'up:1'));
    given(container.querySelector('.price-flash-up'), 'Alice flashes');
    rerender(row(b, null));
    expect(container.querySelector('.price-flash-up')).toBeNull();
  });

  broken('UI-06', 'a row shows every new value after a refresh', () => {
    const a = make('Alice', 0.9);
    const row = (market) => h(PortfolioProvider, { value: context(), details: null }, h(MarketRow, { market, expanded: false, onToggle: () => {}, filters: {} }));
    const changes = {
      spread: { spread: 0.08 }, 'end date': { endDateIso: new Date(Date.now() + 40 * 86400000).toISOString(), endDate: '2027-02-06' },
      fee: { feeFree: false, effectiveTakerFee: 0.031 }, link: { slug: 'new-slug' }, 'edge after fees': { flb: { ...a.flb, netEdgeTaker: 0.123, spreadKillsEdge: false } },
    };
    const stale = [];
    for (const [name, change] of Object.entries(changes)) {
      const next = { ...a, ...change };
      const live = render(row(a)); live.rerender(row(next)); const got = live.container.innerHTML; live.unmount();
      const fresh = render(row(next)); const want = fresh.container.innerHTML; fresh.unmount();
      if (got !== want) stale.push(name);
    }
    expect(stale).toEqual([]);
  });
});

describe('module 13: the market panel', () => {
  const panel = (market, props = {}) => render(h(PortfolioProvider, { value: context(), details: null }, h(MarketDetailPanel, { market, ...props })));

  broken('UI-07', 'opening a market never replaces a newer price with an older one', async () => {
    const push = vi.fn(); const id = `Hist${history}`;
    fetchPriceHistory.mockResolvedValue({ history: [{ t: 1, p: 0.5 }] });
    const first = panel(make(id, 0.5), { onLivePriceUpdate: push });
    await settle(); first.unmount();
    given(push.mock.calls.length > 0, 'the history price is pushed to the table');
    push.mockClear();
    panel(make(id, 0.7), { onLivePriceUpdate: push }); // the live stream has since moved it to 70c
    await settle();
    expect(push.mock.calls.map((c) => c[1])).not.toContain(0.5);
  });

  broken('UI-08', 'the share price in the panel follows live prices', async () => {
    const id = `Live${history}`;
    fetchPriceHistory.mockResolvedValue({ history: [{ t: 1, p: 0.5 }] });
    const el = (m) => h(PortfolioProvider, { value: context(), details: null }, h(MarketDetailPanel, { market: m }));
    const { rerender } = render(el(make(id, 0.5)));
    await settle();
    rerender(el(make(id, 0.7)));
    expect(screen.getByText('Share Price').parentElement.textContent).toContain('Yes70.0¢');
  });

  broken('UI-09', 'a fault in one card leaves the rest of the table on screen', async () => {
    const bad = { ...make('Alice'), theta: {} }; // makes one card throw
    render(h(ErrorBoundary, { name: 'ResultsTable' }, h(PortfolioProvider, { value: context(), details: null },
      h(ResultsTable, { markets: [bad, make('Bob')], lookupState: noLookup, filters: DEFAULT_FILTERS, priceFlashes: {} }))));
    await settle();
    given(screen.queryByText('Will Bob win?'), 'both rows are shown');
    fireEvent.click(rowOf('Will Alice win?').firstChild);
    await settle(); await settle();
    expect(screen.queryByText('Will Bob win?')).not.toBeNull();
  });

  tested('UI-10', 'no odd market from the API crashes the panel (1,000 random markets with missing or strange fields)', async () => {
    const r = rng(10); const pick = (...xs) => xs[Math.floor(r() * xs.length)];
    const failed = [];
    for (let i = 0; i < 1000; i++) {
      const raw = makeMarket({
        id: `odd${i}`, outcomePrices: pick(null, '[]', '["0","1"]', '["0.5","0.5"]', '["1","0"]', undefined, '["abc","0"]'),
        volume: pick(null, 0, '123.4', 1e12, undefined, 'x'), volume24hr: pick(null, 0, 5, undefined), endDate: pick(null, 'soon', '1999-01-01', '2099-01-01T00:00:00Z', undefined),
        description: pick(null, undefined, '', 'at least 3 of 5 conditions and either A or B within 2 weeks', 'x'.repeat(5000)), spread: pick(null, undefined, 0, 0.5, '0.02'),
        clobTokenIds: pick(null, '[]', '["a"]', '["a","b"]'), slug: pick(null, undefined, 'a/b?c'), feesEnabled: pick(true, false, undefined), createdAt: pick(null, undefined, 'x'),
      });
      const market = processMarket(raw);
      if (!market) continue;
      try { panel(market); cleanup(); } catch (e) { failed.push(`${e.message}`); cleanup(); }
    }
    expect([...new Set(failed)]).toEqual([]);
  }, 180_000);

  tested('UI-11', 'the order book table lists the best prices first, whatever order they arrive in (500 random books)', () => {
    const r = rng(11);
    for (let i = 0; i < 500; i++) {
      const mid = 20 + Math.floor(r() * 60);
      const side = (from, dir) => Array.from({ length: 1 + Math.floor(r() * 20) }, (_, k) => ({ price: String((from + dir * k) / 100), size: String(1 + Math.floor(r() * 900)) })).sort(() => r() - 0.5);
      const bids = side(mid - 1, -1).filter((b) => b.price > 0); const asks = side(mid + 1, 1).filter((a) => a.price < 1);
      const { container } = render(h(OrderBookTable, { bids, asks }));
      const prices = (color) => [...container.querySelectorAll('.relative')].filter((e) => e.style.color === color).map((e) => parseFloat(e.textContent));
      const [bidP, askP] = [prices('rgb(0, 212, 170)'), prices('rgb(255, 77, 106)')];
      expect(bidP[0]).toBe(mid - 1); expect(askP.at(-1)).toBe(mid + 1);
      expect(container.textContent).toContain('Spread: 2.0¢');
      cleanup();
    }
  });
});

describe('module 13: search box', () => {
  broken('UI-12', 'pasting adds to the text already in the search box', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')));
    vi.stubGlobal('WebSocket', class { constructor() { this.readyState = 0; } close() {} send() {} addEventListener() {} removeEventListener() {} });
    const { default: App } = await import('../../App');
    render(h(App));
    const box = screen.getByPlaceholderText(/Search markets/);
    fireEvent.change(box, { target: { value: 'trump ' } });
    box.setSelectionRange(6, 6);
    fireEvent.paste(box, { clipboardData: { getData: () => 'tariffs' } });
    expect(box.value).toBe('trump tariffs');
  });
});
