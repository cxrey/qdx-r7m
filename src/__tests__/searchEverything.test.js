// @vitest-environment jsdom
/**
 * The text search in the real App: it finds every open market, says what it
 * searched, never hides a match without saying so, and leaves saved data alone.
 * The website is replaced by a list of events that it serves like the real one.
 */
import { createElement as h, useState } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, fireEvent, cleanup, screen } from '@testing-library/react';

const ctl = vi.hoisted(() => ({ markets: [], refresh: async () => {}, pending: { current: new Map() }, options: null }));
vi.mock('../api', async (original) => ({ ...(await original()), fetchOrderBook: vi.fn(async () => null), fetchPriceHistory: vi.fn(async () => null) }));
vi.mock('../dataApi', async (original) => ({ ...(await original()), dataApiGet: vi.fn(async () => ({ ok: true, hasMore: false, rows: [] })) }));
vi.mock('../TradeFlowEngine', async (original) => ({
  ...(await original()), fetchMarketTrades: vi.fn(async () => null), fetchLeaderboard: vi.fn(async () => null), fetchTopHolders: vi.fn(async () => null),
}));
vi.mock('../hooks/useMarkets', () => ({
  useMarkets: () => {
    const [rawMarkets, setRawMarkets] = useState(ctl.markets);
    return { rawMarkets, setRawMarkets, loading: false, error: null, progress: 0, lastFetch: null, noteRefreshed: () => {}, refresh: ctl.refresh };
  },
}));
vi.mock('../hooks/useAutoRefresh', () => ({
  useAutoRefresh: (options) => {
    ctl.options = options;
    return { autoRefreshEnabled: false, toggleAutoRefresh: () => {}, wsStatus: 'off', handleManualRefresh: ctl.refresh, handleHistoryPrice: () => {}, pricesDirtyRef: { current: false }, pendingPriceUpdatesRef: ctl.pending };
  },
}));
vi.mock('recharts', () => Object.fromEntries(['AreaChart', 'Area', 'XAxis', 'YAxis', 'Tooltip', 'ResponsiveContainer', 'ReferenceLine', 'CartesianGrid'].map((n) => [n, () => null])));

const { searchedFor } = vi.hoisted(() => ({ searchedFor: vi.fn() }));
vi.mock('../utils/marketSearch', async (original) => { const real = await original(); return { ...real, searchMarkets: (...args) => { searchedFor(...args); return real.searchMarkets(...args); } }; });

import App from '../App';
import { processMarket } from '../processMarket';
import { resetGammaPause } from '../gammaPause';
import { makeMarket } from './helpers/marketFixtures';

const raw = (id, question, over = {}) => makeMarket({
  id, question, slug: `m-${id}`, clobTokenIds: JSON.stringify([`${id}y`, `${id}n`]), conditionId: `c${id}`, outcomePrices: '["0.4","0.6"]', volume: 40, volume24hr: 4, description: `The rules of ${id}.`, ...over,
});
const event = (id, title, markets, over = {}) => ({ id: String(id), slug: `event-${id}`, title, startDate: new Date().toISOString(), active: true, closed: false, tags: [], markets, ...over });
const loaded = (id, question, over = {}) => processMarket({ ...raw(id, question, { volume: 50_000, ...over }), events: [event(id, over.eventTitle ?? question, [])] });

const FIGHT = event(77, 'Fight Night: Randy Brown vs. Jacobe Smith', [raw('901', 'Fight to go the distance?'), raw('902', 'Who will win?')]);
let site; // { events, answer(url, n), requests }
const lists = () => site.requests.filter((u) => u.includes('/events/keyset'));

