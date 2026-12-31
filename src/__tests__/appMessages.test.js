// @vitest-environment jsdom
/** What the running app tells the user, and what it does not: one part for each approved row of pull request 1. */
import { createElement as h, StrictMode } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react';

vi.mock('../hooks/useMarkets', () => import('./helpers/app').then((m) => m.useMarketsMock));
vi.mock('../components/FilterPanel', () => import('./helpers/app').then((m) => m.filterPanelMock));
vi.mock('recharts', () => import('./helpers/app').then((m) => m.rechartsMock));

import App from '../App';
// Loaded when first opened, which takes real time that the tests' clock does not have
import '../components/EstimatesPage';
import '../components/KellyCalculator';
import '../components/MarketDetailPanel';
import { messages } from '../messages';
import { getEstimates, saveEstimate, updateOutcomes } from '../estimates';
import { namesOf, yourMarkets } from '../yourMarkets';
import { resetGammaPause } from '../gammaPause';
import {
  ctl, site, setUp, loaded, raw, wait, until, setHidden, resolveLive, price, closeOnSite, paste, rows, rowOf, openMarket, openTitle, popups, historyButton, text, hold, box,
} from './helpers/app';

const T = 30_000;
/** The app, running and connected, with these markets loaded. */
async function run(markets) {
  ctl.markets = markets;
  render(h(App));
  await until(() => rows().length > 0 || markets.length === 0);
  await wait(500);
}
const many = (n, over) => Array.from({ length: n }, (_, i) => loaded(1001 + i, over));
const click = (element) => act(async () => { fireEvent.click(element); });
const button = (name) => screen.getByRole('button', { name });
const history = () => [...document.querySelectorAll('[data-history-entry]')].map((e) => e.querySelector('[data-history-text]').textContent);
const line = () => text('[data-left-line]');
const why = () => [...document.querySelectorAll('[data-left-market]')].map((e) => e.textContent);
const notice = () => text('[data-panel-notice]');
const sizer = () => screen.queryByText('Position Sizer (Kelly)')?.closest('.rounded-lg').textContent;
const empty = () => text('[data-empty-list]');

