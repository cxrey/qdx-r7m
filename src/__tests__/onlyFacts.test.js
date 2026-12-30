// @vitest-environment jsdom
/**
 * The rule: the app shows a number, label, score, warning or ranking only if it
 * is a measured fact, an exact calculation from facts or the user's own inputs,
 * or a prediction tested against real outcomes. Nothing in the app is a tested
 * prediction, so everything here is a fact or a calculation.
 */
import process from 'node:process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createElement as h } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, screen, act, fireEvent, waitFor } from '@testing-library/react';

const { fetchOrderBook, fetchMarketTrades, fetchMarketHolders } = vi.hoisted(() => ({ fetchOrderBook: vi.fn(), fetchMarketTrades: vi.fn(), fetchMarketHolders: vi.fn() }));
vi.mock('../api', async (original) => ({ ...(await original()), fetchOrderBook, fetchPriceHistory: vi.fn(async () => null) }));
vi.mock('../TradeFlowEngine', async (original) => ({ ...(await original()), fetchMarketTrades, fetchMarketHolders, fetchLeaderboard: vi.fn(async () => null) }));
vi.mock('recharts', () => Object.fromEntries(['AreaChart', 'Area', 'XAxis', 'YAxis', 'Tooltip', 'ResponsiveContainer', 'ReferenceLine', 'CartesianGrid', 'LineChart', 'Line', 'ScatterChart', 'Scatter', 'ComposedChart', 'Legend'].map((n) => [n, () => null])));

import { processMarket } from '../processMarket';
import { filterAndSort } from '../utils/filterAndSort';
import { DEFAULT_FILTERS } from '../filterDefaults';
import { calculateKelly, applyPortfolioConstraints, saveJournalEntry, resolveJournalEntry } from '../KellyEngine';
import { analyzeTradeFlow } from '../TradeFlowEngine';
import { PortfolioProvider } from '../contexts/PortfolioContext';
import FilterPanel from '../components/FilterPanel';
import ResultsTable from '../components/ResultsTable';
import MarketDetailPanel from '../components/MarketDetailPanel';
import KellyCalculator from '../components/KellyCalculator';
import CalibrationTracker from '../components/CalibrationTracker';
import PortfolioDashboard from '../components/PortfolioDashboard';
import TradeFlowPanel from '../components/TradeFlowPanel';
import { makeMarket } from './helpers/marketFixtures';

const SRC = join(process.cwd(), 'src');
const DAY = 86_400_000;
const FEE = { feesEnabled: true, feeSchedule: { rate: 0.07, exponent: 1, rebateRate: 0.2 } };
const tags = (...slugs) => [{ slug: 'an-event', tags: slugs.map((slug) => ({ slug, label: slug })) }];
const make = (id, yes = 0.4, over = {}) => processMarket(makeMarket({
  id, question: `Will ${id} win?`, outcomePrices: JSON.stringify([yes, 1 - yes]), clobTokenIds: JSON.stringify([`${id}-yes`, `${id}-no`]),
  bestBid: yes - 0.01, bestAsk: yes + 0.01, spread: 0.02, events: tags('politics'), ...FEE, ...over,
}));
const run = (markets, filters = {}) => filterAndSort({
  markets, filters: { ...DEFAULT_FILTERS, ...filters },
  lookupState: { isLookupActive: false, fetchedMarkets: [], foundInLoadedId: null }, portfolio: { hasPortfolio: false },
}).map((m) => m.id);
const text = () => document.body.textContent;
const settle = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const nobody = { hasPortfolio: false, isMarketHeld: () => false, getHeldPosition: () => null, addManualPosition: () => {} };
const table = (markets) => h(PortfolioProvider, { value: nobody, details: null },
  h(ResultsTable, { markets, lookupState: { isLookupActive: false, fetchedMarkets: [], foundInLoadedId: null }, filters: DEFAULT_FILTERS, leaderboardReady: false, onLivePriceUpdate: () => {}, priceFlashes: {} }));
