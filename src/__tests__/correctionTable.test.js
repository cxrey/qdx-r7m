// @vitest-environment jsdom
/**
 * The price correction table (FLBEngine.js) was tested against 34,828 real
 * prices and not shown to beat them (research/default-estimate-vs-market). It
 * is kept for that research only: nothing the app shows, scores, filters,
 * sorts or suggests may depend on it.
 */
import process from 'node:process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createElement as h } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, screen, act } from '@testing-library/react';

vi.mock('../api', async (original) => ({ ...(await original()), fetchOrderBook: vi.fn(async () => null), fetchPriceHistory: vi.fn(async () => null) }));
vi.mock('../TradeFlowEngine', async (original) => ({
  ...(await original()), fetchMarketTrades: vi.fn(async () => null), fetchLeaderboard: vi.fn(async () => null), fetchTopHolders: vi.fn(async () => null),
}));
vi.mock('recharts', () => Object.fromEntries(['AreaChart', 'Area', 'XAxis', 'YAxis', 'Tooltip', 'ResponsiveContainer', 'ReferenceLine', 'CartesianGrid'].map((n) => [n, () => null])));

import { processMarket, calculateEdgeScore } from '../processMarket';
import { analyzeFLB } from '../FLBEngine';
import { filterAndSort } from '../utils/filterAndSort';
import { DEFAULT_FILTERS } from '../filterDefaults';
import { getPositionSignals } from '../PortfolioEngine';
import { calculateEdgeSurvival } from '../SpreadFrictionEngine';
import { getBaseRateEdgeConfidence } from '../BaseRateEngine';
import { ExecutionProvider } from '../contexts/ExecutionContext';
import { PortfolioProvider } from '../contexts/PortfolioContext';
import FilterPanel from '../components/FilterPanel';
import ResultsTable from '../components/ResultsTable';
import MarketDetailPanel from '../components/MarketDetailPanel';
import { makeMarket } from './helpers/marketFixtures';

