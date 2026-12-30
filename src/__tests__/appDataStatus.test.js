// @vitest-environment jsdom
/** On screen: whether the prices and the market list can be trusted. Rows 7, 8 and 21 to 28. The words are in dataStatus.test.js. */
import { createElement as h } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react';

vi.mock('../components/FilterPanel', () => import('./helpers/app').then((m) => m.filterPanelMock));
vi.mock('recharts', () => import('./helpers/app').then((m) => m.rechartsMock));

import App from '../App';
import '../components/MarketDetailPanel';
import '../components/KellyCalculator';
import '../components/PortfolioDashboard';
import { messages } from '../messages';
import { gammaPauseEnds, resetGammaPause } from '../gammaPause';
import { clearClobRateLimit, resetBackoff } from '../ApiHealthManager';
import { whenText } from '../formatters';
import { ctl, site, setUp, raw, loaded, wait, until, price, rows, text, hold, openMarket } from './helpers/app';

const T = 60_000;
const MIN = 60_000;
/** The event list of the website, one event per market. */
const events = (ids) => ids.map((id) => ({ id: `e${id}`, slug: `event-${id}`, title: `Event ${id}`, volume: 50_000, active: true, tags: [], markets: [raw(id)] }));
async function run(ids = [1001, 1002, 1003]) {
  site.events = events(ids);
  render(h(App));
}
/** More time, in larger steps. */
const pass = async (ms) => { for (let left = ms; left > 0; left -= 5_000) await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(5_000, left)); }); await wait(500); };
const click = (element) => act(async () => { fireEvent.click(element); });
const button = (name) => screen.getByRole('button', { name });
const top = () => text('[data-price-status]');
const list = () => text('[data-list-status]');
const bars = () => [...document.querySelectorAll('[data-bar]')].map((b) => b.querySelector('[data-bar-text]').textContent);
const isCatalog = (url) => url.includes('/events/keyset');
const refuse = (status, headers) => new Response('', { status, headers });
const drop = () => act(async () => { site.socket.readyState = 3; site.socket.onclose?.({ code: 1006 }); });
const noSocket = () => vi.stubGlobal('WebSocket', class { static OPEN = 1; constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 3; this.onclose?.({ code: 1006 }); }, 100); } send() {} close() {} });

