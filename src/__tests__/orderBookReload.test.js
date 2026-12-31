// @vitest-environment jsdom
/**
 * The order book of the open market keeps itself current: when it is
 * downloaded, and that nobody notices anything but the new numbers. The real
 * App runs against a made-up website.
 */
import { createElement as h } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, fireEvent, cleanup, screen } from '@testing-library/react';

vi.mock('../hooks/useMarkets', async () => (await import('./helpers/app')).useMarketsMock);
vi.mock('../components/FilterPanel', async () => (await import('./helpers/app')).filterPanelMock);
vi.mock('recharts', async () => (await import('./helpers/app')).rechartsMock);

import App from '../App';
import '../components/MarketDetailPanel';
import '../components/KellyCalculator';
import { cacheSet } from '../hooks/useFetchWithCache';
import { bookCacheKey } from '../detailPanelData';
import { clearClobRateLimit, resetBackoff, triggerClobRateLimit } from '../ApiHealthManager';
import { site, ctl, setUp, loaded, wait, openMarket, price, setHidden, sayLive, closeOnSite, resolveLive } from './helpers/app';

const T = 60_000;
let id = 7000; // a new market each time: order books are kept between tests

/** What the website answers for an order book. `size`: of its offers; `ok`: whether it answers; `hold`: whether its answers are kept back until `release()`. */
let shop;
const bookText = (side) => JSON.stringify(side === 'NO'
  ? { bids: [{ price: String(1 - shop.ask), size: String(shop.size) }], asks: [{ price: String(1 - shop.bid), size: String(shop.size) }], timestamp: String(Date.now()) }
  : { bids: [{ price: String(shop.bid), size: String(shop.size) }], asks: [{ price: String(shop.ask), size: String(shop.size) }], timestamp: String(Date.now()) });
/** The downloads of the book of the open market so far: { side, at }. */
let downloads;
const answer = async (url) => {
  if (!url.includes('/book')) return null;
  const token = new URL(url, 'http://x').searchParams.get('token_id');
  const side = token.endsWith('2') ? 'NO' : 'YES';
  downloads.push({ side, token, at: Date.now() });
  shop.running++;
  shop.most = Math.max(shop.most, shop.running);
  try {
    const text = bookText(side); // as it is now, whenever it arrives
    if (shop.hold) await new Promise((resolve) => { shop.waiting.push(resolve); });
    if (shop.ok !== true) return new Response('{}', { status: shop.ok });
    return new Response(shop.none ? '{}' : text, { status: shop.none ? 404 : 200 });
  } finally { shop.running--; }
};
const release = () => act(async () => { shop.hold = false; shop.waiting.splice(0).forEach((resolve) => resolve()); await vi.advanceTimersByTimeAsync(0); });

/** Up to 30 seconds for `check`: longer than one round of 20. */
const until = async (check) => { for (let i = 0; i < 300 && !check(); i++) await wait(100); expect(check()).toBeTruthy(); };

const page = () => document.body.textContent;
/** The size of the best offers in the table of the book, to tell one book from another. */
const tableSize = () => [...document.querySelectorAll('.grid-cols-3')].find((row) => /¢/.test(row.textContent))?.children[2].textContent ?? null;
const slider = () => document.querySelector('input[type="range"][min="1"][max="99"]');
const age = () => document.querySelector('[data-book-age]')?.textContent ?? null;
const suggested = () => page().match(/Suggested Position Size\$([\d,]+)/)?.[1] ?? null;
const estimates = () => localStorage.getItem(`pm_estimates:${id}`);

/** Open a market of its own. Nobody else asks for its order book meanwhile, as its Spread is known then. */
async function open(over = {}) {
  id += 10;
  ctl.markets = [loaded(id, over)];
  render(h(App));
  await wait(3000);
  await openMarket(id);
  await until(() => tableSize() || page().includes('could not be loaded') || page().includes('has no order book'));
}
/** Open its sizer and say 60%, which gives a bet at 41¢. */
async function estimate() {
  await until(() => screen.queryByText('expand'));
  fireEvent.click(screen.getByText('expand'));
  await act(async () => { fireEvent.change(slider(), { target: { value: '60' } }); fireEvent.pointerUp(window); });
  await wait(1500);
}
/** What comes in while `run` runs: the number of downloads. */
const count = async (run) => { const from = downloads.length; await run(); return downloads.length - from; };