beforeEach(() => { setUp(); resetGammaPause(); messages.close('resolved'); messages.close('estimate-lost'); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('nothing is said about', () => {
  it('other markets that resolve, new markets, and refreshes of the list', async () => {
    await run(many(5));
    for (const id of [1001, 1002, 1003]) await resolveLive(id, 'YES');
    site.events = [{ id: 'new', slug: 'new', title: 'New', tags: [], markets: [raw(2001)] }];
    await act(async () => { site.socket.onmessage({ data: JSON.stringify({ event_type: 'new_market' }) }); });
    await until(() => rows().includes('Will 2001 win?'));
    await ctl.setMarkets([...many(5).slice(3), loaded(2002)]);
    await wait(60_000);
    expect(popups()).toEqual([]);
    expect(messages.getState().list).toEqual([]);
    expect(historyButton().textContent).toBe('History');
    expect(document.body.textContent).not.toMatch(/resolved|discovered|[Cc]atalog/);
  }, T);

  it('live prices that stop or return', async () => {
    await run(many(3));
    await act(async () => { site.socket.onclose?.({ code: 1006 }); });
    await wait(60_000);
    expect(popups()).toEqual([]);
  }, T);
});

describe('row 12: a market you hold resolves', () => {
  it('is a strip at the bottom that covers nothing, 10 seconds later', async () => {
    hold(1001);
    await run(many(5));
    await wait(2_000);
    await resolveLive(1001, 'YES');
    await wait(9_000);
    expect(popups()).toEqual([]);
    await wait(2_000);
    expect(popups()).toEqual(['Will 1001 win? resolved: Yes won. You hold 120 Yes shares, now worth $120.']);
    const strip = document.querySelector('[data-pop-ups]');
    // The last item of the app's column, in the normal flow: it takes room from the table instead of lying on it
    expect(strip.parentElement.lastElementChild).toBe(strip);
    expect(strip.parentElement.className).toMatch(/h-screen flex flex-col/);
    expect(strip.className).not.toMatch(/fixed|absolute|sticky/);
  }, T);

  it('comes 10 seconds after the start too, when the app was closed before it could be said, also under `npm run dev`', async () => {
    hold(1001);
    saveEstimate(loaded(1001), { yes: 0.6, side: 'YES', at: Date.now() });
    const names = namesOf(yourMarkets([])[0]); // 1: known as open
    localStorage.setItem('pm_watched_results', JSON.stringify({ wallet: null, markets: Object.fromEntries(names.map((name) => [name, 1])) }));
    await updateOutcomes(async () => [raw(1001, { closed: true, umaResolutionStatus: 'resolved', outcomePrices: '["1","0"]' })]);
    ctl.markets = many(5).slice(1);
    render(h(StrictMode, null, h(App))); // as main.jsx does: every effect begins, ends and begins again
    await wait(9_000);
    expect(popups()).toEqual([]);
    await wait(3_000);
    expect(popups()).toEqual([expect.stringContaining('Will 1001 win? resolved: Yes won.')]);
  }, T);

  it('stays for 20 seconds that the tab is visible and the mouse is not on it', async () => {
    hold(1001);
    await run(many(5));
    await wait(2_000);
    await resolveLive(1001, 'YES');
    await until(() => popups().length === 1); // about 10 seconds
    await wait(10_000);
    await setHidden(true);
    await wait(120_000);
    await setHidden(false);
    expect(popups()).toHaveLength(1);
    fireEvent.mouseEnter(document.querySelector('[data-pop-ups]'));
    await wait(60_000);
    expect(popups()).toHaveLength(1);
    fireEvent.mouseLeave(document.querySelector('[data-pop-ups]'));
    await wait(5_000);
    expect(popups()).toHaveLength(1);
    await wait(10_000);
    expect(popups()).toEqual([]);
    expect(messages.getState().unread).toBe(1);
  }, T);

  it('closes with ×, and a click on it opens the market, whatever the filters', async () => {
    hold(1001); hold(1002);
    await run(many(5));
    await wait(2_000);
    await resolveLive(1001, 'YES');
    await until(() => popups().length === 1);
    await click(button('Close this message'));
    expect(popups()).toEqual([]);
    await resolveLive(1002, 'NO');
    await until(() => popups().length === 1);
    await ctl.setFilters({ yesPriceRange: [90, 95] });
    await click(button('My Estimates'));
    await click(document.querySelector('[data-pop-up-text]'));
    await until(() => openTitle() === 'Will 1002 win?');
    expect(popups()).toEqual([]);
  }, T);

  it('several at once are one message, and "Show" opens the history', async () => {
    hold(1001); hold(1002);
    await run(many(5));
    await wait(2_000);
    await resolveLive(1001, 'YES');
    await resolveLive(1002, 'NO');
    await until(() => popups().length === 1);
    expect(popups()).toEqual(['2 markets you hold resolved.']);
    await click(button('Show'));
    expect(history()).toHaveLength(2);
    expect(popups()).toEqual([]);
  }, T);
});

describe('row 13: resolved while the app was closed', () => {
  it('is one pop-up at the start', async () => {
    hold(1001); hold(1002);
    await run(many(5));
    await wait(15_000);
    expect(messages.getState().list).toEqual([]);
    cleanup();
    closeOnSite(1001, '["1","0"]'); closeOnSite(1002, '["0","1"]');
    await run(many(5).slice(2));
    await until(() => popups().length === 1); // 10 seconds
    expect(popups()).toEqual(['While you were away, 2 markets you hold resolved.']);
  }, T);

  it('after the computer slept, the app looks at once', async () => {
    hold(1001);
    await run(many(5));
    await wait(15_000);
    const before = site.requests.length;
    closeOnSite(1001, '["1","0"]');
    vi.setSystemTime(Date.now() + 8 * 3_600_000); // the clock moves on, the timers did not
    await until(() => popups().length === 1);
    expect(popups()).toEqual(['Will 1001 win? resolved: Yes won. You hold 120 Yes shares, now worth $120.']);
    expect(site.requests.length).toBeGreaterThan(before);
  }, T);
});

describe('the history', () => {
  it('lists a market you only estimated, without a pop-up, and opening it marks it as read', async () => {
    await run(many(5));
    await openMarket(1001);
    await until(() => sizer());
    fireEvent.click(screen.getByText('Position Sizer (Kelly)'));
    const slider = document.querySelector('input[type="range"][min="1"][max="99"]');
    fireEvent.change(slider, { target: { value: '62' } });
    fireEvent.blur(slider);
    expect(getEstimates('1001').versions).toHaveLength(1);
    fireEvent.click(rowOf(1001));
    await wait(6 * 60_000); // checked, and open
    await resolveLive(1001, 'YES');
    await wait(11_000);
    expect(popups()).toEqual([]);
    expect(historyButton().textContent).toBe('History1');
    await click(historyButton());
    expect(history()).toEqual(['Will 1001 win? resolved: Yes won. You estimated Yes at 62%.']);
    expect(historyButton().textContent).toBe('History');
    expect(text('[data-history-checked]')).toMatch(/^Checked at \d/);
    await click(document.querySelector('[data-history-text]'));
    await until(() => openTitle() === 'Will 1001 win?');
    expect(history()).toEqual([]);
  }, T);

  it('says since when nothing could be checked', async () => {
    vi.setSystemTime(new Date().setHours(36, 0, 0, 0)); // noon tomorrow: a time of yesterday is said with its date
    hold(1001);
    await run(many(5));
    await wait(3_000);
    site.answer = (url) => (url.includes('closed=true') ? new Response('', { status: 503 }) : null);
    await wait(6 * 60_000);
    await click(historyButton());
    expect(text('[data-history-checked]')).toMatch(/^Not checked since \d/);
  }, T);

  it('says nothing about checks while there is nothing to check', async () => {
    await run(many(5));
    await click(historyButton());
    expect(text('[data-history-checked]')).toBeNull();
    expect(document.querySelector('[data-history]').textContent).toContain('Nothing yet.');
  }, T);
});

describe('row 14: an estimate that cannot be saved when its panel closes', () => {
  const enterAndClose = async (error) => {
    await run(many(5));
    await openMarket(1001);
    await until(() => sizer());
    fireEvent.click(screen.getByText('Position Sizer (Kelly)'));
    fireEvent.change(document.querySelector('input[type="range"][min="1"][max="99"]'), { target: { value: '62' } });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw error; });
    await click(rowOf(1001));
  };

  it('is said at once, with the reason, until it is closed', async () => {
    await enterAndClose(new DOMException('full', 'QuotaExceededError'));
    expect(popups()).toEqual(['Your estimate of 62% for Will 1001 win? was not saved. The browser\'s storage is full.']);
    await wait(120_000);
    expect(popups()).toHaveLength(1);
    await click(button('Close this message'));
    expect(popups()).toEqual([]);
  }, T);

  it.each([
    [new DOMException('no', 'SecurityError'), 'The browser does not let this app store data.'],
    [new Error('?'), 'Reason unknown. This may be a bug in the app.'],
  ])('never guesses: %s', async (error, reason) => {
    await enterAndClose(error);
    expect(popups()).toEqual([`Your estimate of 62% for Will 1001 win? was not saved. ${reason}`]);
  }, T);
});