const wait = (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** Up to 8 seconds for `check`; the simulated page draws slowly. */
const until = async (check) => { for (let i = 0; i < 80 && !check(); i++) await wait(100); expect(check()).toBeTruthy(); };
const box = () => screen.getByPlaceholderText(/Search markets/);
const type = (value) => fireEvent.change(box(), { target: { value } });
const status = () => screen.queryAllByRole('status').map((s) => s.textContent).filter(Boolean).join(' ');
const looking = () => document.querySelector('[data-search-looking]');
const showThem = () => document.querySelector('[data-search-show-hidden]');
const rows = () => [...document.querySelectorAll('.market-row > :first-child a')].map((a) => a.textContent);
const row = (question) => screen.getByText(question, { selector: 'a' }).closest('.market-row');
const searched = async (text) => { type(text); await wait(350); await until(() => status() && !looking()); };

beforeEach(() => {
  localStorage.clear(); resetGammaPause();
  Object.assign(ctl, { markets: [loaded('1', 'Will Ana win?'), loaded('2', 'Will Ana Brown resign?', { volume: 200 })], refresh: vi.fn(async () => {}) });
  ctl.pending.current = new Map();
  site = { events: [FIGHT], answer: null, requests: [] };
  vi.stubGlobal('fetch', vi.fn(async (url, { signal } = {}) => {
    site.requests.push(String(url));
    const special = await site.answer?.(String(url), site.requests.length);
    signal?.throwIfAborted();
    if (special) return special;
    if (String(url).includes('/events/keyset')) {
      const q = new URL(url, 'http://x').searchParams;
      const events = site.events.filter((e) => (!q.has('start_date_min') || e.startDate >= q.get('start_date_min')) && (!q.has('start_date_max') || e.startDate <= q.get('start_date_max')));
      return new Response(JSON.stringify({ events, next_cursor: null }));
    }
    const id = String(url).match(/\/markets\/(\d+)/)?.[1];
    const found = site.events.flatMap((e) => e.markets).find((m) => m.id === id);
    return new Response(JSON.stringify(found ?? {}), { status: found || !id ? 200 : 404 });
  }));
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb) { this.cb = cb; }
    observe(target) { this.cb([{ target, contentRect: { width: 1200, height: 800 }, borderBoxSize: [{ blockSize: 44, inlineSize: 1200 }] }], this); }
    unobserve() {} disconnect() {}
  });
  for (const m of ['log', 'warn', 'error', 'debug', 'info']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a market that the app had not loaded', () => {
  it('is found by words of its event\'s title, counted, and shown with one click', async () => {
    render(h(App));
    await searched('smith randy');
    expect(rows()).toEqual([]);
    // Not "or opened since": a market added to an older event is found only when the whole list is downloaded again
    expect(status()).toMatch(/^Searched 4 markets\. That includes all that were open at \d+:\d\d [AP]M\.Your filters/);
    expect(status()).toContain('Your filters hide 2 matching markets.');
    expect(screen.getByText('Your filters hide all 2 matching markets.')).toBeTruthy();
    fireEvent.click(showThem());
    expect(rows().sort()).toEqual(['Fight to go the distance?', 'Who will win?']);
    // The question alone would not say which fight
    expect(row('Who will win?').textContent).toContain('Fight Night: Randy Brown vs. Jacobe Smith');
    expect(document.body.textContent).toContain('2 results');
  }, 20_000);

  it('nothing that was typed is sent', async () => {
    render(h(App));
    await searched('smith randy');
    expect(lists().length).toBeGreaterThan(0);
    for (const url of site.requests) expect(decodeURIComponent(url)).not.toMatch(/smith|randy/i);
  }, 20_000);

  it('the list is downloaded once, for the first search and not before', async () => {
    render(h(App));
    await wait(600);
    expect(lists()).toHaveLength(0);
    await searched('smith');
    const n = lists().length;
    await searched('randy');
    await searched('brown');
    expect(lists()).toHaveLength(n);
  }, 20_000);

  it('gets live prices, and stays in sight when it is resolved', async () => {
    render(h(App));
    await searched('distance');
    fireEvent.click(showThem());
    expect(row('Fight to go the distance?').textContent).toContain('40.0¢');
    ctl.pending.current.set('901', { yesPrice: 0.7, noPrice: 0.3 });
    await until(() => row('Fight to go the distance?').textContent.includes('70.0¢'));
    act(() => ctl.options.onResolved('901'));
    expect(rows()).toEqual(['Fight to go the distance?']);
  }, 20_000);

  it('is searched together with the loaded ones, once for each change of prices', async () => {
    render(h(App));
    await searched('distance');
    fireEvent.click(showThem());
    searchedFor.mockClear();
    ctl.pending.current.set('901', { yesPrice: 0.7, noPrice: 0.3 });
    ctl.pending.current.set('1', { yesPrice: 0.7, noPrice: 0.3 });
    await until(() => row('Fight to go the distance?').textContent.includes('70.0¢'));
    const lists = searchedFor.mock.calls.map(([markets]) => markets);
    expect(lists.map((markets) => markets.length)).toEqual([2, 2]); // the loaded ones, and the others
    expect(lists[0].find((m) => m.id === '1').yesPrice).toBe(0.7);
  }, 20_000);

  it('shows its rules when it is opened, and says so if they cannot be loaded', async () => {
    let fail = true;
    site.answer = (url) => (fail && url.includes('/markets/901') ? new Response('', { status: 500 }) : null);
    render(h(App));
    await searched('distance');
    fireEvent.click(showThem());
    fireEvent.click(row('Fight to go the distance?').firstChild);
    await until(() => document.body.textContent.includes('The rules could not be loaded'));
    fail = false;
    // The order book and the price history of this made-up website cannot be loaded either
    const rules = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Try again' && b.parentElement.textContent.includes('The rules'));
    fireEvent.click(rules);
    await until(() => document.body.textContent.includes('The rules of 901.'));
  }, 20_000);
});