beforeEach(() => {
  setUp();
  clearClobRateLimit();
  resetBackoff();
  shop = { bid: 0.39, ask: 0.41, size: 1000, ok: true, none: false, hold: false, waiting: [], running: 0, most: 0 };
  downloads = [];
  site.answer = answer;
  localStorage.setItem('pm_kelly_settings', JSON.stringify({ bankroll: 1000, maxPositionPct: 100, maxTotalExposure: 100, minPracticalBet: 1, defaultFraction: 1 }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('while the market is open and the tab is visible', () => {
  it('its book is downloaded again every 20 seconds, past the 30-second cache, and never gets older than 30', async () => {
    await open();
    const from = downloads.length;
    let oldest = 0;
    for (let s = 0; s < 120; s++) { await wait(1000); oldest = Math.max(oldest, Date.now() - downloads.at(-1).at); }
    const gaps = downloads.slice(from).map(({ at }, i) => at - downloads[from + i - 1].at);
    expect(gaps.length).toBeGreaterThanOrEqual(5);
    for (const gap of gaps) { expect(gap).toBeGreaterThanOrEqual(19_900); expect(gap).toBeLessThanOrEqual(21_500); }
    expect(oldest).toBeLessThan(22_000);
  }, T);

  it('a book that was kept from before is shown at once, and its age counts', async () => {
    id += 10;
    ctl.markets = [loaded(id)];
    render(h(App));
    await wait(3000);
    const keptAt = Date.now();
    cacheSet(bookCacheKey(`${id}1`), { bids: [{ price: 0.39, size: 777 }], asks: [{ price: 0.41, size: 777 }] }, 30_000);
    await wait(15_000);
    await openMarket(id);
    expect(tableSize()).toBe('777');
    const from = downloads.length;
    await until(() => downloads.length > from);
    expect(await count(() => wait(1000))).toBe(0);
    expect(tableSize()).toBe('1.0K');
    expect(downloads.at(-1).at - keptAt).toBeLessThan(22_000); // and not 20 seconds after it was opened
  }, T);
});

describe('at once', () => {
  it('when you return to the tab: one download, however recent the last', async () => {
    await open();
    await wait(5000);
    await setHidden(true);
    await wait(2000);
    expect(await count(async () => { await setHidden(false); await wait(100); })).toBe(1);
    expect(await count(() => wait(15_000))).toBe(0);
  }, T);

  it('when the connection comes back', async () => {
    await open();
    await wait(5000);
    expect(await count(async () => { await act(async () => { window.dispatchEvent(new Event('online')); }); await wait(100); })).toBe(1);
  }, T);

  it('when the live price moves outside the book, but for that reason not again within 5 seconds', async () => {
    await open();
    await wait(6000);
    shop.bid = 0.59; shop.ask = 0.61;
    const from = downloads.length;
    await price(id, 0.6);
    expect(downloads.length - from).toBe(1);
    const first = downloads.at(-1).at;
    await price(id, 0.7); // the website has no such book yet
    expect(downloads.length - from).toBe(1);
    await until(() => downloads.length - from === 2);
    expect(downloads.at(-1).at - first).toBeGreaterThanOrEqual(5000);
    expect(downloads.at(-1).at - first).toBeLessThan(7000);
  }, T);

  it('not when the price moves inside it', async () => {
    await open();
    await wait(3000);
    expect(await count(() => price(id, 0.4))).toBe(0);
  }, T);
});

describe('the new book', () => {
  it('takes the place of the old one in chart, table and bet together, and until then all of it stays', async () => {
    await open();
    await estimate();
    await until(() => suggested());
    const before = { table: tableSize(), bet: suggested() };
    expect(before.bet).not.toBeNull();
    shop.size = 50; shop.hold = true;
    const seen = new Set();
    const watch = new MutationObserver(() => seen.add(JSON.stringify([tableSize(), suggested(), document.querySelectorAll('.animate-pulse.bg-gray-800').length, /loading/i.test(page())])));
    watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    await until(() => shop.running > 0);
    await wait(3000);
    expect({ table: tableSize(), bet: suggested() }).toEqual(before);
    await release();
    await wait(500);
    watch.disconnect();
    expect(tableSize()).toBe('50');
    expect(suggested()).not.toBe(before.bet);
    expect([...seen].filter((s) => s !== JSON.stringify([before.table, before.bet, 0, false]) && s !== JSON.stringify(['50', suggested(), 0, false]))).toEqual([]);
  }, T);

  it('changes neither your estimate, nor the side you chose, nor what you are typing, and saves no new version', async () => {
    await open();
    await estimate();
    fireEvent.click(screen.getByRole('button', { name: /^Buy No/ }));
    fireEvent.click(screen.getByText('Settings'));
    const field = [...document.querySelectorAll('input[type="number"]')][0];
    field.focus();
    fireEvent.change(field, { target: { value: '1234' } });
    const saved = estimates();
    expect(JSON.parse(saved).versions).toHaveLength(1);
    const before = slider().value;
    shop.size = 60;
    expect(await count(() => wait(45_000))).toBeGreaterThanOrEqual(2);
    expect(tableSize()).toBe('60');
    expect(slider().value).toBe(before);
    expect(screen.getByRole('button', { name: /^Buy No/ }).className).toContain('text-white');
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('1234');
    expect(estimates()).toBe(saved);
    // Nor when the pointer is let go or the panel closed, which save what was entered
    await act(async () => { fireEvent.pointerUp(window); });
    await wait(1500);
    fireEvent.click(document.querySelector('.market-row').firstChild);
    await wait(500);
    expect(document.querySelector('h2.truncate')).toBeNull();
    expect(estimates()).toBe(saved);
  }, T);
});

describe('a reload that fails', () => {
  it('leaves the book and the bet, is said beside the age, and is tried again after 20 seconds', async () => {
    await open();
    await estimate();
    await until(() => suggested());
    const bet = suggested();
    shop.ok = 500;
    const from = downloads.length;
    await until(() => downloads.length > from);
    await wait(500);
    expect([tableSize(), suggested()]).toEqual(['1.0K', bet]);
    expect(page()).not.toContain('could not be loaded');
    expect(document.querySelector('[data-book-age]').parentElement.textContent).toContain('last reload failed');
    const failedAt = downloads.at(-1).at;
    shop.ok = true; shop.size = 70;
    await until(() => tableSize() === '70');
    expect(downloads.at(-1).at - failedAt).toBeGreaterThanOrEqual(19_900);
    expect(downloads.at(-1).at - failedAt).toBeLessThan(22_000);
    expect(document.querySelector('[data-book-age]').parentElement.textContent).not.toContain('last reload failed');
  }, T);

  it('after 60 seconds there is no bet from that book, and it is there again with the next one', async () => {
    await open();
    await estimate();
    await until(() => suggested());
    const good = downloads.at(-1).at;
    shop.ok = 500;
    while (Date.now() - good < 58_000) await wait(500);
    expect(suggested()).not.toBeNull();
    while (Date.now() - good < 62_500) await wait(500);
    expect(suggested()).toBeNull();
    expect(page()).toContain('The order book is out of date: it is more than 60 seconds old.');
    expect(tableSize()).toBe('1.0K');
    shop.ok = true;
    await until(() => suggested());
  }, T);

  it('is tried again after 20 seconds also while the price is outside the book, and not every 5', async () => {
    await open();
    await wait(6000);
    shop.ok = 500;
    const from = downloads.length;
    await price(id, 0.6);
    expect(downloads.length - from).toBe(1);
    const first = downloads.at(-1).at;
    await until(() => downloads.length - from === 2);
    expect(downloads.at(-1).at - first).toBeGreaterThanOrEqual(19_900);
  }, T);

  it('that no book ever came is said, and tried again after 20 seconds too', async () => {
    shop.ok = 500;
    await open();
    expect(page()).toContain('The order book could not be loaded.');
    shop.ok = true;
    await until(() => tableSize());
  }, T);
});

describe('no download', () => {
  it('while the tab is hidden, and one when it returns', async () => {
    await open();
    await wait(2000);
    await setHidden(true);
    expect(await count(() => wait(180_000))).toBe(0);
    expect(await count(async () => { await setHidden(false); await wait(1000); })).toBe(1);
  }, T);

  it('while the tab is hidden, also not when the price moves or the connection comes back', async () => {
    await open();
    await wait(6000);
    await setHidden(true);
    expect(await count(async () => { await price(id, 0.6); await act(async () => { window.dispatchEvent(new Event('online')); }); await wait(8000); })).toBe(0);
  }, T);

  it('while the tab is hidden, also not when a pause that the website asked for ends, but on return', async () => {
    await open();
    await wait(1000);
    shop.ok = 429;
    await act(async () => { fireEvent.click(screen.getByTitle('Refresh')); });
    await wait(500);
    shop.ok = true;
    await setHidden(true);
    expect(await count(() => wait(90_000))).toBe(0);
    expect(await count(async () => { await setHidden(false); await wait(1000); })).toBe(1);
  }, T);

  it('while the tab is hidden, also not for the Spread column', async () => {
    shop.ok = 500; // so that the column goes on asking
    id += 10;
    ctl.markets = [loaded(id), loaded(id + 1)];
    render(h(App));
    await wait(20_000);
    expect(downloads.length).toBeGreaterThan(1);
    await setHidden(true);
    await wait(500); // the one that is on its way
    expect(await count(() => wait(60_000))).toBe(0);
    await setHidden(false);
    expect(await count(() => wait(20_000))).toBeGreaterThan(0);
  }, T);

  it('once the market has closed', async () => {
    await open();
    closeOnSite(id, '["1","0"]');
    await resolveLive(id, 'YES');
    await wait(2000);
    expect(await count(async () => { await wait(30_000); await setHidden(true); await setHidden(false); await wait(1000); })).toBe(0);
  }, T);

  it('for a market without an order book', async () => {
    shop.none = true;
    await open();
    expect(await count(async () => { await wait(30_000); await setHidden(true); await setHidden(false); await wait(1000); })).toBe(0);
  }, T);

  it('once the panel is closed', async () => {
    await open();
    fireEvent.click(document.querySelector('.market-row').firstChild);
    await wait(500);
    expect(document.querySelector('h2.truncate')).toBeNull();
    expect(await count(async () => { await wait(30_000); await setHidden(true); await setHidden(false); await wait(1000); })).toBe(0);
  }, T);

  it('while the website asks for fewer requests, and one when that is over. The book stays', async () => {
    await open();
    await wait(1000);
    await act(async () => { triggerClobRateLimit(429); });
    expect(await count(async () => { await wait(25_000); await setHidden(true); await setHidden(false); await wait(30_000); })).toBe(0);
    expect(tableSize()).toBe('1.0K');
    expect(page()).not.toContain('last reload failed'); // none was tried
    expect(await count(() => wait(6000))).toBe(1);
  }, T);
});

describe('of one book there is only one download at a time', () => {
  it('whatever asks for it meanwhile', async () => {
    await open();
    shop.hold = true;
    const from = downloads.length;
    await until(() => shop.running > 0);
    fireEvent.click(screen.getByTitle('Refresh'));
    await setHidden(true); await setHidden(false);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await price(id, 0.6);
    await wait(5000);
    expect(shop.running).toBe(1);
    expect(downloads.length - from).toBe(1);
    await release();
  }, T);

  it('also when pointing at the row has begun it already', async () => {
    id += 10;
    ctl.markets = [loaded(id)];
    shop.hold = true;
    render(h(App));
    await until(() => shop.running === 1); // for the Spread column
    await openMarket(id);
    await wait(3000);
    expect(downloads.filter(({ token }) => token === `${id}1`)).toHaveLength(1);
    await release();
    expect(tableSize()).toBe('1.0K');
  }, T);
});

describe('an answer that comes too late', () => {
  it('after you switched sides is not shown', async () => {
    await open();
    shop.hold = true; shop.size = 80;
    await until(() => shop.running > 0);
    const late = shop.waiting.splice(0);
    shop.hold = false; shop.size = 90;
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'No' })[0]); });
    await until(() => tableSize() === '90');
    await act(async () => { late.forEach((resolve) => resolve()); await vi.advanceTimersByTimeAsync(0); });
    await wait(500);
    expect(tableSize()).toBe('90');
  }, T);

  it('after you opened another market is not shown', async () => {
    id += 10;
    ctl.markets = [loaded(id), loaded(id + 1)];
    render(h(App));
    await wait(5000);
    await openMarket(id);
    await until(() => tableSize());
    shop.hold = true; shop.size = 80;
    await until(() => shop.running > 0);
    const late = shop.waiting.splice(0);
    shop.hold = false; shop.size = 90;
    await openMarket(id + 1);
    await until(() => tableSize() === '90');
    await act(async () => { late.forEach((resolve) => resolve()); await vi.advanceTimersByTimeAsync(0); });
    await wait(500);
    expect(tableSize()).toBe('90');
    id += 10;
  }, T);
});