const BOOK = { bids: [{ price: '0.39', size: '1000' }], asks: [{ price: '0.41', size: '1000' }] };
/** Words that promise something no fact here supports. */
const PROMISES = /\bedge\b|score\b|robust|solid\b|fragile|moderate|confiden|consensus|conviction|reliab|sweet spot|opportunit|efficien|narrative|theta|decay|strictness|conjunction|base rate|cluster|correlat|diversif|concentrat|hedge|skill|overconfident|underconfident|smart|informed|expert|manipulat|wash trad|divergence|surging|healthy|excellent|\bgood\b|\bpoor\b|yield/i;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb) { this.cb = cb; }
    observe(target) { this.cb([{ target, contentRect: { width: 1200, height: 800 }, borderBoxSize: [{ blockSize: 44, inlineSize: 1200 }] }], this); }
    unobserve() {} disconnect() {}
  });
  fetchOrderBook.mockReset().mockResolvedValue(BOOK);
  fetchMarketTrades.mockReset().mockResolvedValue([]);
  fetchMarketHolders.mockReset().mockResolvedValue(null);
  for (const m of ['log', 'warn', 'error', 'debug', 'info']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('what does not follow the rule is deleted, not hidden', () => {
  it.each([
    'ThetaEngine.js', 'ResolutionAnalyzer.js', 'ConjunctionEngine.js', 'VolumeEfficiencyEngine.js', 'BaseRateEngine.js',
    'scoringConfig.js', 'categoryPatterns.js', 'yieldUtils.js', 'contexts/ExecutionContext.jsx',
    ...['AnalysisCard', 'BaseRateCard', 'ThetaCard', 'ConjunctionCard', 'ResolutionCard', 'VolumeEfficiencyCard', 'CorrelationMatrix',
      'ClusterCard', 'PortfolioImpact', 'MultiOutcomeKelly'].map((n) => `components/${n}.jsx`),
  ])('%s is gone', (file) => expect(existsSync(join(SRC, file))).toBe(false));

  it('no code of the app works out or reads any of it', () => {
    const banned = /edgeScore|calculateEdgeScore|\btheta\b|resolutionAnalysis|volumeEfficiency|\bconjunction\b|baseRate|robustness|assessRobustness|correlationPenalty(?!:)|frictionScore|EdgeSurvival|estimateSpreadFromPrices|reliabilityScore|walletImbalance|dominanceWarning|washTrading|relevantExpert|diversificationScore|generateAlerts|getPositionSignals|screenNewTrade|makerRebatePP|marketYield/;
    const users = [];
    const walk = (dir) => readdirSync(dir).forEach((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { if (!name.startsWith('__')) walk(path); return; }
      // FLBEngine.js is the price correction, kept for research/ only (correctionTable.test.js)
      if (!/\.jsx?$/.test(name) || name === 'FLBEngine.js') return;
      const found = readFileSync(path, 'utf8').match(banned);
      if (found) users.push(`${relative(SRC, path)}: ${found[0]}`);
    });
    walk(SRC);
    expect(users).toEqual([]);
  });

  it('a processed market holds only what Polymarket sent', () => {
    expect(Object.keys(make('a')).sort()).toEqual([
      'active', 'bestAsk', 'bestBid', 'categories', 'clobTokenIds', 'closed', 'conditionId', 'description', 'endDateIso', 'eventTitle', 'feeParams',
      'id', 'lastTradeAt', 'lastTradePrice', 'marketSlug', 'noPrice', 'outcomes', 'question', 'result', 'slug', 'spread', 'version', 'volume', 'volume24hr', 'yesPrice',
    ]);
  });
});

describe('facts instead of guesses', () => {
  it("the category is Polymarket's own tag, never a keyword in the title", () => {
    const of = (question, ...slugs) => processMarket(makeMarket({ question, events: tags(...slugs) })).categories;
    expect(of('Will the conflict end?', 'geopolitics')).toEqual(['Geopolitics']); // "nfl" is in "conflict"
    expect(of('Will Bitcoin hit $200k?')).toEqual([]); // no tag: not guessed
    expect(of('Fed cut?', 'economy', 'hide-from-new', 'finance').sort()).toEqual(['Economy', 'Finance']); // both are true
    expect(of('Oscars?', 'pop-culture')).toEqual(['Culture']); // as Polymarket calls it
  });

  it('a market with two categories is found under either', () => {
    const both = make('both', 0.4, { events: tags('economy', 'finance') });
    const none = make('none', 0.4, { events: tags() });
    for (const c of ['Economy', 'Finance']) expect(run([both, none], { categories: [c] })).toEqual(['both']);
    expect(run([both, none], { categories: ['Politics'] })).toEqual([]);
  });

  it('the spread is the best ask minus the best bid, and unknown without both', () => {
    const spread = (over) => processMarket(makeMarket({ outcomePrices: '["0.5","0.48"]', ...over })).spread;
    expect(spread({ bestBid: 0.49, bestAsk: 0.52 })).toBeCloseTo(0.03, 12);
    for (const over of [{ bestBid: undefined, bestAsk: undefined }, { bestBid: 0.49 }, { bestAsk: 0.52 }, { bestBid: 0, bestAsk: 0.52 }, { bestBid: 0.52, bestAsk: 0.49 }]) expect(spread(over)).toBeNull();
  });

  it('a fee Polymarket did not state is unknown: shown as a dash, and no bet is suggested', async () => {
    const m = make('a', 0.4, { feesEnabled: true, feeSchedule: undefined, feeType: 'crypto_fees_v2', events: tags('crypto') });
    render(table([m])); await settle();
    const cells = [...screen.getByText('Will a win?', { selector: 'a' }).closest('.market-row').firstChild.children].map((c) => c.textContent);
    expect(cells[8]).toBe('—');
    cleanup();
    render(h(KellyCalculator, { market: m, bookData: { bids: [{ price: 0.39, size: 1e5 }], asks: [{ price: 0.41, size: 1e5 }] } }));
    fireEvent.click(screen.getByText('expand'));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '80' } });
    expect(text()).toMatch(/fee is not known/i);
    expect(text()).not.toMatch(/\$\d+ suggested|of bankroll/);
  });
});