describe('row 18: the open market resolves or closes', () => {
  it('the panel and the sizer say so at once', async () => {
    await run(many(5));
    await openMarket(1001);
    await until(() => sizer());
    await resolveLive(1001, 'NO');
    await wait(1_200);
    const said = 'This market has resolved: No won. No bet can be placed.';
    expect(notice()).toBe(said);
    expect(sizer()).toContain(said);
    expect(sizer()).not.toMatch(/order book|Enter your/);
    fireEvent.click(screen.getByText('Position Sizer (Kelly)'));
    expect(sizer()).toContain(said);
  }, T);

  it('without a winner', async () => {
    await run(many(5));
    await openMarket(1001);
    await until(() => sizer());
    await resolveLive(1001, null);
    await wait(1_200);
    expect(notice()).toBe('This market has resolved with no winner. No bet can be placed.');
  }, T);

  it('closed without a result, and later with one', async () => {
    await run(many(5));
    await openMarket(1001);
    await until(() => sizer());
    closeOnSite(1001, '["0.93","0.07"]', { umaResolutionStatus: 'proposed' });
    await wait(65_000); // the open market is looked up every minute
    expect(notice()).toBe('This market has closed. There is no result yet. No bet can be placed.');
    expect(sizer()).toContain('This market has closed. There is no result yet. No bet can be placed.');
    closeOnSite(1001, '["1","0"]');
    await wait(65_000);
    expect(notice()).toBe('This market has resolved: Yes won. No bet can be placed.');
  }, T);

  it.each([
    ['the live connection', () => resolveLive(1001, 'NO')],
    ['the look at the open market', async () => { closeOnSite(1001, '["0","1"]'); await wait(65_000); }],
  ])('an older answer that still has it open does not open it again (known from %s)', async (_, resolve) => {
    await run(many(5));
    await openMarket(1001);
    await until(() => sizer());
    await resolve();
    await wait(1_200);
    const said = 'This market has resolved: No won. No bet can be placed.';
    expect(notice()).toBe(said);
    // The next look for new markets, and a refresh, get an answer that was kept on the way
    await ctl.setMarkets(many(5).slice(1));
    site.events = [{ id: 'e1001', slug: 'event-1001', title: 'Event 1001', volume: 50_000, active: true, tags: [], markets: [raw(1001), raw(1099)] }];
    site.kept.clear();
    await wait(130_000);
    expect(rows()).toContain('Will 1099 win?'); // a new one is added
    expect(notice()).toBe(said);
    expect(sizer()).toContain(said);
    await ctl.setMarkets(many(5));
    await wait(1_500);
    expect(notice()).toBe(said);
  }, T);

  it('the panel stays when a refresh takes the closed market out of the list', async () => {
    await run(many(5));
    await openMarket(1001);
    await until(() => sizer());
    await wait(1_000);
    closeOnSite(1001, '["1","0"]');
    await ctl.setMarkets(many(5).slice(1));
    await wait(3_000);
    expect(openTitle()).toBe('Will 1001 win?');
    expect(notice()).toBe('This market has resolved: Yes won. No bet can be placed.');
  }, T);

  it('a market opened from a link says it too', async () => {
    await run(many(5));
    site.events = [{ id: 'e7', slug: 'event-7777', title: 'Seven', tags: [], markets: [raw(7777)] }];
    await paste('https://polymarket.com/event/event-7777');
    await until(() => openTitle() === 'Will 7777 win?');
    await wait(1_000);
    await resolveLive(7777, 'YES');
    await wait(1_200);
    expect(notice()).toBe('This market has resolved: Yes won. No bet can be placed.');
  }, T);
});

