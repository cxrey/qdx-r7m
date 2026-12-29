// @vitest-environment jsdom
/**
 * Invariant audit, phase 3: what one module hands another. See INVARIANTS.md.
 * The App tests run the real App with the market download and the live stream replaced.
 */
import { createElement as h, useState } from 'react';
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, renderHook, act, waitFor, fireEvent, cleanup, screen } from '@testing-library/react';
import { broken, tested, given, rng } from '../helpers/invariant';

const ctl = vi.hoisted(() => ({ markets: [], pending: { current: new Map() }, lookup: null, fetchOrderBook: null, fetchPriceHistory: null }));
ctl.fetchOrderBook = vi.fn(); ctl.fetchPriceHistory = vi.fn();
vi.mock('../../api', async (original) => ({ ...(await original()), fetchOrderBook: (...a) => ctl.fetchOrderBook(...a), fetchPriceHistory: (...a) => ctl.fetchPriceHistory(...a), fetchMarketById: vi.fn(async () => null) }));
vi.mock('../../dataApi', async (original) => ({ ...(await original()), dataApiGet: vi.fn(async () => ({ ok: true, hasMore: false, rows: [] })) }));
vi.mock('../../TradeFlowEngine', async (original) => ({
  ...(await original()), fetchMarketTrades: vi.fn(async () => null), fetchLeaderboard: vi.fn(async () => null), fetchTopHolders: vi.fn(async () => null),
}));
vi.mock('../../hooks/useMarkets', () => ({
  useMarkets: () => {
    const [rawMarkets, setRawMarkets] = useState(ctl.markets);
    return { rawMarkets, setRawMarkets, loading: false, error: null, progress: 0, lastFetch: null, baseRatesLoading: false, gammaRateLimited: false, refresh: () => {}, baseRatesRef: { current: null } };
  },
}));
vi.mock('../../hooks/useAutoRefresh', () => ({
  useAutoRefresh: () => ({ autoRefreshEnabled: false, toggleAutoRefresh: () => {}, wsStatus: 'off', toasts: [], removeToast: () => {}, handleManualRefresh: () => {}, pricesDirtyRef: { current: false }, pendingPriceUpdatesRef: ctl.pending }),
}));
vi.mock('../../hooks/useDirectLookup', async (original) => {
  const real = await original();
  return { useDirectLookup: (...a) => { const live = real.useDirectLookup(...a); return ctl.lookup ?? live; } };
});
vi.mock('recharts', () => Object.fromEntries(['AreaChart', 'Area', 'XAxis', 'YAxis', 'Tooltip', 'ResponsiveContainer', 'ReferenceLine', 'CartesianGrid'].map((n) => [n, () => null])));

import App from '../../App';
import MarketDetailPanel from '../../components/MarketDetailPanel';
import { SpreadCell } from '../../components/SpreadFrictionCard';
import { PortfolioProvider } from '../../contexts/PortfolioContext';
import { usePortfolio } from '../../hooks/usePortfolio';
import { dataApiGet } from '../../dataApi';
import { screenNewTrade } from '../../PortfolioEngine';
import { applyPortfolioConstraints, autoResolveJournal, getJournalEntries } from '../../KellyEngine';
import { RefreshManager } from '../../RefreshManager';
import { WebSocketPriceStream } from '../../WebSocketPriceStream';
import { PriceUpdateBatcher } from '../../PriceUpdateBatcher';
import VolumeEfficiencyCard from '../../components/VolumeEfficiencyCard';
import { computeBaseRates } from '../../BaseRateEngine';
import { allInCost } from '../../executionCost';
import { processMarket, ALL_CATEGORIES } from '../../processMarket';
import { parseGammaMarkets } from '../../schemas';
import { makeMarket } from '../helpers/marketFixtures';

