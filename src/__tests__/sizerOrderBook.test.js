// @vitest-environment jsdom
/**
 * The sizer needs a current order book: no suggested bet, with the reason,
 * while it is loading, missing, out of date or without sellers. The App tests
 * run the real App with the market download and the live stream replaced.
 */
import { createElement as h, useState } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, fireEvent, cleanup, screen } from '@testing-library/react';

const ctl = vi.hoisted(() => ({ markets: [], pending: { current: new Map() } }));
ctl.fetchOrderBook = vi.fn();
vi.mock('../api', async (original) => ({ ...(await original()), fetchOrderBook: (...a) => ctl.fetchOrderBook(...a), fetchPriceHistory: vi.fn(async () => null) }));
vi.mock('../TradeFlowEngine', async (original) => ({
  ...(await original()), fetchMarketTrades: vi.fn(async () => null), fetchLeaderboard: vi.fn(async () => null), fetchTopHolders: vi.fn(async () => null),
}));
vi.mock('../hooks/useMarkets', () => ({
  useMarkets: () => {
    const [rawMarkets, setRawMarkets] = useState(ctl.markets);
    return { rawMarkets, setRawMarkets, loading: false, error: null, progress: 0, lastFetch: null, baseRatesLoading: false, gammaRateLimited: false, refresh: () => {}, baseRatesRef: { current: null } };
  },
}));
vi.mock('../hooks/useAutoRefresh', () => ({
  useAutoRefresh: () => ({ autoRefreshEnabled: false, toggleAutoRefresh: () => {}, wsStatus: 'off', handleManualRefresh: () => {}, pricesDirtyRef: { current: false }, pendingPriceUpdatesRef: ctl.pending }),
}));
vi.mock('recharts', () => Object.fromEntries(['AreaChart', 'Area', 'XAxis', 'YAxis', 'Tooltip', 'ResponsiveContainer', 'ReferenceLine', 'CartesianGrid'].map((n) => [n, () => null])));

import App from '../App';
import KellyCalculator from '../components/KellyCalculator';
import { orderBookProblem } from '../utils/orderBookStatus';
import { processMarket } from '../processMarket';
import { makeMarket } from './helpers/marketFixtures';

let seq = 0;
/** A new market each time: books are cached per token across tests. */
const make = (yes) => {
  const id = `mkt${++seq}`;
  return processMarket(makeMarket({
    id, question: `Will ${id} win?`, clobTokenIds: JSON.stringify([`${id}-yes`, `${id}-no`]), conditionId: `c-${id}`,
    outcomePrices: JSON.stringify([yes.toFixed(3), (1 - yes).toFixed(3)]), description: 'Simple.', volume: 50000, volume24hr: 5000,
  }));
};
const around = (price) => ({ bids: [{ price: price - 0.005, size: 100000 }], asks: [{ price: price + 0.005, size: 100000 }] });
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const tick = async (id, yes) => { ctl.pending.current.set(id, { yesPrice: yes, noPrice: 1 - yes }); await settle(1100); };
const header = async () => (await screen.findByText('Position Sizer (Kelly)', {}, { timeout: 5000 })).parentElement.textContent;
/** Enter an estimate for Yes in the open market's sizer, then collapse it again. */
const enterEstimate = (pct) => {
  fireEvent.click(screen.getByText('Position Sizer (Kelly)'));
  fireEvent.change(document.querySelector('input[type="range"][min="1"][max="99"]'), { target: { value: String(pct) } });
  fireEvent.click(screen.getByText('Position Sizer (Kelly)'));
};
const reload = async () => { fireEvent.click(screen.getByTitle('Refresh')); await settle(); };
const openApp = async (market) => {
  ctl.markets = [market];
  render(h(App));
  await settle();
  fireEvent.click(screen.getByText(market.question, { selector: 'a' }).closest('.market-row').firstChild);
  await header();
  await settle();
};