describe('row 3: the open market stops passing the filters', () => {
  const start = async () => {
    await run(many(5));
    await ctl.setFilters({ yesPriceRange: [0, 45] });
    await openMarket(1001);
  };

  it('stays open and says why, 10 seconds later', async () => {
    await start();
    await price(1001, 0.51);
    expect(openTitle()).toBe('Will 1001 win?');
    expect(notice()).toBeNull();
    await wait(10_000);
    expect(notice()).toBe('This market no longer passes your filters: the Yes price is 51¢, your limit is 45¢. It stays here until you close it.');
    await price(1001, 0.52);
    expect(notice()).toContain('the Yes price is 52¢');
    await price(1001, 0.44);
    expect(notice()).toBeNull();
    expect(openTitle()).toBe('Will 1001 win?');
  }, T);

  it('goes back within 10 seconds: nothing is said', async () => {
    await start();
    await price(1001, 0.51);
    await wait(5_000);
    await price(1001, 0.44);
    await wait(20_000);
    expect(notice()).toBeNull();
    expect(line()).toBe('');
  }, T);

  it('leaves the list when it is closed', async () => {
    await start();
    await price(1001, 0.51);
    await wait(10_000);
    await click(rowOf(1001));
    expect(rows()).not.toContain('Will 1001 win?');
  }, T);

  it('changing a filter closes it, as before', async () => {
    await start();
    await ctl.setFilters({ yesPriceRange: [0, 30] });
    expect(openTitle()).toBeNull();
    expect(rows()).toEqual([]);
  }, T);

  it('says that the app does not know, when it is gone from the list and still open', async () => {
    await start();
    await ctl.setMarkets(many(5).slice(1));
    await wait(12_000);
    expect(openTitle()).toBe('Will 1001 win?');
    expect(notice()).toBe('This market is no longer in the list. Reason unknown. This may be a bug in the app. It stays here until you close it.');
    expect(console.error).toHaveBeenCalled();
    await price(1001, 0.33); // and its price stays live
    expect(document.querySelector('.market-row').textContent).toContain('33.0¢');
  }, T);
});

