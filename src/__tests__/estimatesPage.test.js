// @vitest-environment jsdom
/** The page that compares the user's estimates with the market, inside the real App. */
import { createElement as h, useState } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react';

const ctl = vi.hoisted(() => ({ markets: [], fetchClosedMarkets: null }));
ctl.fetchClosedMarkets = vi.fn();
vi.mock('../api', async (original) => ({ ...(await original()), fetchClosedMarkets: (...a) => ctl.fetchClosedMarkets(...a), fetchOrderBook: vi.fn(async () => null), fetchPriceHistory: vi.fn(async () => null) }));
vi.mock('../dataApi', async (original) => ({ ...(await original()), dataApiGet: vi.fn(async () => ({ ok: true, hasMore: false, rows: [] })) }));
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
  useAutoRefresh: () => ({ autoRefreshEnabled: false, toggleAutoRefresh: () => {}, wsStatus: 'off', toasts: [], removeToast: () => {}, handleManualRefresh: () => {}, pricesDirtyRef: { current: false }, pendingPriceUpdatesRef: { current: new Map() } }),
}));
vi.mock('recharts', () => Object.fromEntries(['AreaChart', 'Area', 'XAxis', 'YAxis', 'Tooltip', 'ResponsiveContainer', 'ReferenceLine', 'CartesianGrid'].map((n) => [n, () => null])));

import App from '../App';
import { saveEstimate, getEstimates } from '../estimates';

const DAY = 86400000;
const settle = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** An estimate saved two days ago on a market that ended yesterday. */
const save = (id, yes, yesPrice, over = {}) => saveEstimate(
  { id, question: `Will ${id} win?`, slug: `event-${id}`, outcomes: ['Yes', 'No'], yesPrice, noPrice: 1 - yesPrice, endDateIso: new Date(Date.now() - DAY).toISOString(), closed: false, ...over },
  { yes, side: 'YES', at: Date.now() - 2 * DAY });
const settled = (id, yesWon, over = {}) => ({
  id, question: `Will ${id} win?`, closed: true, outcomePrices: yesWon ? '["1","0"]' : '["0","1"]', closedTime: new Date(Date.now() - DAY).toISOString(),
  events: [{ id: `ev-${id}`, slug: `event-${id}` }], tags: [], ...over,
});
const openPage = async () => { render(h(App)); fireEvent.click(await screen.findByText('My Estimates')); await screen.findByText('Your estimates against the market', {}, { timeout: 5000 }); await settle(); };
const tile = (label) => screen.getByText(label).parentElement.textContent;