describe('the table', () => {
  it('has these columns and no other', async () => {
    render(table([make('a')])); await settle();
    const header = [...document.querySelector('.uppercase.tracking-wider').children].map((c) => c.textContent);
    expect(header).toEqual(['Market', 'Yes', 'No', 'Volume', '24h volume', 'Days left', 'Category', 'Spread', 'Fee', 'Wallets 24h']);
  });

  it('shows plain values with units, from the price in the row', async () => {
    render(table([make('a', 0.4, { volume: 1_500_000, volume24hr: 12_300, endDate: new Date(Date.now() + 9.5 * DAY).toISOString() })])); await settle();
    const cells = [...screen.getByText('Will a win?', { selector: 'a' }).closest('.market-row').firstChild.children].map((c) => c.textContent);
    expect(cells.slice(1, 9)).toEqual(['40.0¢', '60.0¢', '$1.5M', '$12.3K', '10d', 'Politics', '2.0¢', '1.68¢']); // 7% × 0.4 × 0.6
  });

  it('a market without fees shows a fee of 0¢, not praise', async () => {
    render(table([make('a', 0.4, { feesEnabled: false, feeSchedule: undefined })])); await settle();
    const fee = screen.getByText('0¢');
    expect(fee.className).not.toMatch(/emerald|yellow|red/);
    expect(text()).not.toMatch(/fee-free/i);
  });

  it('is sorted by 24-hour volume by default, largest first', () => {
    expect(DEFAULT_FILTERS.sortBy).toBe('volume24hr');
    expect(DEFAULT_FILTERS.sortAsc).toBe(false);
    const list = [['a', 5], ['b', 900], ['c', 40]].map(([id, volume24hr]) => make(id, 0.4, { volume24hr }));
    expect(run(list)).toEqual(['b', 'c', 'a']);
  });
});

describe('filters and sorting', () => {
  it('only facts and the user’s own holdings can be filtered by', () => {
    expect(Object.keys(DEFAULT_FILTERS).sort()).toEqual([
      'categories', 'daysLeftRange', 'hideHeld', 'highlightHeld', 'noPriceRange', 'sortAsc', 'sortBy', 'volumeRange', 'yesPriceRange',
    ]);
  });

  it('the panel offers these sort orders and no other control for a guess', () => {
    render(h(FilterPanel, { filters: DEFAULT_FILTERS, setFilters: () => {}, categories: ['Politics'], hasPortfolio: true }));
    expect([...screen.getByRole('combobox').options].map((o) => o.textContent)).toEqual([
      '24-hour volume', 'Total volume', 'Days left', 'Yes price', 'No price', 'Fee per share',
    ]);
    expect(text()).not.toMatch(PROMISES);
    expect(text()).not.toMatch(/maker|taker|flow|leaderboard|portfolio fit/i);
  });

  it('days left sorts by the scheduled end, and a passed end is not called 0 days', async () => {
    const at = (id, days) => make(id, 0.4, { endDate: new Date(Date.now() + days * DAY).toISOString() });
    const list = [at('late', 90), at('gone', -3), at('soon', 0.5)];
    expect(run(list, { sortBy: 'daysLeft', sortAsc: true })).toEqual(['gone', 'soon', 'late']);
    render(table(list)); await settle();
    const cell = (id) => screen.getByText(`Will ${id} win?`, { selector: 'a' }).closest('.market-row').firstChild.children[5].textContent;
    expect(['gone', 'soon', 'late'].map(cell)).toEqual(['passed', '1d', '90d']);
  });
});