describe('row 11: a market leaves a list of 50 or fewer', () => {
  it('says how many since when, and "Show why" says why', async () => {
    await run(many(60, { outcomePrices: '["0.7","0.3"]' }).slice(5).concat(many(5)));
    await ctl.setFilters({ yesPriceRange: [0, 45] });
    expect(rows()).toHaveLength(5);
    expect(line()).toBe(''); // its place is there from the start
    await wait(11_000);
    await price(1001, 0.51);
    expect(line()).toBe('');
    await wait(10_000);
    expect(line()).toMatch(/^1 market left this list since \d+:\d\d(\s[AP]M)?\. ?Show why×$/);
    await resolveLive(1002, 'YES');
    await wait(12_000);
    expect(line()).toMatch(/^2 markets left/);
    await click(button('Show why'));
    expect(why()).toEqual(['Will 1002 win?: resolved, Yes won', 'Will 1001 win?: Yes price is 51¢, your limit is 45¢']);
  }, T);

  it('every other reason', async () => {
    const day = 86_400_000;
    const ends = new Date(Date.now() + 4 * day + 10_000).toISOString(); // 5 days left, rounded up, and in 10 seconds 4
    await run([loaded(1001), loaded(1002), loaded(1003, { endDate: ends }), loaded(1004), loaded(1005), loaded(1006)]);
    await ctl.setFilters({ hideHeld: true, daysLeftRange: [5, 365] });
    expect(rows()).toHaveLength(6);
    await wait(11_000);
    closeOnSite(1002, '["0.93","0.07"]', { umaResolutionStatus: 'proposed' });
    closeOnSite(1004, '["0.5","0.5"]');
    await act(async () => { hold(1001); window.dispatchEvent(new StorageEvent('storage', { key: 'polymarket-portfolio-manual' })); });
    await ctl.setMarkets([loaded(1001), loaded(1003, { endDate: ends }), loaded(1006)]);
    await wait(40_000);
    await click(button('Show why'));
    await wait(1_000);
    expect(why().sort()).toEqual([
      'Will 1001 win?: you now hold it, and you hide markets you hold',
      'Will 1002 win?: closed, no result yet',
      'Will 1003 win?: 4 days left, your limit is 5 days',
      'Will 1004 win?: resolved with no winner',
      'Will 1005 win?: Reason unknown. This may be a bug in the app.',
    ].sort());
    expect(console.error.mock.calls.flat().join(' ')).toContain('1005');
  }, T);

  it('only time has passed, and no price has changed', async () => {
    const day = 86_400_000;
    await run([loaded(1001), loaded(1002), loaded(1003, { endDate: new Date(Date.now() + 4 * day + 20_000).toISOString() })]);
    await ctl.setFilters({ daysLeftRange: [5, 365] });
    await wait(5_000);
    expect(rows()).toHaveLength(3);
    await wait(80_000);
    expect(rows().sort()).toEqual(['Will 1001 win?', 'Will 1002 win?']);
    await click(button('Show why'));
    expect(why()).toEqual(['Will 1003 win?: 4 days left, your limit is 5 days']);
  }, T);

  it('one that comes back is taken off, and × clears it', async () => {
    await run(many(5));
    await ctl.setFilters({ yesPriceRange: [0, 45] });
    await wait(11_000);
    await price(1001, 0.51); await price(1002, 0.51);
    await wait(10_000);
    expect(line()).toMatch(/^2 markets left/);
    await price(1001, 0.41);
    expect(line()).toMatch(/^1 market left/);
    await click(button('Close this line'));
    expect(line()).toBe('');
    await wait(20_000);
    expect(line()).toBe('');
    await price(1003, 0.51);
    await wait(10_000);
    expect(line()).toMatch(/^1 market left/);
    await ctl.setFilters({ yesPriceRange: [0, 48] });
    expect(line()).toBe('');
  }, T);

  it('a click on one of them opens it', async () => {
    await run(many(5));
    await ctl.setFilters({ yesPriceRange: [0, 45] });
    await wait(11_000);
    await price(1001, 0.51);
    await wait(10_000);
    await click(button('Show why'));
    await click(screen.getByText('Will 1001 win?', { selector: '[data-left-market] button' }));
    await until(() => openTitle() === 'Will 1001 win?');
  }, T);

  it('a small market, which only the search shows, is still followed after it left', async () => {
    // The live connection sends only what was asked for
    const sent = (id, yes) => (site.followed.has(`${id}1`) ? price(id, yes) : wait(1500));
    site.events = [{ id: 'e9001', slug: 'event-9001', title: 'Event 9001', markets: [raw(9001, { volume: 100, volume24hr: 1 })] }];
    await run(many(3));
    await ctl.setFilters({ yesPriceRange: [0, 45], volumeRange: [0, 50_000_000] });
    await act(async () => { fireEvent.change(box(), { target: { value: 'will win' } }); });
    await until(() => rows().includes('Will 9001 win?'));
    await wait(11_000);
    await sent(9001, 0.51); await wait(4_000);
    expect(rows()).not.toContain('Will 9001 win?');
    await sent(9001, 0.41); await wait(12_000); // back within 10 seconds
    expect(rows()).toContain('Will 9001 win?');
    expect(line()).toBe('');
    await sent(9001, 0.51); await wait(12_000);
    await click(button('Show why'));
    expect(why()).toEqual(['Will 9001 win?: Yes price is 51¢, your limit is 45¢']);
    await sent(9001, 0.63);
    expect(why()).toEqual(['Will 9001 win?: Yes price is 63¢, your limit is 45¢']);
    if (site.followed.has('90011')) await resolveLive(9001, 'YES');
    await wait(2_000);
    expect(why()).toEqual(['Will 9001 win?: resolved, Yes won']);
  }, T);

  it('a list of more than 50 says nothing, and has no place for it', async () => {
    await run(many(60));
    await ctl.setFilters({ yesPriceRange: [0, 45] });
    await wait(11_000);
    await price(1001, 0.51);
    await wait(12_000);
    expect(line()).toBeNull();
  }, T);

  it('nor has it one when it was empty only because the markets were still loading', async () => {
    await run([]);
    await ctl.setMarkets(many(60));
    await until(() => rows().length > 0);
    expect(line()).toBeNull();
  }, T);

  it('an empty table does not blame the filters while no market has loaded', async () => {
    ctl.loading = true;
    await run([]);
    expect(empty()).toBe('Loading markets…');
    ctl.loading = false;
    await ctl.setMarkets([]); // the download failed; the bar at the top says why
    expect(empty()).toBe('No markets are loaded.');
  }, T);

  it('joining is not reported', async () => {
    await run([...many(5), loaded(1010, { outcomePrices: '["0.7","0.3"]' })]);
    await ctl.setFilters({ yesPriceRange: [0, 45] });
    await wait(11_000);
    await price(1010, 0.3);
    await wait(15_000);
    expect(rows()).toContain('Will 1010 win?');
    expect(line()).toBe('');
  }, T);
});