const WALLET = 'polymarket-portfolio-wallet';
const raw = (id, yes, over = {}) => makeMarket({
  id, question: `Will ${id} win?`, clobTokenIds: JSON.stringify([`${id}-yes`, `${id}-no`]), conditionId: `c-${id}`,
  outcomePrices: JSON.stringify([yes.toFixed(3), (1 - yes).toFixed(3)]), description: 'Simple.', volume: 50000, volume24hr: 5000, ...over,
});
const make = (id, yes, over) => processMarket(raw(id, yes, over));
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const rowOf = (title) => screen.getByText(title, { selector: 'a' }).closest('.market-row');
const tick = async (id, yes) => { ctl.pending.current.set(id, { yesPrice: yes, noPrice: 1 - yes }); await settle(1100); };
const suggested = async () => {
  const title = await screen.findByText('Position Sizer (Kelly)', {}, { timeout: 5000 });
  return Number(title.parentElement.textContent.match(/\$(\d+) suggested/)?.[1] ?? 0);
};

beforeEach(() => {
  localStorage.clear();
  Object.assign(ctl, { markets: [], lookup: null }); ctl.pending.current = new Map();
  ctl.fetchOrderBook.mockReset().mockResolvedValue(null); ctl.fetchPriceHistory.mockReset().mockResolvedValue(null);
  dataApiGet.mockReset().mockResolvedValue({ ok: true, hasMore: false, rows: [] });
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb) { this.cb = cb; }
    observe(target) { this.cb([{ target, contentRect: { width: 1200, height: 800 }, borderBoxSize: [{ blockSize: 44, inlineSize: 1200 }] }], this); }
    unobserve() {} disconnect() {}
  });
  for (const m of ['log', 'warn', 'error', 'debug', 'info']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('live prices into analysis and sizing', () => {
  tested('X-01', 'after a price move, the sizer starts at the price, and gives the bet for an estimate, that a fresh load would', async () => {
    // Its own market: books are cached per market across tests
    ctl.fetchOrderBook.mockResolvedValue({ bids: [{ price: '0.69', size: '100000' }], asks: [{ price: '0.71', size: '100000' }] });
    /** Where the slider starts, and the bet suggested once 80% is entered. */
    const sizer = async () => {
      fireEvent.click(rowOf('Will Carol win?').firstChild);
      fireEvent.click(await screen.findByText('Position Sizer (Kelly)', {}, { timeout: 5000 }));
      const slider = document.querySelector('input[type="range"][min="1"][max="99"]');
      const start = Number(slider.value);
      fireEvent.change(slider, { target: { value: '80' } });
      fireEvent.click(screen.getByText('Position Sizer (Kelly)'));
      await settle();
      return { start, bet: await suggested() };
    };
    ctl.markets = [make('Carol', 0.85)];
    render(h(App));
    await settle();
    await tick('Carol', 0.7);
    given(rowOf('Will Carol win?').textContent.includes('70.0¢'), 'the table shows the new price');
    const moved = await sizer();
    expect(moved.start).toBeCloseTo(70, 6);
    expect(moved.bet).toBeGreaterThan(0);
    cleanup();
    localStorage.clear();
    ctl.markets = [make('Carol', 0.7)];
    render(h(App));
    await settle();
    expect(moved).toEqual(await sizer());
  });

  broken('X-02', 'after a price move, every figure in the row is calculated from the new price', async () => {
    ctl.markets = [make('Alice', 0.85)];
    render(h(App));
    await settle();
    await tick('Alice', 0.5);
    const moved = rowOf('Will Alice win?').textContent;
    given(moved.includes('50.0¢'), 'the table shows the new price');
    cleanup();
    ctl.markets = [make('Alice', 0.5)];
    render(h(App));
    await settle();
    expect(moved).toBe(rowOf('Will Alice win?').textContent);
  });

  tested('X-03', 'a market opened from a pasted link gets live prices', async () => {
    const found = make('Linked', 0.5);
    ctl.markets = [make('Alice', 0.85)];
    ctl.lookup = { isLookupActive: true, fetchedMarkets: [found], foundInLoadedId: null, lookupLoading: false, lookupError: null, runLookup: () => {}, clearLookup: () => {} };
    render(h(App));
    await settle();
    given(rowOf('Will Linked win?').textContent.includes('50.0¢'), 'the linked market is shown');
    await tick('Linked', 0.7);
    expect(rowOf('Will Linked win?').textContent).toContain('70.0¢');
  });

});

describe('order book into cost figures', () => {
  broken('X-05', '"Buy Yes" costs the same whichever side is selected in the panel', async () => {
    ctl.fetchOrderBook.mockImplementation(async (token) => (token.endsWith('-yes')
      ? { bids: [{ price: '0.19', size: '10000' }], asks: [{ price: '0.21', size: '10000' }] }
      : { bids: [{ price: '0.79', size: '10000' }], asks: [{ price: '0.81', size: '10000' }] }));
    render(h(PortfolioProvider, { value: { hasPortfolio: false, isMarketHeld: () => false }, details: null }, h(MarketDetailPanel, { market: make('Alice', 0.2) })));
    const buyYes = () => screen.getByText('Buy Yes', { selector: 'div' }).parentElement.textContent;
    await settle();
    given(buyYes().includes('21.00¢'), 'with Yes selected it costs 21c');
    fireEvent.click(screen.getByText('No', { selector: 'button' }));
    await settle();
    expect(buyYes()).toContain('21.00¢');
  });

  broken('X-06', 'the estimated cost is at least the best offer the catalog already lists', () => {
    // A wide market whose listed price is the last trade, not the midpoint
    const m = make('wide', 0.3, { bestBid: 0.2, bestAsk: 0.6 });
    given(m.gammaBestAsk === 0.6 && Math.abs(m.spread - 0.4) < 1e-9, 'the offer and spread were read');
    expect(allInCost({ side: 'YES', dollars: 50, price: m.yesPrice, spread: m.spread }).fillPrice).toBeGreaterThanOrEqual(0.6);
  });

  broken('X-07', 'the spread column says where its number comes from', () => {
    const m = make('real', 0.5, { bestBid: 0.49, bestAsk: 0.51 });
    given(Math.abs(m.spread - 0.02) < 1e-9, 'the spread is the real one, from bid and ask');
    const { container } = render(h(SpreadCell, { market: m, cachedSpread: null }));
    expect(container.querySelector('[title]').title).not.toContain('Estimated from overround');
  });
});

describe('portfolio into sizing', () => {
  const settings = { bankroll: 1000, maxPositionPct: 20, maxTotalExposure: 60, correlationPenalty: true, minPracticalBet: 5 };
  const held = (id, size) => ({ token_id: `${id}-yes`, condition_id: `c-${id}`, current_size: size, avg_price: 0.5 });

  tested('X-08', 'the exposure limit still applies after one failed portfolio refresh', async () => {
    localStorage.setItem(WALLET, '0x' + 'a'.repeat(40));
    dataApiGet.mockResolvedValue({ ok: true, hasMore: false, rows: [held('Alice', 1200)] });
    const markets = [make('Alice', 0.5)];
    const { result } = renderHook(() => usePortfolio(markets));
    await waitFor(() => { given(Math.abs(result.current.summary.totalValue - 600) < 1, 'the $600 position is loaded'); });
    const size = () => applyPortfolioConstraints(150, make('zz-new', 0.5), result.current, settings, 'YES').adjustedDollars;
    given(size() === 0, 'the 60% limit is used up');
    dataApiGet.mockResolvedValue({ ok: false, status: 503, error: null });
    await act(async () => { await result.current.refreshPositions(); });
    expect(size()).toBe(0);
  });

  broken('X-09', 'an unrelated holding does not reduce a bet', () => {
    const end = new Date(Date.now() + 30 * 86400000).toISOString();
    const a = make('a', 0.5, { question: 'Who will win the Indiana primary?', endDate: end });
    const b = make('b', 0.5, { question: 'Who will get the virus vaccine contract?', endDate: end });
    const bet = (heldMarket) => {
      const positions = [{ market: heldMarket, side: 'YES', size: 100, currentValue: 50 }];
      const portfolio = { hasPortfolio: true, summary: { totalValue: 50 }, screenTrade: (m) => screenNewTrade(m, positions, []) };
      return applyPortfolioConstraints(100, b, portfolio, settings, 'YES').adjustedDollars;
    };
    given(bet(make('c', 0.5, { question: 'Which film gets the prize?', endDate: end })) === 100, 'another unrelated holding with the same end date does not reduce it');
    expect(bet(a)).toBe(100);
  });

  broken('X-10', 'adding markets to the catalog does not re-download the portfolio each time', async () => {
    localStorage.setItem(WALLET, '0x' + 'a'.repeat(40));
    const { rerender } = renderHook(({ m }) => usePortfolio(m), { initialProps: { m: [make('m0', 0.5)] } });
    await settle();
    dataApiGet.mockClear();
    for (let n = 2; n <= 11; n++) { rerender({ m: Array.from({ length: n }, (_, i) => make(`m${i}`, 0.5)) }); await settle(1); }
    expect(dataApiGet.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

describe('server replies into stored and displayed data', () => {
  /** A refresh manager whose catalog is `state.markets`, driven by hand. */
  const refresher = (markets) => {
    const state = { markets };
    const mgr = new RefreshManager({
      getCurrentMarkets: () => state.markets,
      onFullRefresh: (p) => { state.markets = p; },
      onPriceUpdate: (u) => { state.markets = state.markets.map((m) => (u.has(m.id) ? { ...m, ...u.get(m.id) } : m)); },
    });
    mgr.rebuildAssetIndex(markets);
    mgr._enabled = true;
    return { mgr, state };
  };

  broken('X-14', 'an error reply from the market server does not empty the catalog', async () => {
    const fetchStub = vi.fn(async () => new Response(JSON.stringify({ error: 'temporarily unavailable' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchStub);
    const { mgr, state } = refresher([make('Alice', 0.5), make('Bob', 0.5)]);
    await mgr._runTier3();
    given(fetchStub.mock.calls.length > 0, 'the refresh asked the (fake) server');
    expect(state.markets).toHaveLength(2);
  });

  broken('X-15', 'the journal settles an entry only from the market it was made in', async () => {
    localStorage.setItem('pm_kelly_journal', JSON.stringify([{ id: 'e1', marketId: '111', side: 'YES', estProb: 0.6, resolved: false, endDate: '2020-01-01T00:00:00Z' }]));
    given(getJournalEntries().length === 1, 'the entry was stored');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ id: '222', closed: true, outcomePrices: '["0","1"]' }))));
    const { fetchMarketById: realLookup } = await vi.importActual('../../api');
    await autoResolveJournal(async (id) => (await realLookup(id))?.markets?.[0] ?? null, { delayMs: 0 });
    expect(getJournalEntries()[0].resolved).toBe(false);
  });

  tested('X-16', 'one far-off order does not change what a holding is worth', async () => {
    localStorage.setItem(WALLET, '0x' + 'a'.repeat(40));
    dataApiGet.mockResolvedValue({ ok: true, hasMore: false, rows: [{ token_id: 'thin-yes', condition_id: 'c-thin', current_size: 1000, avg_price: 0.05 }] });
    const { mgr, state } = refresher([make('thin', 0.05)]);
    const { result, rerender } = renderHook(({ m }) => usePortfolio(m), { initialProps: { m: state.markets } });
    await waitFor(() => { given(Math.abs(result.current.summary.totalValue - 50) < 0.01, 'the holding is worth $50'); });
    mgr._batcher = new PriceUpdateBatcher((b) => mgr._flushPriceUpdates(b));
    const stream = new WebSocketPriceStream({ onPriceChange: (id, u) => mgr._batcher.enqueue(id, u), onResolution: () => {}, onNewMarket: () => {}, onStatusChange: () => {} });
    stream._emitQuote('thin-yes', '0.01', '0.99', '1'); // someone leaves a 1c bid and a 99c offer
    mgr._batcher._flush();
    rerender({ m: state.markets });
    await settle();
    expect(result.current.summary.totalValue).toBeLessThan(100);
  });

  broken('X-17', 'two books that each hold $600 of orders get the same depth adjustment', () => {
    const m = make('cheap', 0.01, { volume: 1_000_000 });
    const text = (book) => { const { container } = render(h(VolumeEfficiencyCard, { market: m, bookData: book })); const t = container.textContent; cleanup(); return t; };
    const cheap = text({ bids: [{ price: '0.01', size: '60000' }], asks: [] }); // $600
    const thin = text({ bids: [{ price: '0.5', size: '1200' }], asks: [] }); // also $600
    expect(cheap).toBe(thin);
  });
});

describe('download into processing into filters', () => {
  const r = rng(33); const pick = (...xs) => xs[Math.floor(r() * xs.length)];
  const random = (i) => raw(`r${i}`, 0.01 + r() * 0.98, {
    category: pick(undefined, null, 'Crypto', 'us-current-affairs', 'Weather', 'NEW'), feesEnabled: pick(true, false), feeSchedule: pick(undefined, null, { rate: 0.05, exponent: 1, rebateRate: 0.25 }),
    bestBid: pick(undefined, 0.2, '0.3'), bestAsk: pick(undefined, 0.4, '0.5'), feeType: pick(undefined, 'crypto_fees_v2', 'odd'), endDate: pick(undefined, '2027-06-01T00:00:00Z', 'soon'),
    question: pick('Will Bitcoin hit $100k by March?', 'Will the Lakers win?', 'Ceasefire for 30 consecutive days?', 'Will A and B and C happen?'), description: pick(undefined, '', 'Resolves YES if at least 3 of 5 happen by June 1, 2027.'),
    events: pick(undefined, [], [{ slug: 'e', tags: [{ slug: 'sports' }] }], [{ slug: 'e' }]),
  });

  broken('X-18', 'an open market is compared with past markets of its own category', () => {
    const differs = [];
    for (const question of ['Will Pete Hegseth leave office?', 'Will the ceasefire hold?', 'Will Coinbase list the token?', 'Will Bitcoin hit $100k?', 'Will the Lakers win?',
      'Who wins the World Cup?', 'Will Dogecoin hit $1?', 'Will Drake release a song?']) {
      const lookedUpAs = processMarket(raw('m', 0.5, { question, category: undefined })).category;
      const { byCategory } = computeBaseRates([raw('m', 1, { question, closed: true, resolvedBy: '0x1' })]);
      given(Object.keys(byCategory).length === 1, 'the resolved copy was counted');
      const filedAs = Object.keys(byCategory)[0];
      if (filedAs !== lookedUpAs) differs.push(`${question} filed under ${filedAs}, looked up under ${lookedUpAs}`);
    }
    expect(differs).toEqual([]);
  });

  tested('X-11', 'validating a market changes nothing that processing reads (3,000 random markets)', () => {
    vi.useFakeTimers({ now: new Date('2027-01-01T00:00:00Z') }); // both runs must see the same time
    for (let i = 0; i < 3000; i++) {
      const m = random(i); const [parsed] = parseGammaMarkets([structuredClone(m)]);
      const [a, b] = [processMarket(m), processMarket(parsed)];
      expect(b).toEqual(a);
    }
  });

  tested('X-12', 'a processed market survives the trip back from the worker (3,000 random markets)', () => {
    for (let i = 0; i < 3000; i++) { const m = processMarket(random(i)); expect(structuredClone(m)).toEqual(m); }
  });

  tested('X-13', 'every category given to a market can be ticked in the filter (3,000 random markets)', () => {
    for (let i = 0; i < 3000; i++) expect(ALL_CATEGORIES).toContain(processMarket(random(i)).category);
  });
});