describe('the market panel', () => {
  const open = async (m) => { render(h(PortfolioProvider, { value: nobody, details: null }, h(MarketDetailPanel, { market: m }))); await settle(); };

  it('says nothing that promises an advantage', async () => {
    await open(make('a'));
    expect(text()).toContain('Volume');
    expect(text()).toContain('Trading Costs');
    expect(text()).not.toMatch(PROMISES);
  });

  it('shows the costs of a round trip only when a real bid and offer are known', async () => {
    await open(make('a'));
    expect(text()).toMatch(/Total Cost of buying and selling again\d+\.\d\d¢/);
    cleanup();
    fetchOrderBook.mockResolvedValue({ bids: [], asks: [] });
    await open(make('b', 0.4, { bestBid: null, bestAsk: null }));
    expect(text()).not.toContain('Total Cost');
    expect(text()).toContain('There is no reliable price now that the costs could be calculated from.');
  });

  it('says what Yes and No stand for when the outcomes have other names', async () => {
    await open(make('a', 0.4, { outcomes: '["Knicks","Bucks"]' }));
    expect(text()).toContain('Yes means Knicks, No means Bucks');
  });
});

describe('the sizer', () => {
  const kelly = ({ estProb, maxFraction }) => calculateKelly(estProb, 0.4, 'YES', null, { maxFraction });
  const deep = { bids: [{ price: 0.39, size: 1e6 }], asks: [{ price: 0.4, size: 1e6 }] };
  const sizer = (estimate, settings, m = make('a', 0.4, { feesEnabled: false })) => {
    localStorage.setItem('pm_kelly_settings', JSON.stringify({ bankroll: 10000, maxPositionPct: 100, maxTotalExposure: 100, minPracticalBet: 0, ...settings }));
    render(h(KellyCalculator, { market: m, bookData: deep }));
    fireEvent.click(screen.getByText('expand'));
    fireEvent.change(screen.getByRole('slider'), { target: { value: String(estimate) } });
  };

  it('uses exactly the fraction you set: no cut for a small gap or a middling estimate, and no cap', () => {
    for (const maxFraction of [0.1, 0.25, 0.5, 1]) {
      for (const estProb of [0.403, 0.42, 0.45, 0.6, 0.95]) {
        const k = kelly({ estProb, maxFraction });
        expect(k.noEdge).toBeFalsy();
        expect(k.fractionalKelly).toBeCloseTo(maxFraction * (estProb - 0.4) / 0.6, 12);
        expect(k).not.toHaveProperty('robustness');
      }
    }
  });

  it('a bet is suggested whenever your estimate is above the cost, however little', () => {
    sizer(40.5, { defaultFraction: 1 }); // full Kelly: 0.5 / 60 of $10,000
    expect(text()).toContain('$83');
  });

  it('shows the fraction you set, with no judgement of the bet', () => {
    sizer(80, { defaultFraction: 0.5 });
    expect(text()).toContain('1/2 Kelly');
    expect(text()).not.toMatch(PROMISES);
    expect(text()).not.toMatch(/instead of your|re-eval|offset/i);
  });

  it('other holdings limit a bet only through your own limits, never through a guess that they move together', () => {
    const market = make('a');
    const portfolio = { hasPortfolio: true, noBetReason: null, summary: { totalValue: 100, unpriced: [] }, heldShares: () => ({ yes: 0, no: 0 }) };
    const settings = { bankroll: 1000, maxPositionPct: 50, maxTotalExposure: 100, minPracticalBet: 0, correlationPenalty: true };
    const c = applyPortfolioConstraints(200, market, portfolio, settings, 'YES');
    expect(c.adjustedDollars).toBe(200);
    expect(c.constraints).toEqual([]);
  });
});

describe('the journal', () => {
  it('every rate says how many entries it is based on, and none is a verdict', () => {
    for (let i = 0; i < 12; i++) {
      const { id } = saveJournalEntry({ marketId: String(i), marketQuestion: `Q${i}`, side: 'YES', estProb: 0.7, marketPrice: 0.5, allInCost: 0.52, betSize: 10 });
      resolveJournalEntry(id, i % 3 === 0 ? 'LOSS' : 'WIN');
    }
    render(h(CalibrationTracker)); // 8 wins of 12
    expect(text()).toMatch(/Won8 of 12 \(66\.7%\)/);
    expect(text()).toMatch(/12 resolved bets/);
    // (the Brier score is an exact calculation from outcomes, with a name of its own; “reliable price” is said of a market's price)
    expect(text().replaceAll('Brier score', '').replaceAll(/reliable (market )?price|price was reliable/g, '')).not.toMatch(PROMISES);
    expect(text()).not.toMatch(/beat the price|behind the price|well.calibrated|\btip\b/i);
  });
});