beforeEach(() => { setUp(); resetGammaPause(); clearClobRateLimit(); resetBackoff(); });
afterEach(() => { cleanup(); resetGammaPause(); clearClobRateLimit(); resetBackoff(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('row 7: live prices stop', () => {
  it('is said at the top, on every tab, until they are back', async () => {
    await run();
    await until(() => top() === 'Live');
    await price(1001, 0.5);
    const at = whenText(Date.now());
    noSocket();
    await drop();
    await wait(5_000);
    expect(top()).toBe('Connecting…');
    await wait(7_000);
    expect(top()).toMatch(/^No live prices since .+\. Trying again\.$/);
    expect(top()).toContain(at.slice(0, -4));
    await click(button(/^Portfolio/));
    expect(top()).toMatch(/^No live prices since/);
    await pass(6 * MIN);
    expect(top()).toMatch(/^No live prices since .+\. Prices on screen are checked every 30 seconds\.$/);
    expect(messages.getState().popups).toEqual([]);
  }, T);

  it('and the prices on screen really are new every 30 seconds then', async () => {
    noSocket();
    await run();
    await pass(6 * MIN);
    const polls = () => site.requests.filter((url) => /\/markets\?limit=100&(id|offset)/.test(url));
    const before = polls().length;
    await pass(MIN);
    const some = polls().slice(before);
    expect(some.length).toBeGreaterThan(4);
    expect(new Set(some).size).toBe(some.length); // the website keeps an answer for 5 minutes: each is a new question
  }, T);
});

describe('row 21: the computer wakes', () => {
  it('says that prices are being updated until the first new one', async () => {
    await run();
    await until(() => top() === 'Live');
    await price(1001, 0.5);
    await act(async () => { vi.setSystemTime(Date.now() + 60 * MIN); });
    await wait(1_000);
    expect(top()).toBe('Updating prices…');
    await price(1001, 0.6);
    expect(top()).toBe('Live');
  }, T);
});

describe('row 26: Auto off', () => {
  it('says at once from when the prices are', async () => {
    await run();
    await until(() => top() === 'Live');
    await click(button('Auto'));
    expect(top()).toMatch(/^Auto is off\. Prices are from .+\.$/);
    await click(button('Auto off'));
    await until(() => top() === 'Live');
  }, T);
});

describe('row 8: prices of markets that are not on screen', () => {
  it('says that they can be old while a price filter or sort is on', async () => {
    const markets = Array.from({ length: 5_001 }, (_, i) => raw(10_001 + i));
    site.events = [{ ...events([1])[0], markets }];
    render(h(App));
    await until(() => rows().length > 0);
    await until(() => top() === 'Live');
    expect(text('[data-old-prices]')).toBeNull();
    await ctl.setFilters({ yesPriceRange: [0, 60] });
    expect(text('[data-old-prices]')).toBe('Prices of markets not on screen can be up to 10 minutes old, so some may be missing or in the wrong place.');
    await ctl.setFilters({ yesPriceRange: [0, 100] });
    expect(text('[data-old-prices]')).toBeNull();
    await ctl.setFilters({ sortBy: 'fee' });
    expect(text('[data-old-prices]')).toBeTruthy();
  }, T);

  const many = async () => {
    site.events = [{ ...events([1])[0], markets: Array.from({ length: 5_001 }, (_, i) => raw(10_001 + i)) }];
    render(h(App));
    await until(() => rows().length > 0);
    await until(() => top() === 'Live');
    await ctl.setFilters({ yesPriceRange: [0, 60] });
    expect(text('[data-old-prices]')).toBeTruthy();
  };

  it('a connection that is back within 10 seconds does not make the line go and come', async () => {
    await many();
    await drop();
    expect(top()).toBe('Connecting…');
    const seen = [];
    for (let i = 0; i < 40 && top() !== 'Live'; i++) { seen.push(text('[data-old-prices]')); await wait(200); }
    expect(top()).toBe('Live');
    await wait(12_000);
    seen.push(text('[data-old-prices]'));
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.every(Boolean)).toBe(true);
  }, T);

  it('goes when the top says that there are no live prices, and at once with Auto off', async () => {
    await many();
    noSocket();
    await drop();
    await wait(12_000);
    expect(top()).toMatch(/^No live prices/);
    expect(text('[data-old-prices]')).toBeNull();
    cleanup();
    setUp();
    await many();
    await click(button('Auto'));
    expect(top()).toMatch(/^Auto is off\./);
    expect(text('[data-old-prices]')).toBeNull();
  }, T);

  it('each refresh gets new prices, not an answer that was kept for 5 minutes', async () => {
    await run();
    await until(() => rows().length === 3);
    const first = site.requests.filter(isCatalog);
    await click(button('Refresh'));
    await until(() => site.requests.filter(isCatalog).length >= 2 * first.length);
    expect(site.requests.filter(isCatalog).slice(first.length).some((url) => first.includes(url))).toBe(false);
  }, T);
});

describe('row 22: the market list is old', () => {
  it('says from when it is and how many refreshes failed, until one works', async () => {
    await run();
    await until(() => rows().length === 3);
    expect(list()).toMatch(/^Last refresh: /);
    site.answer = (url) => (isCatalog(url) ? refuse(500) : null);
    await pass(19 * MIN);
    expect(list()).toMatch(/^Last refresh: /);
    await pass(2 * MIN);
    expect(list()).toMatch(/^The market list is from .+\. The last 2 refreshes failed\.$/);
    site.answer = null;
    await pass(10 * MIN);
    expect(list()).toMatch(/^Last refresh: /);
  }, T);
});

describe('row 23: only a part of the list loads', () => {
  it('says so with the time of the next try, until all of it has loaded', async () => {
    site.answer = (url) => (isCatalog(url) && url.includes('volume_max') ? refuse(400) : null);
    await run();
    await until(() => rows().length === 3);
    expect(list()).toMatch(/^Only part of the market list could be loaded\. Next try at .+\.$/);
    await click(button('Auto'));
    await wait(1_000);
    expect(list()).toBe('Only part of the market list could be loaded. Click Refresh to try again.');
    site.answer = null;
    await click(button('Refresh'));
    await until(() => /^Last refresh: /.test(list()));
  }, T);
});

describe('row 24: the app\'s own server stops', () => {
  it('is said after 10 seconds, until it answers again', async () => {
    await run();
    await until(() => rows().length === 3);
    site.answer = () => { throw new TypeError('Failed to fetch'); };
    await wait(31_000);
    expect(bars()).toEqual([]);
    await wait(11_000);
    expect(bars()).toEqual(['This app\'s own server does not answer. Start the app again. Until then only live prices can update.']);
    site.answer = null;
    await wait(6_000);
    expect(bars()).toEqual([]);
  }, T);

  it('an answer that is an error is an answer, and one failure is nothing', async () => {
    let fails = 1;
    await run();
    site.answer = (url) => { if (url !== '/') return null; if (fails-- > 0) throw new TypeError('Failed to fetch'); return refuse(500); };
    await wait(60_000);
    expect(bars()).toEqual([]);
  }, T);
});

describe('row 25: the website says to slow down', () => {
  const limited = () => bars().filter((b) => b.startsWith('Polymarket asked for fewer requests.'));
  it('order books: when they load again, and the open one does so by itself', async () => {
    let refusing = true;
    await run();
    await until(() => rows().length === 3);
    await wait(500);
    site.answer = (url) => (refusing && url.includes('/book') ? refuse(429) : null);
    await openMarket(1001);
    await until(() => limited().length > 0);
    expect(limited()[0]).toMatch(/^Polymarket asked for fewer requests\. Order books load again at .+\.$/);
    expect(button(/^Try now/).disabled).toBe(true);
    expect(button(/^Try now/).textContent).toMatch(/^Try now \(\d:[0-5]\d\)$/);
    refusing = false;
    const before = site.requests.filter((url) => url.includes('/book')).length;
    await wait(62_000);
    expect(limited()).toEqual([]);
    expect(site.requests.filter((url) => url.includes('/book')).length).toBeGreaterThan(before);
    expect(document.body.textContent).toContain('Total');
    expect(document.body.textContent).not.toMatch(/order book could not be loaded/);
  }, T);

  it('the market list: a refresh that was refused is made up for when the pause ends', async () => {
    await run();
    await until(() => rows().length === 3);
    site.answer = (url) => (isCatalog(url) ? refuse(429, { 'Retry-After': '120' }) : null);
    await click(button('Refresh'));
    await until(() => limited().length > 0);
    expect(limited()[0]).toContain(`The market list refreshes again at ${whenText(gammaPauseEnds())}.`);
    expect(document.body.textContent).not.toMatch(/Failed to fetch markets/); // the bar says it
    site.answer = null;
    site.events = events([1001, 1002, 1003, 1004]);
    await wait(118_000);
    expect(rows()).toHaveLength(3);
    await until(() => rows().length === 4);
    expect(limited()).toEqual([]);
    expect(document.body.textContent).not.toMatch(/Failed to fetch markets/);
  }, T);

  it('with Auto off, "Try now" waits for the end of the pause, and then works', async () => {
    localStorage.setItem('polymarket-scanner-auto-refresh', 'false');
    await run();
    await until(() => rows().length === 3);
    site.answer = (url) => (isCatalog(url) ? refuse(429) : null);
    await click(button('Refresh'));
    await until(() => limited().length > 0);
    expect(limited()[0]).toContain(`You can refresh the market list again at ${whenText(gammaPauseEnds())}.`);
    expect(button(/^Try now/).disabled).toBe(true);
    await wait(61_000);
    expect(limited()).toEqual(['Polymarket asked for fewer requests. You can refresh the market list again now.']);
    expect(button('Try now').disabled).toBe(false);
    site.answer = null;
    site.events = events([1001, 1002, 1003, 1004]);
    await click(button('Try now'));
    await until(() => rows().length === 4);
    expect(limited()).toEqual([]);
  }, T);
});

describe('row 28: the list could not be loaded', () => {
  it('the bar goes when a refresh in the background works', async () => {
    site.answer = (url) => (isCatalog(url) ? refuse(500) : null);
    await run();
    await pass(MIN);
    expect(document.body.textContent).toMatch(/Failed to fetch markets after multiple attempts\. Click Refresh to try again\./);
    site.answer = null;
    await pass(10 * MIN);
    expect(rows()).toHaveLength(3);
    expect(document.body.textContent).not.toMatch(/Failed to fetch markets/);
  }, T);
});

describe('row 27: the price of a holding is old', () => {
  const said = () => [...document.querySelectorAll('[data-old-price]')].map((e) => e.textContent);
  it('says from when it is, and one failed lookup does not discard the others', async () => {
    // Neither is in the loaded list
    for (const id of [2001, 2002]) { hold(id, { market: { ...loaded(id), yesPrice: 0.2, noPrice: 0.8 } }); site.open.set(String(id), raw(id)); }
    site.answer = (url) => (url.includes('/markets/2002') ? refuse(500) : /\/markets\/2001/.test(url) ? new Response(JSON.stringify(raw(2001))) : null);
    await run();
    await until(() => rows().length === 3);
    await click(button(/^Portfolio/));
    await wait(1_000);
    expect(document.body.textContent).toContain('40.0¢'); // 2001, not its saved 20¢
    expect(said()).toEqual([]);
    site.answer = (url) => (/\/markets\/200/.test(url) ? refuse(500) : null);
    await pass(11 * MIN);
    expect(said()).toEqual([expect.stringMatching(/^Price from .+\.$/)]);
    site.answer = (url) => (/\/markets\/2001/.test(url) ? new Response(JSON.stringify(raw(2001))) : null);
    await pass(6 * MIN);
    expect(said()).toEqual([]);
  }, T);
});