describe('row 20: the list becomes empty by itself', () => {
  it('says when the last one left, and why', async () => {
    await run(many(2));
    await ctl.setFilters({ yesPriceRange: [0, 45] });
    await wait(11_000);
    await price(1002, 0.6);
    await wait(12_000);
    await price(1001, 0.51);
    expect(empty()).toBe('No markets match your filters.');
    await wait(10_000);
    expect(empty()).toMatch(/^No markets match your filters any more\. The last one left at \d+:\d\d(\s[AP]M)?: Will 1001 win\?: Yes price is 51¢, your limit is 45¢$/);
  }, T);

  it('a filter that finds nothing says what it did before', async () => {
    await run(many(2));
    await ctl.setFilters({ yesPriceRange: [90, 95] });
    await wait(15_000);
    expect(empty()).toBe('No markets match your filters.');
  }, T);
});

describe('row 10: a pasted link that finds nothing', () => {
  const LINK = 'https://polymarket.com/event/next-grok-model-4pt8-released-onp';
  const GROK = { events: [{ id: 'g', slug: 'next-grok-model-4pt8-released-onptptpt-20261201', title: 'Next Grok Model (4.8+) released on...?' }] };

  it('says so in place of the list, and shows the open events whose links begin that way', async () => {
    await run([...many(5), loaded(3001, { ...GROK, question: 'December 1?' }), loaded(3002, { ...GROK, question: 'December 2?' })]);
    await paste(LINK);
    await until(() => empty()?.includes('nothing at this link'));
    expect(rows()).toEqual([]);
    expect(empty()).toContain('Polymarket has nothing at this link. It may be cut off. 1 open event has a link that begins this way:');
    expect(empty()).toContain('Checked 7 loaded markets.');
    expect(document.querySelectorAll('[data-suggested-event]')).toHaveLength(1);
    expect(site.requests.some((u) => u.includes('/events/keyset'))).toBe(false);
    await click(screen.getByText('Next Grok Model (4.8+) released on...?'));
    await until(() => rows().length > 0 && openTitle());
    expect(rows().slice(0, 2).sort()).toEqual(['December 1?', 'December 2?']);
    expect(box().value).toBe('https://polymarket.com/event/next-grok-model-4pt8-released-onptptpt-20261201');
  }, T);

  it('a button checks all open markets', async () => {
    await run(many(5));
    site.events = [{ id: 'g', slug: 'next-grok-model-4pt8-released-onptptpt-20261201', title: 'Next Grok Model?', startDate: new Date().toISOString(), tags: [], markets: [raw(3001)] }];
    await paste(LINK);
    await until(() => empty()?.includes('nothing at this link'));
    expect(empty()).toContain('No loaded event has a link that begins this way.');
    await click(button('Check all open markets'));
    await until(() => empty().includes('Checked all 6 open markets.'));
    expect(empty()).toContain('1 open event has a link that begins this way:');
    expect(screen.queryByRole('button', { name: 'Check all open markets' })).toBeNull();
  }, T);

  it('ends when the search is cleared', async () => {
    await run(many(5));
    await paste(LINK);
    await until(() => empty()?.includes('nothing at this link'));
    await click(screen.getByTitle('Clear search'));
    expect(empty()).toBeNull();
    expect(rows()).toHaveLength(5);
  }, T);

  it.each([
    ['cut off after a hyphen', 'https://polymarket.com/event/next-grok-model-4pt8-released-'],
    ['shortened with dots', 'https://polymarket.com/event/next-grok-model-4pt8…'],
    ['a market\'s own link', 'https://polymarket.com/market/will-300'],
  ])('%s', async (_, link) => {
    await run([...many(5), loaded(3001, GROK)]);
    await paste(link);
    await until(() => empty()?.includes('1 open event has a link that begins this way:'));
  }, T);

  it('a link to a market that has closed is not called empty', async () => {
    await run(many(5));
    closeOnSite(4001, '["1","0"]');
    await paste('https://polymarket.com/market/will-4001-win');
    await until(() => openTitle() === 'Will 4001 win?');
    expect(notice()).toBe('This market has resolved: Yes won. No bet can be placed.');
  }, T);

  it('while it is looked up, and when that fails, the list is not shown as if it were the result', async () => {
    await run(many(5));
    let fail;
    site.answer = (url) => (url.includes('slug=') ? new Promise((resolve) => { fail = () => resolve(new Response('', { status: 429 })); }) : null);
    await paste(LINK);
    await wait(200);
    expect(empty()).toBe('Looking up this link…');
    fail();
    await until(() => empty()?.includes('could not be looked up'));
    expect(rows()).toEqual([]);
    site.answer = null;
    await click(button('Try again'));
    await until(() => empty()?.includes('nothing at this link'));
  }, T);

  it('what is said about a link is never under the search box, where the table header hides it', async () => {
    await run(many(5));
    await paste('https://polymarket.com/sports/nfl/games');
    await wait(500);
    expect(empty()).toContain('This link is not to an event or a market.');
    expect(document.querySelector('header').textContent).not.toContain('This link');
  }, T);

  it('a number that is no market is searched for as a word, and that is said above the table', async () => {
    await run([...many(5), loaded(3001, { question: 'Will Bitcoin reach 75000?' })]);
    fireEvent.change(box(), { target: { value: '75000' } });
    await until(() => rows().length === 1);
    expect(text('[data-lookup-note]')).toBe('No market has this number as its ID. It is searched for as a word.');
    expect(document.querySelector('header').textContent).not.toContain('No market has');
  }, T);
});