beforeEach(() => {
  localStorage.clear();
  ctl.pending.current = new Map();
  ctl.fetchOrderBook.mockReset().mockResolvedValue(null);
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb) { this.cb = cb; }
    observe(target) { this.cb([{ target, contentRect: { width: 1200, height: 800 }, borderBoxSize: [{ blockSize: 44, inlineSize: 1200 }] }], this); }
    unobserve() {} disconnect() {}
  });
  for (const m of ['log', 'warn', 'error', 'debug', 'info']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the open market in the App', () => {
  it('a price move, then a reloaded book, gives the bet a fresh load would suggest', async () => {
    const alice = make(0.85);
    ctl.fetchOrderBook.mockResolvedValue(around(0.85));
    await openApp(alice);
    enterEstimate(90);
    const before = await header();
    expect(before).toMatch(/\$\d+ suggested/);

    await tick(alice.id, 0.7);
    await settle(2500); // the app has asked for a new book by now, and it does not fit either
    expect(await header()).toMatch(/no bet: The order book is out of date: the price is 70\.0¢/);
    ctl.fetchOrderBook.mockResolvedValue(around(0.7));
    await reload();
    const moved = await header();
    cleanup();

    const fresh = make(0.7);
    ctl.fetchOrderBook.mockResolvedValue(around(0.7));
    await openApp(fresh);
    enterEstimate(90);
    expect(moved).toBe(await header());
    expect(moved).not.toBe(before);
    expect(moved).not.toContain('no bet');
  }, 15_000);

  it('no bet while the book loads, when it fails, and when there is none', async () => {
    let resolve;
    ctl.fetchOrderBook.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    await openApp(make(0.85));
    enterEstimate(90);
    expect(await header()).toContain('no bet: The order book is loading.');
    await act(async () => { resolve(null); });
    expect(await header()).toContain('no bet: The order book could not be loaded.');
    ctl.fetchOrderBook.mockRejectedValueOnce(new Error('offline'));
    await reload();
    expect(await header()).toContain('no bet: The order book could not be loaded.');
    ctl.fetchOrderBook.mockResolvedValue(around(0.85));
    await reload();
    expect(await header()).toMatch(/\$\d+ suggested/);
    // Last, because the app does not ask again for a book that does not exist (missingBooks.test.js)
    ctl.fetchOrderBook.mockResolvedValue({ bids: [], asks: [], none: true });
    await reload();
    expect(await header()).toContain('no bet: Polymarket has no order book for this market.');
  }, 15_000);

  it('no bet once the book is more than 60 seconds old, until it is reloaded', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    ctl.fetchOrderBook.mockResolvedValue(around(0.85));
    await openApp(make(0.85));
    enterEstimate(90);
    ctl.fetchOrderBook.mockResolvedValue(null); // no reload works
    vi.setSystemTime(Date.now() + 59_000);
    await settle(1100);
    expect(await header()).toMatch(/\$\d+ suggested/);
    vi.setSystemTime(Date.now() + 2_000);
    await settle(1100);
    expect(await header()).toContain('no bet: The order book is out of date: it is more than 60 seconds old.');
    ctl.fetchOrderBook.mockResolvedValue(around(0.85));
    await reload();
    expect(await header()).toMatch(/\$\d+ suggested/);
  }, 15_000);
});

describe('orderBookProblem', () => {
  const check = (over) => orderBookProblem({ book: around(0.5), token: '1', price: 0.5, failed: false, expired: false, ...over });

  it('accepts a price up to 1c outside the best bid and offer', () => {
    const book = { bids: [{ price: 0.4, size: 1 }], asks: [{ price: 0.42, size: 1 }] };
    for (const price of [0.39, 0.4, 0.41, 0.43]) expect(check({ book, price })).toBeNull();
    for (const price of [0.38, 0.45]) expect(check({ book, price })).toContain('out of date');
  });

  it('with one side empty, only the other side bounds the price', () => {
    expect(check({ book: { bids: [], asks: [{ price: 0.3, size: 1 }] }, price: 0.02 })).toBeNull();
    expect(check({ book: { bids: [{ price: 0.39, size: 1 }], asks: [] }, price: 0.4 })).toBeNull();
    expect(check({ book: { bids: [], asks: [{ price: 0.3, size: 1 }] }, price: 0.6 })).toContain('offer are none and 30.0¢');
  });
});

describe('a book with one side empty', () => {
  // $1,000 bankroll; the estimate is entered on the slider
  const sizer = (yesPrice, estimate, props) => {
    render(h(KellyCalculator, { market: { id: 'm', question: '?', yesPrice, noPrice: 1 - yesPrice, flb: { bestSide: 'YES' } }, ...props }));
    fireEvent.click(screen.getByText('expand'));
    fireEvent.change(screen.getByRole('slider'), { target: { value: String(estimate) } });
    return document.body.textContent;
  };

  it('nobody selling: no bet, on either side of the market', () => {
    expect(sizer(0.4, 60, { bookData: { bids: [{ price: 0.39, size: 500 }], asks: [] } })).toContain('Nobody is selling Yes shares');
    fireEvent.click(screen.getByText(/^Buy No/));
    expect(document.body.textContent).not.toContain('Nobody is selling');
  });

  it('nobody bidding: buying costs the offer, not the quoted price', () => {
    const text = sizer(0.02, 10, { bookData: { bids: [], asks: [{ price: 0.3, size: 10000 }] } });
    expect(text).toContain('No Suggested Bet');
    expect(text).toContain('a share costs 30.00c');
  });

  it('nobody bidding on Yes means nobody is selling No', () => {
    sizer(0.02, 10, { bookData: { bids: [], asks: [{ price: 0.3, size: 10000 }] } });
    fireEvent.click(screen.getByText(/^Buy No/));
    expect(document.body.textContent).toContain('Nobody is selling No shares');
  });
});