describe('the portfolio page', () => {
  const position = (id, size, entryPrice, yes) => { const market = make(id, yes); return { market, marketId: id, side: 'YES', size, entryPrice, currentPrice: yes, currentValue: size * yes, unrealizedPnl: (yes - entryPrice) * size, source: 'manual' }; };
  const positions = [position('a', 100, 0.3, 0.4), position('b', 50, 0.6, 0.5), position('c', 10, 0.2, 0.7)];

  it('shows totals and positions, and how many positions a rate is based on', () => {
    const summary = { totalPositions: 3, unpriced: [], totalValue: 72, yesValue: 72, noValue: 0, totalPnl: 10, inProfit: 2, withPnl: 3, largestPosition: positions[0] };
    render(h(PortfolioDashboard, { portfolio: { allPositions: positions, summary, walletAddress: '', loading: false, error: null, hasPortfolio: true, connectWallet: () => {}, disconnectWallet: () => {}, refreshPositions: () => {}, removeManualPosition: () => true } }));
    expect(text()).toContain('Will b win?');
    expect(text()).toMatch(/In profit now2 of 3/);
    expect(text()).not.toMatch(PROMISES);
    expect(text()).not.toMatch(/alert|signal|win rate/i);
  });
});

describe('trades', () => {
  const now = Date.now() / 1000;
  const trade = (wallet, side, outcomeIndex, size, price, hoursAgo) => ({ proxyWallet: wallet, side, outcomeIndex, size, price, timestamp: now - hoursAgo * 3600 });
  const TRADES = [
    trade('0xaa', 'BUY', 0, 5000, 0.4, 1), trade('0xaa', 'BUY', 0, 5000, 0.4, 1.5), trade('0xbb', 'SELL', 0, 100, 0.4, 2),
    trade('0xcc', 'BUY', 1, 100, 0.6, 3), trade('0xdd', 'SELL', 1, 100, 0.6, 30),
  ];

  it('the panel shows counts and amounts, no verdict on them', async () => {
    fetchMarketTrades.mockResolvedValue(TRADES);
    render(h(TradeFlowPanel, { market: make('traded') }));
    await waitFor(() => expect(text()).toMatch(/4 trades/));
    expect(text()).toMatch(/3 wallets/);
    expect(text()).toMatch(/1 bought Yes or sold No/);
    expect(text()).toMatch(/2 bought No or sold Yes/);
    expect(text()).not.toMatch(PROMISES);
    expect(text()).not.toMatch(/dominat|rapid|insufficient|signal|note:/i);
  });

  it('counts only trades of the last 24 hours, and says so when there are none', async () => {
    expect(analyzeTradeFlow(TRADES, null, new Map()).tradeCount24h).toBe(4);
    fetchMarketTrades.mockResolvedValue([TRADES[4]]);
    render(h(TradeFlowPanel, { market: make('z') }));
    await waitFor(() => expect(text()).toMatch(/No trades in the last 24 hours/));
  });
});

describe('saved data of deleted features is left alone', () => {
  it('using the app changes none of it', async () => {
    const old = {
      'polymarket-portfolio-dismissed-alerts': '["an alert"]', pm_execution_style: 'maker', pm_wallet_hist_0xaa: '{"ts":1,"data":[]}',
      polymarket_base_rates_v2: '{"ts":1,"data":{}}', pm_kelly_settings: '{"bankroll":500,"correlationPenalty":false}',
      pm_kelly_journal: JSON.stringify([{ id: 'j1', timestamp: '2026-01-01T00:00:00.000Z', marketId: 'x', marketQuestion: 'Old bet', side: 'YES', estProb: 0.6, marketPrice: 0.5, robustness: 'SOLID', outcome: null, reEvaluations: [] }]),
    };
    for (const [k, v] of Object.entries(old)) localStorage.setItem(k, v);
    render(h('div', null, table([make('a')]), h(CalibrationTracker))); await settle();
    cleanup();
    saveJournalEntry({ marketId: 'new', marketQuestion: 'New', side: 'YES', estProb: 0.6, marketPrice: 0.5, allInCost: 0.5, betSize: 5 });
    for (const k of Object.keys(old).filter((key) => key !== 'pm_kelly_journal')) expect(localStorage.getItem(k)).toBe(old[k]);
    const journal = JSON.parse(localStorage.getItem('pm_kelly_journal'));
    expect(journal).toHaveLength(2);
    expect(journal[1]).toMatchObject(JSON.parse(old.pm_kelly_journal)[0]);
  });
});