const SRC = join(process.cwd(), 'src');
const FEES = { feesEnabled: true, feeSchedule: { rate: 0.07, exponent: 1, rebateRate: 0.2 } };
const make = (id, yes, over = {}) => processMarket(makeMarket({ id, question: `Will ${id} win?`, outcomePrices: JSON.stringify([yes, 1 - yes]), ...over }));
/** The market with the table's results attached, as the app used to do. */
const corrected = (m) => ({ ...m, flb: analyzeFLB(m) });
const run = (markets, filters = {}, executionStyle = 'taker') => filterAndSort({
  markets, filters: { ...DEFAULT_FILTERS, ...filters }, searchLower: '', executionStyle,
  lookupState: { isLookupActive: false, fetchedMarkets: [], foundInLoadedId: null }, portfolio: { hasPortfolio: false },
}).map((m) => m.id);

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb) { this.cb = cb; }
    observe(target) { this.cb([{ target, contentRect: { width: 1200, height: 800 }, borderBoxSize: [{ blockSize: 44, inlineSize: 1200 }] }], this); }
    unobserve() {} disconnect() {}
  });
  for (const m of ['log', 'warn', 'error', 'debug', 'info']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the correction table is for research only', () => {
  it('no file of the app loads it or reads its results', () => {
    const users = [];
    const walk = (dir) => readdirSync(dir).forEach((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { if (!name.startsWith('__')) walk(path); return; }
      if (!/\.jsx?$/.test(name) || name === 'FLBEngine.js') return;
      if (/FLBEngine['"]|analyzeFLB|getAdjustedProbability|getCorrectionPoints|\bflb\b/.test(readFileSync(path, 'utf8'))) users.push(relative(SRC, path));
    });
    walk(SRC);
    expect(users).toEqual([]);
  });

  it('a processed market carries none of its results', () => {
    expect(make('a', 0.9)).not.toHaveProperty('flb');
  });

  it('the edge score is the same whatever it says', () => {
    for (const yes of [0.03, 0.08, 0.2, 0.5, 0.85, 0.92, 0.97]) {
      const m = make('a', yes, FEES);
      expect(m.edgeScore).toBe(calculateEdgeScore(m));
      for (const flb of [analyzeFLB(m), { isBiasOpportunity: true, bestEdge: 0.1 }, { isModerateEdge: true, bestEdge: 0.001 }]) {
        expect(calculateEdgeScore({ ...m, flb })).toBe(m.edgeScore);
      }
    }
  });

  it('the edge score no longer has a fee penalty, which compared fees with the correction; the fee-free bonus stays', () => {
    const base = { volume: 0, yesPrice: null, noPrice: null, daysLeft: null, spread: null };
    const score = (over) => calculateEdgeScore({ ...base, ...over });
    for (const takerFeePP of [0, 0.1, 1, 1.75]) expect(score({ takerFeePP, feeFree: false, flb: { bestEdge: 0.001 } })).toBe(0);
    expect(score({ takerFeePP: 0, feeFree: true })).toBe(2);
  });

  it('it neither filters nor orders the table', () => {
    const list = [make('a', 0.5), make('b', 0.92), make('c', 0.08), make('d', 0.7)];
    const plain = run(list);
    expect(plain).toHaveLength(4);
    for (const filters of [{}, { flbOnly: true }, { positiveEdgeAfterFees: true }]) {
      expect(run(list.map(corrected), filters)).toEqual(plain);
    }
    expect(run(list.map(corrected), { sortBy: 'flbEdge' })).toEqual(['a', 'b', 'c', 'd']); // the order they came in
  });

  it('portfolio warnings, the spread card and base-rate confidence ignore it', () => {
    const market = { flb: { bestSide: 'NO', bestEdge: 0.1 } };
    expect(getPositionSignals({ side: 'YES', market })).toEqual([]);
    expect(calculateEdgeSurvival(market, { absoluteSpread: 0.01 }).edges).toEqual([]);
    const br = { suggestion: 'BUY_YES', confidence: 'MEDIUM' };
    for (const bestSide of ['YES', 'NO', null]) expect(getBaseRateEdgeConfidence(br, { bestSide })).toBe('MEDIUM');
  });
});

describe('features that had no purpose without the table are gone', () => {
  const portfolio = { hasPortfolio: false, isMarketHeld: () => false, getHeldPosition: () => null, addManualPosition: () => {} };
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

  it('the filter panel offers no "FLB Edge" sort and no "Positive edge after fees only"', () => {
    render(h(ExecutionProvider, null, h(FilterPanel, { filters: DEFAULT_FILTERS, setFilters: () => {}, categories: ['Politics'], hasPortfolio: false })));
    expect(screen.getByText('Politics')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/FLB|positive edge after fees/i);
    expect(DEFAULT_FILTERS).not.toHaveProperty('flbOnly');
  });

  it('the table and the market panel never mention it', async () => {
    const market = make('Alice', 0.92, FEES);
    render(h(PortfolioProvider, { value: portfolio, details: null }, h('div', null,
      h(ResultsTable, { markets: [market], lookupState: { isLookupActive: false, fetchedMarkets: [], foundInLoadedId: null }, filters: DEFAULT_FILTERS, leaderboardReady: false, onLivePriceUpdate: () => {}, priceFlashes: {} }),
      h(MarketDetailPanel, { market }))));
    await settle();
    expect(document.body.textContent).toContain('Trading Costs');
    expect(document.body.textContent).toContain('Total Cost');
    expect(document.body.textContent).not.toMatch(/FLB|longshot|Structural analysis and trade flow|Net After Costs/i);
  });
});

describe('fees and rebates no longer depend on the table', () => {
  it('in maker mode, the fee column shows the rebate and sorting by fee puts the largest rebate first', async () => {
    localStorage.setItem('pm_execution_style', 'maker');
    const [small, large] = [make('small', 0.95, FEES), make('large', 0.3, FEES)]; // 7% × 20% × p(1 − p)
    expect(run([small, large], { sortBy: 'fee', sortAsc: true }, 'maker')).toEqual(['large', 'small']);
    render(h(ExecutionProvider, null, h(PortfolioProvider, { value: { hasPortfolio: false, isMarketHeld: () => false, getHeldPosition: () => null }, details: null },
      h(ResultsTable, { markets: [large], lookupState: { isLookupActive: false, fetchedMarkets: [], foundInLoadedId: null }, filters: DEFAULT_FILTERS, leaderboardReady: false, onLivePriceUpdate: () => {}, priceFlashes: {} }))));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(screen.getByText('+0.3pp')).toBeTruthy(); // 0.294
  });
});