describe('what the filters hide', () => {
  it('loaded markets are there at once, and one that the filters hide is counted at once', async () => {
    site.answer = () => new Promise(() => {}); // the website does not answer
    render(h(App));
    type('ana');
    await wait(400);
    expect(looking()).toBeTruthy();
    expect(rows()).toEqual(['Will Ana win?']);
    expect(status()).toContain('Your filters hide 1 matching market.');
    fireEvent.click(showThem());
    expect(rows().sort()).toEqual(['Will Ana Brown resign?', 'Will Ana win?']);
    expect(status()).toContain('1 of the markets below do not pass your filters.');
    fireEvent.click(screen.getByText('Hide them'));
    expect(rows()).toEqual(['Will Ana win?']);
  }, 20_000);

  it('the filters hold again after one is changed, and after the search is cleared, but not after sorting', async () => {
    render(h(App));
    await searched('ana');
    fireEvent.click(showThem());
    fireEvent.change(document.querySelector('select'), { target: { value: 'volume' } });
    expect(rows()).toHaveLength(2);
    fireEvent.click(screen.getByLabelText('Politics'));
    expect(rows()).toEqual([]);
    expect(status()).toContain('Your filters hide 2 matching markets.');
    fireEvent.click(showThem());
    expect(rows()).toHaveLength(2);
    fireEvent.click(screen.getByLabelText('Politics'));
    type(''); await wait(350);
    expect(rows()).toEqual(['Will Ana win?']);
    expect(status()).toBe('');
  }, 20_000);

  it('nothing is said when they hide nothing', async () => {
    render(h(App));
    await searched('ana win');
    expect(rows()).toEqual(['Will Ana win?']);
    expect(status()).not.toContain('filters');
    await searched('zebra');
    expect(document.body.textContent).toContain('No open market has these words');
  }, 20_000);
});

describe('when the website does not cooperate', () => {
  it('a failure: the loaded markets are searched, it says so, and "Try again" does', async () => {
    let fail = true;
    site.answer = (url) => (fail && url.includes('keyset') ? new Response('', { status: 500 }) : null);
    render(h(App));
    await searched('ana');
    expect(rows()).toEqual(['Will Ana win?']);
    expect(status()).toContain('Searched only 2 markets. The list of all other open markets could not be downloaded.');
    fail = false;
    fireEvent.click(screen.getByText('Try again'));
    await until(() => status().includes('Searched 4 markets'));
  }, 20_000);

  it('told to slow down: nothing more is asked, whatever is typed or clicked, until the time is over', async () => {
    site.answer = (url) => (url.includes('keyset') ? new Response('', { status: 429, headers: { 'retry-after': '120' } }) : null);
    render(h(App));
    await searched('ana');
    expect(rows()).toEqual(['Will Ana win?']);
    expect(status()).toContain('Polymarket asked for fewer requests, so the download has stopped.');
    expect(status()).toMatch(/Continue in 1[12]\d s/);
    const n = lists().length;
    expect(n).toBeLessThanOrEqual(5);
    await searched('brown');
    fireEvent.click(screen.getByText(/Continue in/));
    fireEvent.click(screen.getByText('Refresh'));
    await wait(500);
    expect(lists()).toHaveLength(n);
  }, 20_000);
});

