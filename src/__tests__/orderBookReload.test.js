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
import { clearClobRateLimit, onClobRateLimitChange, resetBackoff, triggerClobRateLimit } from '../ApiHealthManager';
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

  it.each([[5_000, 0], [25_000, 1]])('opened with a book that is %i ms old: %i download at once, and the next after 20 seconds', async (old, now) => {
    id += 10;
    ctl.markets = [loaded(id)];
    render(h(App));
    await wait(3000);
    cacheSet(bookCacheKey(`${id}1`), { bids: [{ price: 0.39, size: 777 }], asks: [{ price: 0.41, size: 777 }] }, 30_000);
    await wait(old);
    expect(await count(async () => { fireEvent.click(document.querySelector('.market-row').firstChild); await wait(5_000); })).toBe(now);
    expect(tableSize()).toBe(now ? '1.0K' : '777');
  }, T);

  it('switching back to a side whose book is 25 seconds old downloads it once', async () => {
    await open();
    const side = (name) => act(async () => { fireEvent.click(screen.getAllByRole('button', { name })[0]); });
    await side('No');
    await wait(25_000);
    expect(await count(async () => { await side('Yes'); await wait(5_000); })).toBe(1);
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

  it('also the price of No, when that is the side on screen', async () => {
    await open();
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'No' })[0]); });
    await until(() => downloads.at(-1).side === 'NO');
    await wait(6000);
    expect(await count(() => wait(12_000))).toBe(0); // No 60¢ is inside its book, and Yes 40¢ would not be
    shop.bid = 0.29; shop.ask = 0.31;
    expect(await count(() => price(id, 0.3))).toBe(1);
    expect(downloads.at(-1).side).toBe('NO');
  }, T);

  it('not a second time because the price on screen is still that of the book before', async () => {
    await open();
    await wait(6000);
    shop.bid = 0.44; shop.ask = 0.46; // and the live connection says nothing
    const from = downloads.length;
    await until(() => downloads.length > from);
    await wait(6000);
    expect(downloads.length - from).toBe(1);
    expect(page()).toContain('45.0¢');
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

  it('adds no line when the bet is another one because of it, which would move all that is below', async () => {
    await open();
    await estimate();
    await until(() => suggested());
    const was = suggested();
    shop.size = 700; // too few shares at 41¢ for that bet
    await until(() => suggested() !== was);
    expect(suggested()).not.toBeNull();
    for (let s = 0; s < 45; s++) { await wait(1000); expect(document.querySelector('[data-bet-change]')).toBeNull(); }
  }, T);

  it('is not blamed in that line when the bet is gone: the card has the reason, here a bet that is too small', async () => {
    await open();
    await estimate();
    await until(() => suggested());
    shop.size = 1; // 41¢, and the smallest bet is $1
    await until(() => !suggested());
    expect(page()).toContain('is below minimum practical size ($1).');
    await wait(11_000);
    for (let s = 0; s < 30; s++) { await wait(1000); expect(document.querySelector('[data-bet-change]').textContent).toMatch(/^Was \$\d+ at [^.]+\.$/); }
  }, T);

  it('leaves too few shares for a bet: the closed sizer says so too, and suggests nothing', async () => {
    await open();
    await estimate();
    await until(() => suggested());
    fireEvent.click(screen.getByText('collapse'));
    expect(page()).toMatch(/~\$\d+ suggested/);
    shop.size = 1;
    await until(() => !/~\$[1-9]\d* suggested/.test(page()));
    expect(page()).toContain('no bet: Calculated bet ($0.41) is below minimum practical size ($1).');
    expect(page()).not.toContain('suggested');
    await wait(11_000);
    expect(document.querySelector('[data-bet-change]').textContent).toMatch(/^Was \$\d+ at [^.]+\.$/);
  }, T);

  it('is not blamed when there is no reliable price', async () => {
    await open();
    await estimate();
    await until(() => suggested());
    await sayLive({ event_type: 'best_bid_ask', asset_id: `${id}1`, best_bid: '0.2', best_ask: '0.8', timestamp: String(Date.now() + 60_000) });
    await until(() => !suggested());
    expect(page()).toContain('This market has no reliable price now.');
    await wait(11_000);
    for (let s = 0; s < 30; s++) { await wait(1000); expect(document.querySelector('[data-bet-change]').textContent).toMatch(/^Was \$\d+ at [^.]+\.$/); }
  }, T);

  it('is not blamed when no new one came', async () => {
    await open();
    await estimate();
    await until(() => suggested());
    shop.ok = 500;
    await wait(80_000);
    expect(suggested()).toBeNull();
    expect(page()).toContain('out of date');
    expect(document.querySelector('[data-bet-change]').textContent).toMatch(/^Was \$\d+ at [^.]+\.$/);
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
    while (Date.now() - good < 59_500) await wait(100);
    expect(suggested()).not.toBeNull();
    while (Date.now() - good <= 60_100) await wait(100);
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

  it('because the website wants fewer requests is said until the pause is over, and then a new one comes at once', async () => {
    await open();
    await wait(1000);
    shop.ok = 429;
    await act(async () => { fireEvent.click(screen.getByTitle('Refresh')); });
    shop.ok = true;
    for (let s = 0; s < 55; s++) {
      if (s === 10) await act(async () => { fireEvent.click(screen.getByTitle('Refresh')); });
      await wait(1000);
      expect(page()).toContain('last reload failed');
    }
    expect(await count(() => wait(7000))).toBe(1);
    expect(page()).not.toContain('last reload failed');
  }, T);

  it('that no book ever came is said, and tried again after 20 seconds too', async () => {
    shop.ok = 500;
    await open();
    expect(page()).toContain('The order book could not be loaded.');
    shop.ok = true;
    await until(() => tableSize());
  }, T);
});

it('an answer that was on its way while the computer slept is as old as the question: no bet from it, and a new one at once', async () => {
  await open();
  await estimate();
  await until(() => suggested());
  shop.hold = true;
  await until(() => shop.running === 1);
  const from = downloads.length;
  await act(async () => { vi.setSystemTime(Date.now() + 3_600_000); document.dispatchEvent(new Event('visibilitychange')); });
  await act(async () => { shop.waiting.splice(0).forEach((resolve) => resolve()); await vi.advanceTimersByTimeAsync(0); });
  expect(suggested()).toBeNull();
  expect(age()).toBe('60 min old');
  await wait(1000);
  expect(downloads.length - from).toBe(1);
  await release();
  expect(suggested()).not.toBeNull();
}, T);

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

  it('while the tab is hidden, also when the panel opens then, and one when it returns', async () => {
    id += 10;
    ctl.markets = [loaded(id)];
    render(h(App));
    await wait(3000);
    await setHidden(true);
    await wait(35_000); // the one for the Spread column is no longer kept
    expect(await count(async () => { fireEvent.click(document.querySelector('.market-row').firstChild); await wait(30_000); })).toBe(0);
    expect(await count(async () => { await setHidden(false); await wait(1000); })).toBe(1);
    expect(tableSize()).toBe('1.0K');
  }, T);

  it('while the tab is hidden, also not for the rest of the rows that the Spread column was asking for', async () => {
    id += 100;
    ctl.markets = Array.from({ length: 10 }, (_, i) => loaded(id + i));
    render(h(App));
    await until(() => downloads.length >= 2);
    await setHidden(true);
    await wait(500); // the one that is on its way
    expect(await count(() => wait(30_000))).toBe(0);
    await setHidden(false);
    await wait(5_000);
    expect(new Set(downloads.map(({ token }) => token)).size).toBe(10);
    id += 100;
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

  it.each(['opened in a hidden tab', 'whose list of markets was loaded again in a hidden tab'])('while the website asks for fewer requests, in a panel %s, and one when that is over', async (how) => {
    id += 10;
    ctl.markets = [loaded(id)];
    shop.none = how.startsWith('whose');
    render(h(App));
    await wait(3000);
    if (shop.none) {
      await openMarket(id);
      expect(page()).toContain('has no order book');
    }
    await setHidden(true);
    await wait(35_000);
    if (shop.none) { shop.none = false; await ctl.setMarkets([loaded(id)]); } else fireEvent.click(document.querySelector('.market-row').firstChild);
    await wait(500);
    await act(async () => { triggerClobRateLimit(429); });
    expect(await count(async () => { await setHidden(false); await wait(50_000); })).toBe(0);
    expect(await count(() => wait(12_000))).toBe(1);
    expect(tableSize()).toBe('1.0K');
  }, T);

  it.each(['a panel that was opened', 'the button that was pressed'])('that %s during the pause asked for is made up for as soon as it is over', async (what) => {
    await open();
    await wait(1000);
    if (what.startsWith('a panel')) {
      fireEvent.click(document.querySelector('.market-row').firstChild); // closed
      await wait(35_000);
    }
    let over = null;
    const stop = onClobRateLimitChange((limited) => { if (!limited) over = Date.now(); });
    await act(async () => { triggerClobRateLimit(429); });
    const from = downloads.length;
    await wait(52_000);
    if (what.startsWith('a panel')) fireEvent.click(document.querySelector('.market-row').firstChild);
    else await act(async () => { fireEvent.click(screen.getByTitle('Refresh')); });
    await wait(500);
    expect(page()).not.toContain('last reload failed'); // none was tried
    await until(() => downloads.length > from);
    expect(over).not.toBeNull();
    expect(downloads.at(-1).at - over).toBeLessThanOrEqual(1100);
    stop();
  }, T);

  it('is lost because a pause begins while it runs and the button is pressed', async () => {
    await open();
    shop.hold = true; shop.size = 80;
    await until(() => shop.running === 1);
    await act(async () => { triggerClobRateLimit(429); });
    await act(async () => { fireEvent.click(screen.getByTitle('Refresh')); });
    await release();
    expect(tableSize()).toBe('80');
  }, T);

  it('is lost because a pause begins while a side is loading and you switch away and back', async () => {
    const side = (name) => act(async () => { fireEvent.click(screen.getAllByRole('button', { name })[0]); });
    await open();
    shop.hold = true; shop.size = 80;
    await side('No');
    expect(shop.running).toBe(1);
    await act(async () => { triggerClobRateLimit(429); });
    await side('Yes');
    expect(tableSize()).toBe('1.0K');
    await side('No');
    await release();
    expect(tableSize()).toBe('80');
    expect(page()).not.toContain('could not be loaded');
  }, T);

  it('is lost because a pause begins during a reload and you switch away and back', async () => {
    const side = (name) => act(async () => { fireEvent.click(screen.getAllByRole('button', { name })[0]); });
    await open();
    shop.hold = true; shop.size = 80;
    await until(() => shop.running === 1);
    await act(async () => { triggerClobRateLimit(429); });
    await side('No');
    await side('Yes');
    expect(tableSize()).toBe('1.0K');
    await release();
    expect(tableSize()).toBe('80');
  }, T);

  it('is promised for a side that you switch to during a pause: it could not be loaded, also while the other side loads', async () => {
    await open();
    shop.hold = true;
    await until(() => shop.running === 1);
    await act(async () => { triggerClobRateLimit(429); });
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'No' })[0]); });
    expect(page()).toContain('The order book could not be loaded.');
    shop.size = 80;
    await release();
    expect(page()).toContain('The order book could not be loaded.');
    expect(tableSize()).toBeNull();
  }, T);

  it('is given up because a pause begins during the first and the button is pressed: it is still loading', async () => {
    id += 10;
    ctl.markets = [loaded(id)];
    render(h(App));
    await wait(35_000); // the one for the Spread column is no longer kept
    shop.hold = true;
    await openMarket(id);
    expect(shop.running).toBe(1);
    await act(async () => { triggerClobRateLimit(429); });
    await act(async () => { fireEvent.click(screen.getByTitle('Refresh')); });
    expect(page()).not.toContain('could not be loaded');
    await release();
    expect(tableSize()).toBe('1.0K');
  }, T);

  it('is left out because the clock of the computer was put back: the age of the book is not known then', async () => {
    await open();
    await wait(3000);
    expect(await count(async () => { vi.setSystemTime(Date.now() - 3_600_000); await wait(1500); })).toBe(1);
    expect(age()).toMatch(/^[0-2] s old$/);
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
  it('the age counts from the start of a download, also for whoever joins it later', async () => {
    await open();
    shop.hold = true;
    await until(() => shop.running === 1);
    const begun = Date.now();
    await wait(4000);
    expect(await count(async () => { fireEvent.click(screen.getByTitle('Refresh')); await wait(100); })).toBe(0);
    await release();
    await wait(1000);
    expect(parseInt(age(), 10)).toBeGreaterThanOrEqual(Math.floor((Date.now() - begun) / 1000) - 1);
  }, T);

  it('the age counts from the start of a download that pointing at the row began, also when it is opened again', async () => {
    id += 10;
    ctl.markets = [loaded(id)];
    shop.hold = true;
    render(h(App));
    await until(() => shop.running === 1); // for the Spread column
    await wait(3000);
    await openMarket(id);
    await wait(1000);
    const asked = downloads.at(-1).at;
    await release();
    const close = () => act(async () => { fireEvent.click(document.querySelector('.market-row').firstChild); });
    for (let i = 0; i < 2; i++) {
      await wait(1000);
      expect(parseInt(age(), 10)).toBeGreaterThanOrEqual(Math.floor((Date.now() - asked) / 1000) - 1);
      await close(); await wait(500); await close(); await wait(500);
    }
  }, T);

  it('the age counts from when the book was asked for, as nobody knows when on the way it was true', async () => {
    await open();
    shop.hold = true;
    await until(() => shop.running === 1);
    await wait(4000);
    await release();
    expect(age()).toMatch(/^[3-5] s old$/);
  }, T);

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

  it('and was outside for longer once does not make the bet flash the next time', async () => {
    await open();
    await estimate();
    await until(() => suggested());
    await wait(6000);
    const sayNewer = (bid, ask, later) => sayLive({ event_type: 'best_bid_ask', asset_id: `${id}1`, best_bid: bid, best_ask: ask, timestamp: String(Date.now() + later) }); // than any book
    await sayNewer('0.49', '0.51', 60_000);
    await wait(2500);
    expect(suggested()).toBeNull();
    await sayNewer('0.39', '0.41', 70_000);
    await until(() => suggested());
    await wait(6000);
    shop.hold = true;
    let gone = 0;
    const watch = new MutationObserver(() => { if (suggested() == null) gone++; });
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    await sayNewer('0.42', '0.44', 80_000);
    watch.disconnect();
    expect(gone).toBe(0);
    await release();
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

it('a market without token IDs has no order book to load, and nothing says that one is loading', async () => {
  id += 10;
  ctl.markets = [{ ...loaded(id), clobTokenIds: [] }];
  render(h(App));
  await wait(3000);
  await openMarket(id);
  await until(() => screen.queryByText('expand'));
  fireEvent.click(screen.getByText('expand'));
  await wait(1000);
  expect(page()).not.toMatch(/order book is loading|Loading\.\.\./);
  expect(page()).toContain('The app cannot load an order book for this market.');
  expect(downloads).toEqual([]);
}, T);