describe('beside the reload button', () => {
  it('is the age of the book, and the button downloads it at once', async () => {
    await open();
    await until(() => /^1[0-2] s old$/.test(age()));
    expect(document.querySelector('[data-book-age]').closest('div').contains(screen.getByTitle('Refresh'))).toBe(true);
    expect(await count(async () => { fireEvent.click(screen.getByTitle('Refresh')); await wait(100); })).toBe(1);
    expect(age()).toBe('0 s old');
  }, T);
});

describe('a price that has left the book', () => {
  it('and stays outside after the reload gives no bet, and says why', async () => {
    await open();
    await estimate();
    await until(() => suggested());
    await wait(6000);
    await sayLive({ event_type: 'best_bid_ask', asset_id: `${id}1`, best_bid: '0.49', best_ask: '0.51', timestamp: String(Date.now() + 60_000) }); // newer than any book
    await wait(2500);
    expect(suggested()).toBeNull();
    expect(page()).toContain('The order book is out of date: the price is 50.0¢');
  }, T);

  it('and is inside the new book at once does not make the bet flash', async () => {
    await open();
    await estimate();
    await until(() => suggested());
    await wait(6000);
    shop.bid = 0.42; shop.ask = 0.44;
    let gone = 0;
    const watch = new MutationObserver(() => { if (suggested() == null) gone++; });
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    shop.hold = true;
    await price(id, 0.43); // a second and a half
    expect(shop.running).toBe(1);
    await release();
    await wait(3000);
    watch.disconnect();
    expect(gone).toBe(0);
    expect(page()).toContain('43.0¢');
  }, T);
});