describe('links and numbers', () => {
  it.each(['https://polymarket.com/sports/nfl/nfl-was-jax-2027-01-03', 'https://polymarket.com/sports/nfl', 'https://example.com/x'])('typing %s does not download the list', async (link) => {
    render(h(App));
    type(link);
    await wait(1200);
    expect(lists()).toHaveLength(0);
  }, 20_000);

  it('pasting a sports link opens the event it names, with every market of it', async () => {
    site.answer = (url) => (url.includes('/events?slug=event-77') ? new Response(JSON.stringify([FIGHT])) : null);
    render(h(App));
    fireEvent.paste(box(), { clipboardData: { getData: () => 'https://polymarket.com/sports/ufc/event-77' } });
    await until(() => rows().length === 2);
    expect(document.body.textContent).toContain('Direct lookup result');
  }, 20_000);

  it('the text of a link is not searched for: the market it names comes first, the others stay listed', async () => {
    ctl.markets = [loaded('1', 'Will Ana win?', { volume24hr: 9 }), loaded('2', 'Will it rain?')];
    render(h(App));
    fireEvent.paste(box(), { clipboardData: { getData: () => 'https://polymarket.com/sports/ufc/event-2' } });
    await wait(800);
    expect(rows()).toEqual(['Will it rain?', 'Will Ana win?']);
    // Only whether the market that is now open has closed
    expect(site.requests.filter((u) => u.includes('gamma'))).toEqual([expect.stringMatching(/^\/gamma-api\/markets\?closed=true&include_tag=true&limit=100&id=2&_=\d+$/)]);
  }, 20_000);

  it('a link to a page of many events says that it names none', async () => {
    render(h(App));
    fireEvent.paste(box(), { clipboardData: { getData: () => 'https://polymarket.com/sports/nfl/games' } });
    await wait(400);
    expect(document.body.textContent).toContain('This link is not to an event or a market.');
    expect(site.requests).toEqual([]);
  }, 20_000);

  it('a number that is no market\'s ID is searched for as a word', async () => {
    ctl.markets = [loaded('1', 'Will Bitcoin reach $75,000?'), loaded('2', 'Will Ana win?')];
    render(h(App));
    type('75000');
    await until(() => rows().length === 1 && rows()[0].includes('Bitcoin'));
  }, 20_000);

  it('one letter searches the loaded markets only', async () => {
    render(h(App));
    type('a');
    await wait(600);
    expect(rows()).toEqual(['Will Ana win?']);
    expect(status()).toContain('Type 2 or more characters to search all open markets.');
    expect(lists()).toHaveLength(0);
  }, 20_000);
});

describe('what you saved', () => {
  it('is not touched by a search, and a position in a market found this way is saved like any other', async () => {
    const saved = JSON.stringify([{ id: 'manual-1', marketId: '1', side: 'YES', size: 100, entryPrice: 0.4, addedAt: 1, source: 'manual' }]);
    localStorage.setItem('polymarket-portfolio-manual', saved);
    // What the app knows of the results of your markets is not something you saved
    const all = () => JSON.stringify({ ...localStorage, pm_watched_results: undefined });
    const before = all();
    render(h(App));
    await searched('distance');
    fireEvent.click(showThem());
    expect(all()).toBe(before);
    fireEvent.click(row('Fight to go the distance?').querySelector('button[title="Add to portfolio"]'));
    fireEvent.click(screen.getByText('Add', { selector: 'button' }));
    const now = JSON.parse(localStorage.getItem('polymarket-portfolio-manual'));
    expect(now[0]).toEqual(JSON.parse(saved)[0]);
    expect(now[1]).toMatchObject({ marketId: '901', side: 'YES', size: 10, entryPrice: 0.4 });
  }, 20_000);
});
