// @vitest-environment jsdom
/**
 * The table's rows are keyed by position (react-window). When the open market
 * moves to another row, its panel must move along with everything entered in
 * it, and stay on screen.
 */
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
import { makeMarket } from './helpers/marketFixtures';

const portfolio = { hasPortfolio: false, isMarketHeld: () => false, getHeldPosition: () => null, addManualPosition: () => {} };
const fixed = { lookupState: { isLookupActive: false, fetchedMarkets: [], foundInLoadedId: null, lookupLoading: false }, leaderboardReady: false, priceFlashes: {}, onLivePriceUpdate: () => {} };
const make = (id) => processMarket(makeMarket({ id, question: `Will ${id} win?`, clobTokenIds: [`${id}-yes`, `${id}-no`], outcomePrices: JSON.stringify([0.5, 0.5]) }));
const table = (markets, filters = DEFAULT_FILTERS) => h(PortfolioProvider, { value: portfolio, details: null }, h(ResultsTable, { ...fixed, markets, filters }));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const row = (id) => screen.getByText(`Will ${id} win?`, { selector: 'a' }).closest('.market-row');
const slider = () => document.querySelector('input[type="range"][min="1"][max="99"]');
const OPEN = 3000; // height of an open row; the panel's title is an h2
const list = () => document.querySelector('[role="list"]');

beforeEach(() => {
  localStorage.clear();
  // As in a browser, a size is reported a moment later, and not for a row that is gone by then
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb) { this.cb = cb; this.targets = new Set(); }
    observe(target) {
      this.targets.add(target);
      setTimeout(() => { if (this.targets.has(target)) act(() => this.cb([{ target, contentRect: { width: 1200, height: 800 }, borderBoxSize: [{ blockSize: target.querySelector?.('h2') ? OPEN : 44, inlineSize: 1200 }] }], this)); }, 0);
    }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  });
  fetchOrderBook.mockReset().mockResolvedValue({ bids: [{ price: '0.49', size: '1000' }], asks: [{ price: '0.51', size: '1000' }] });
  fetchPriceHistory.mockReset().mockResolvedValue(null);
  for (const m of ['log', 'warn', 'error', 'debug']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** The table with Alice open and 95% entered in the sizer. */
async function openAlice(markets) {
  const view = render(table(markets)); await settle();
  fireEvent.click(row('Alice').firstChild); await settle();
  await screen.findByText('Position Sizer (Kelly)', {}, { timeout: 5000 });
  if (!slider()) fireEvent.click(screen.getByText('Position Sizer (Kelly)'));
  slider().focus();
  fireEvent.change(slider(), { target: { value: '95' } });
  expect(slider().value).toBe('95');
  return view;
}

describe('the open market keeps what was entered', () => {
  it('when a price move re-sorts the table, with the cursor still in the same box', async () => {
    const [a, b] = [make('Alice'), make('Bob')];
    const view = await openAlice([a, b]);
    const box = slider();
    view.rerender(table([b, a])); await settle();
    expect(row('Alice').contains(slider())).toBe(true);
    expect(row('Bob').contains(slider())).toBe(false);
    expect(slider().value).toBe('95');
    expect(document.activeElement).toBe(box);
  });

  it('when you choose another sort', async () => {
    const [a, b] = [make('Alice'), make('Bob')];
    const view = await openAlice([a, b]);
    view.rerender(table([b, a], { ...DEFAULT_FILTERS, sortBy: 'volume', sortAsc: true })); await settle();
    expect(row('Alice').contains(slider())).toBe(true);
    expect(slider().value).toBe('95');
  });

  it('and closes, as before, when you change a filter', async () => {
    const view = await openAlice([make('Alice'), make('Bob')]);
    view.rerender(table([make('Alice'), make('Bob')], { ...DEFAULT_FILTERS, yesPriceRange: [10, 90] })); await settle();
    expect(slider()).toBeNull();
  });
});

describe('the open market stays where it was on screen', () => {
  // jsdom has no layout: the list is 600 px high, the open row 88 px below its top
  let rowTop;
  beforeEach(() => {
    rowTop = 188;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
      const [top, height] = this.matches('[role="list"]') ? [100, 600] : this.matches('.market-row') ? [rowTop, OPEN] : [0, 0];
      return { top, bottom: top + height, left: 0, right: 0, width: 0, height };
    });
  });
  const others = Array.from({ length: 100 }, (_, i) => make(`M${i}`));
  const withAliceAt = (i) => [...others.slice(0, i), alice, ...others.slice(i)];
  const alice = make('Alice');

  it('the table scrolls along when it moves to row 60, 30 and 70', async () => {
    const view = await openAlice(withAliceAt(2));
    view.rerender(table(withAliceAt(60))); await settle();
    expect(list().scrollTop).toBe(60 * 44 - 88);
    fireEvent.scroll(list()); await settle();
    expect(row('Alice').contains(slider())).toBe(true);
    expect(slider().value).toBe('95');
    view.rerender(table(withAliceAt(30))); fireEvent.scroll(list()); await settle();
    expect(list().scrollTop).toBe(30 * 44 - 88);
    // Row 60 went out of view before it was measured again, and must not still count as 3,000 px
    view.rerender(table(withAliceAt(70))); await settle();
    expect(list().scrollTop).toBe(70 * 44 - 88);
  });

  it('also when you choose another sort', async () => {
    const view = await openAlice(withAliceAt(2));
    view.rerender(table(withAliceAt(60), { ...DEFAULT_FILTERS, sortBy: 'volume' })); await settle();
    expect(list().scrollTop).toBe(60 * 44 - 88);
  });

  it('also when only the lower part of its panel is in view', async () => {
    const view = await openAlice(withAliceAt(2));
    rowTop = -2600; // the panel's last 300 px are visible
    view.rerender(table(withAliceAt(60))); await settle();
    expect(list().scrollTop).toBe(60 * 44 + 2700);
    fireEvent.scroll(list()); await settle();
    expect(row('Alice').contains(slider())).toBe(true);
  });

  it('a market that a link or a message names is shown at the top, however far you had scrolled', async () => {
    const found = (lookup) => h(PortfolioProvider, { value: portfolio, details: null }, h(ResultsTable, { ...fixed, markets: withAliceAt(0), filters: DEFAULT_FILTERS, lookupState: { ...fixed.lookupState, isLookupActive: true, ...lookup } }));
    for (const lookup of [{ foundInLoadedId: 'Alice', foundIds: ['Alice'] }, { fetchedMarkets: [alice] }]) {
      const view = render(table(others)); await settle();
      list().scrollTop = 2_000; fireEvent.scroll(list()); await settle();
      view.rerender(found(lookup)); await settle();
      expect(list().scrollTop).toBe(0);
      // Then you may scroll away, whatever its price does
      list().scrollTop = 2_000; fireEvent.scroll(list()); await settle();
      view.rerender(found(lookup)); await settle();
      expect(list().scrollTop).toBe(2_000);
      // The same one named again
      view.rerender(found(lookup.foundIds ? { ...lookup, foundIds: ['Alice'] } : { fetchedMarkets: [alice] })); await settle();
      expect(list().scrollTop).toBe(0);
      cleanup();
    }
  });

  it('but not when you had scrolled away from it', async () => {
    const view = await openAlice(withAliceAt(2));
    rowTop = -3600; // above the visible part
    view.rerender(table(withAliceAt(60))); await settle();
    expect(list().scrollTop).toBe(0);
  });
});
