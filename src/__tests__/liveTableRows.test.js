// @vitest-environment jsdom
// The table as App uses it: between two price moves only `markets` (and the
// flashes) change, every callback keeps its identity. react-window redraws a
// row only when a row prop changes, so the new prices must be one.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement as h } from 'react';
import { render, screen, act, fireEvent, cleanup } from '@testing-library/react';

const { fetchOrderBook, fetchPriceHistory } = vi.hoisted(() => ({ fetchOrderBook: vi.fn(), fetchPriceHistory: vi.fn() }));
vi.mock('../api', async (original) => ({ ...(await original()), fetchOrderBook, fetchPriceHistory }));
vi.mock('../TradeFlowEngine', async (original) => ({
  ...(await original()), fetchMarketTrades: vi.fn(async () => null), fetchLeaderboard: vi.fn(async () => null), fetchTopHolders: vi.fn(async () => null),
}));
vi.mock('recharts', () => Object.fromEntries(['AreaChart', 'Area', 'XAxis', 'YAxis', 'Tooltip', 'ResponsiveContainer', 'ReferenceLine', 'CartesianGrid', 'BarChart', 'Bar', 'LineChart', 'Line', 'Cell'].map((n) => [n, () => null])));

import ResultsTable from '../components/ResultsTable';
import { PortfolioProvider } from '../contexts/PortfolioContext';
import { DEFAULT_FILTERS } from '../filterDefaults';
import { processMarket } from '../processMarket';
import { analyzeFLB } from '../FLBEngine';
import { makeMarket } from './helpers/marketFixtures';

const portfolio = { hasPortfolio: false, isMarketHeld: () => false, getHeldPosition: () => null, addManualPosition: () => {} };
const fixed = { lookupState: { isLookupActive: false, fetchedMarkets: [], foundInLoadedId: null, lookupLoading: false }, filters: DEFAULT_FILTERS, leaderboardReady: false, onLivePriceUpdate: () => {} };
const make = (id, yes) => processMarket(makeMarket({ id, question: `Will ${id} win?`, clobTokenIds: [`${id}-yes`, `${id}-no`], outcomePrices: JSON.stringify([yes, 1 - yes]) }));
// What App's price tick does to a market
const moveTo = (m, yesPrice) => { const next = { ...m, yesPrice, noPrice: 1 - yesPrice }; return { ...next, flb: analyzeFLB(next) }; };
const table = (markets, priceFlashes = {}) => h(PortfolioProvider, { value: portfolio, details: null }, h(ResultsTable, { ...fixed, markets, priceFlashes }));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const row = (id) => screen.getByText(`Will ${id} win?`, { selector: 'a' }).closest('.market-row');
const slider = () => document.querySelector('input[type="range"][min="1"][max="99"]');

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb) { this.cb = cb; }
    observe(target) { this.cb([{ target, contentRect: { width: 1200, height: 800 }, borderBoxSize: [{ blockSize: 44, inlineSize: 1200 }] }], this); }
    unobserve() {} disconnect() {}
  });
  fetchOrderBook.mockReset().mockResolvedValue({ bids: [{ price: '0.84', size: '1000' }], asks: [{ price: '0.86', size: '1000' }] });
  fetchPriceHistory.mockReset().mockResolvedValue(null);
  for (const m of ['log', 'warn', 'error', 'debug']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a live price reaches the rows on screen', () => {
  it('the row shows the new price and flashes; the other row stays as it is', async () => {
    const [a, b] = [make('Alice', 0.85), make('Bob', 0.4)];
    const view = render(table([a, b])); await settle();
    expect(row('Alice').textContent).toContain('85.0');
    view.rerender(table([moveTo(a, 0.7), b], { Alice: 'down:1' })); await settle();
    expect(row('Alice').textContent).toContain('70.0');
    expect(row('Alice').textContent).not.toContain('85.0');
    expect(row('Alice').querySelector('.price-flash-down')).not.toBeNull();
    expect(row('Bob').textContent).toContain('40.0');
    expect(row('Bob').querySelector('.price-flash-down, .price-flash-up')).toBeNull();
  });

  it('an open sizer gets the new price, and its starting estimate follows it (X-01)', async () => {
    const [a, b] = [make('Alice', 0.85), make('Bob', 0.4)];
    const view = render(table([a, b])); await settle();
    fireEvent.click(row('Alice').firstChild); await settle();
    fireEvent.click(await screen.findByText('Position Sizer (Kelly)', {}, { timeout: 5000 }));
    if (!slider()) fireEvent.click(screen.getByText('expand'));
    const before = Number(slider().value);
    expect(before).toBeGreaterThan(80);
    view.rerender(table([moveTo(a, 0.7), b])); await settle();
    expect(screen.getByText(/Buy Yes @ 70\.0c/)).toBeTruthy();
    expect(Math.abs(Number(slider().value) - 70)).toBeLessThan(5);
  });
});