beforeEach(() => {
  localStorage.clear(); ctl.markets = [];
  ctl.fetchClosedMarkets.mockReset().mockResolvedValue([]);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  for (const m of ['log', 'warn', 'error', 'debug', 'info']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('My Estimates', () => {
  it('says how to begin when nothing is saved, and asks Polymarket nothing', async () => {
    await openPage();
    expect(document.body.textContent).toMatch(/Not enough data/);
    expect(document.body.textContent).toMatch(/No estimates yet/);
    expect(ctl.fetchClosedMarkets).not.toHaveBeenCalled();
  });

  it('records outcomes when the app starts, without the page being open', async () => {
    save('1', 0.8, 0.6);
    ctl.fetchClosedMarkets.mockImplementation(async (ids) => ids.map((id) => settled(id, true)));
    render(h(App));
    await settle();
    expect(getEstimates('1').outcome.result).toBe('YES');
  });

  it('looks again when the page is opened', async () => {
    save('1', 0.8, 0.6);
    render(h(App)); await settle();
    expect(ctl.fetchClosedMarkets).toHaveBeenCalledTimes(1);
    ctl.fetchClosedMarkets.mockResolvedValue([settled('1', true)]);
    fireEvent.click(screen.getByText('My Estimates'));
    expect(await screen.findByText('Scored (1)', {}, { timeout: 5000 })).toBeTruthy();
  });

  it('looks again every five minutes, and never twice at the same time', async () => {
    save('1', 0.8, 0.6);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      let answer;
      ctl.fetchClosedMarkets.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
      await openPage(); // opening the page asks too, while the first request is still running
      fireEvent.click(screen.getByText('Checking...'));
      vi.advanceTimersByTime(5 * 60_000);
      expect(ctl.fetchClosedMarkets).toHaveBeenCalledTimes(1);
      await act(async () => answer([])); await settle();
      ctl.fetchClosedMarkets.mockResolvedValue([settled('1', true)]);
      vi.advanceTimersByTime(5 * 60_000); await settle();
      expect(ctl.fetchClosedMarkets).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Scored (1)')).toBeTruthy(); // the open page shows it straight away
      vi.advanceTimersByTime(5 * 60_000); await settle();
      expect(ctl.fetchClosedMarkets).toHaveBeenCalledTimes(2); // nothing is waiting any more
    } finally { vi.useRealTimers(); }
  });

  it('shows both squared errors, the difference, the interval and the number of groups', async () => {
    save('1', 0.8, 0.6); save('2', 0.3, 0.4); save('3', 0.5, 0.2);
    ctl.fetchClosedMarkets.mockResolvedValue([settled('1', true), settled('2', false), settled('3', false, { events: [{ id: 'ev-2', slug: 'event-2' }] })]);
    await openPage();
    expect(tile('Your squared error')).toContain('0.1050'); //   (0.04 + (0.09 + 0.25) / 2) / 2
    expect(tile('Market\'s squared error')).toContain('0.1300'); // (0.16 + (0.16 + 0.04) / 2) / 2
    expect(tile('Difference (yours − market\'s)')).toContain('−0.0250');
    expect(tile('95% interval')).toMatch(/−\d\.\d{4} to \+\d\.\d{4}/);
    expect(tile('Independent groups')).toMatch(/2.*3 markets/);
    expect(document.body.textContent).toMatch(/Not enough data/);
    expect(document.body.textContent).not.toMatch(/Your estimates were more accurate|The market was more accurate/);
  });

  it('says who was more accurate once the interval leaves out zero', async () => {
    const run = async (yes, wins) => {
      localStorage.clear();
      const ids = Array.from({ length: 300 }, (_, i) => String(i + 1));
      for (const id of ids) save(id, yes, 0.5);
      ctl.fetchClosedMarkets.mockImplementation(async (asked) => asked.map((id) => settled(id, Number(id) <= wins)));
      await openPage(); await settle(100);
      const text = document.body.textContent; cleanup(); return text;
    };
    const better = await run(0.7, 210);
    expect(better).toContain('Your estimates were more accurate than the market');
    expect(better).not.toContain('Not enough data');
    expect(await run(0.3, 150)).toContain('The market was more accurate than your estimates');
  });

  it('may be looked at as often as you like, and says how long a verdict takes', async () => {
    save('1', 0.8, 0.6); await openPage();
    const text = document.body.textContent.replace(/\s+/g, ' ');
    expect(text).toMatch(/Look as often as you like/); expect(text).toMatch(/5%/);
    expect(text).toMatch(/5-point advantage near 50¢ .*2,800 groups/); expect(text).toMatch(/10-point one .*700/);
    expect(text).not.toMatch(/Decide in advance|1 time in 5/);
  });

  it('a market that settled before its scheduled end is shown, and says from when it counts', async () => {
    const end = new Date(Date.now() + 30 * DAY).toISOString();
    save('1', 0.8, 0.6, { endDateIso: end }); save('2', 0.8, 0.6);
    ctl.fetchClosedMarkets.mockResolvedValue([settled('1', true), settled('2', true)]);
    await openPage();
    expect(screen.getByText('Will 1 win?').closest('tr').textContent).toContain(`from ${new Date(end).toLocaleDateString([], { dateStyle: 'medium' })}`);
    expect(screen.getByText('Will 2 win?').closest('tr').textContent).toContain('counted');
    expect(tile('Independent groups')).toMatch(/1.*From 1 market\. 1 more settled market does not count yet\./);
  });

  it('starts to count a market when its scheduled end passes while the page is open', async () => {
    save('1', 0.8, 0.6, { endDateIso: new Date(Date.now() + 1500).toISOString() });
    ctl.fetchClosedMarkets.mockResolvedValue([settled('1', true)]);
    vi.useFakeTimers({ toFake: ['setInterval', 'Date'], shouldAdvanceTime: true });
    try {
      await openPage();
      expect(tile('Independent groups')).toMatch(/groups0/);
      await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
      expect(tile('Independent groups')).toMatch(/groups1/);
    } finally { vi.useRealTimers(); }
  });

  it('lists each scored market with the saved price, and every version of an estimate', async () => {
    save('1', 0.7, 0.55); save('1', 0.8, 0.6);
    ctl.fetchClosedMarkets.mockResolvedValue([settled('1', true)]);
    await openPage();
    const row = screen.getByText('Will 1 win?').closest('tr');
    expect(row.textContent).toContain('80.0%'); expect(row.textContent).toContain('60.0%'); expect(row.textContent).toContain('Yes');
    fireEvent.click(within(row).getByText('2 versions'));
    expect(document.body.textContent).toContain('70.0%'); expect(document.body.textContent).toContain('55.0%');
  });

  it('shows what is waiting and what was left out, and why', async () => {
    save('1', 0.8, 0.6); save('2', 0.3, 0.4);
    ctl.fetchClosedMarkets.mockResolvedValue([settled('2', true, { outcomePrices: '["0.5","0.5"]', umaResolutionStatus: 'resolved' })]);
    await openPage();
    expect(screen.getByText(/Waiting for an outcome \(1\)/)).toBeTruthy();
    expect(screen.getByText(/Left out \(1\)/)).toBeTruthy();
    expect(document.body.textContent).toMatch(/50\/50/);
  });

  it('says when outcomes could not be looked up or saved text could not be read', async () => {
    save('1', 0.8, 0.6);
    localStorage.setItem('pm_estimates:9', 'broken');
    ctl.fetchClosedMarkets.mockRejectedValue(new Error('HTTP 503'));
    await openPage();
    expect(document.body.textContent).toMatch(/Some outcomes could not be looked up/);
    expect(document.body.textContent).toMatch(/1 saved record could not be read/);
    expect(localStorage.getItem('pm_estimates:9')).toBe('broken');
  });
});
