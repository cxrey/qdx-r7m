// @vitest-environment jsdom
/** In the open panel: why the suggested bet is gone or another one, what could not be loaded, and an estimate from another tab. */
import { createElement as h } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react';

vi.mock('../hooks/useMarkets', () => import('./helpers/app').then((m) => m.useMarketsMock));
vi.mock('../components/FilterPanel', () => import('./helpers/app').then((m) => m.filterPanelMock));
vi.mock('recharts', () => import('./helpers/app').then((m) => m.rechartsMock));

import App from '../App';
import '../components/MarketDetailPanel';
import '../components/KellyCalculator';
import { clearClobRateLimit } from '../ApiHealthManager';
import { getEstimates } from '../estimates';
import { whenText } from '../formatters';
import { messages } from '../messages';
import { ctl, site, setUp, loaded, wait, until, price, closeOnSite, hold, openMarket, resolveLive, text, startAtNoon } from './helpers/app';

let id = 2000; // a new market each time: order books are kept between tests
const SETTINGS = { bankroll: 1000, maxPositionPct: 100, maxTotalExposure: 100, minPracticalBet: 5, defaultFraction: 0.25 };
const book = (bid, ask) => { site.answer = (url) => (url.includes('/book') ? new Response(JSON.stringify({ bids: [{ price: String(bid), size: '10000' }], asks: [{ price: String(ask), size: '10000' }] })) : null); };
/** Offers to sell at these prices: [price, shares], cheapest first. */
const offers = (...asks) => { site.answer = (url) => (url.includes('/book') ? new Response(JSON.stringify({ bids: [{ price: '0.39', size: '10000' }], asks: asks.map(([at, size]) => ({ price: String(at), size: String(size) })) })) : null); };
const click = (element) => act(async () => { fireEvent.click(element); });
const slider = () => document.querySelector('input[type="range"][min="1"][max="99"]');
const estimate = (pct) => act(async () => { fireEvent.change(slider(), { target: { value: String(pct) } }); });
const bet = () => { const shown = [...document.querySelectorAll('span.text-2xl')].map((s) => s.textContent).find((t) => /^\$\d+$/.test(t)); return shown ? Number(shown.slice(1)) : null; };
const line = () => text('[data-bet-change]');
const reload = async () => { await click(screen.getByTitle('Refresh')); await wait(500); };
const otherTab = (key, value) => act(async () => { localStorage.setItem(key, value); window.dispatchEvent(new StorageEvent('storage', { key })); });
const inOtherTab = (yes, at = Date.now()) => {
  const key = `pm_estimates:${id}`;
  const record = getEstimates(id) ?? { marketId: String(id), question: `Will ${id} win?`, outcomes: ['Yes', 'No'], outcome: null, versions: [] };
  return otherTab(key, JSON.stringify({ ...record, versions: [...record.versions, { at: new Date(at).toISOString(), side: 'YES', yes, yesPrice: 0.4, noPrice: 0.6 }] }));
};
/** `heldElsewhere`: shares held in the other market, `id + 5000`. */
async function start({ pct = 70, expand = true, heldElsewhere = 0 } = {}) {
  id++;
  ctl.markets = [loaded(id), loaded(id + 5000)];
  if (heldElsewhere) hold(id + 5000, { size: heldElsewhere });
  render(h(App));
  await wait(1000);
  await openMarket(id);
  await until(() => screen.queryByText('Position Sizer (Kelly)'));
  if (!expand) return;
  await click(screen.getByText('Position Sizer (Kelly)'));
  if (pct != null) { await estimate(pct); await until(() => bet() > 0); }
}

beforeEach(() => { setUp(); clearClobRateLimit(); localStorage.setItem('pm_kelly_settings', JSON.stringify(SETTINGS)); book(0.39, 0.41); });
afterEach(() => { cleanup(); clearClobRateLimit(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the suggested bet', () => {
  it('is gone because a share costs more now: what it was, and both costs, after 10 seconds', async () => {
    startAtNoon();
    await start();
    const was = bet();
    book(0.74, 0.76);
    await price(id, 0.75);
    await reload();
    const at = whenText(Date.now());
    expect(bet()).toBe(null);
    expect(line()).toBe(null);
    await wait(11_000);
    expect(line()).toBe(`Was $${was} at ${at}. A share now costs 76¢, it was 41¢.`);
    expect(messages.getState()).toMatchObject({ popups: [], list: [] });
    book(0.39, 0.41);
    await price(id, 0.4);
    await reload();
    expect(bet()).toBe(was);
    expect(line()).toBe(null);
  });

  it('is back within 10 seconds: not a word', async () => {
    await start();
    await price(id, 0.6); // the order book does not fit this price, and the website has no other one
    await wait(2_500);
    expect(bet()).toBe(null);
    await wait(3_000);
    await price(id, 0.4);
    await wait(20_000);
    expect(bet()).toBeGreaterThan(0);
    expect(line()).toBe(null);
  });

  it('is gone for a reason that stands above the line: that is not repeated', async () => {
    await start();
    const was = bet();
    site.answer = (url) => (url.includes('/book') ? new Response('{}', { status: 500 }) : null);
    await wait(75_000);
    expect(document.body.textContent).toContain('it is more than 60 seconds old');
    expect(line()).toMatch(new RegExp(`^Was \\$${was} at .+\\.$`));
    expect(line()).not.toContain('costs');
    book(0.39, 0.41);
    await reload();
    expect(line()).toBe(null);
  });

  describe('is gone because of a limit', () => {
    const LIMITED = { ...SETTINGS, maxTotalExposure: 10, minPracticalBet: 10 };
    it('while no offer changed: nothing of a cost, though the few shares left to buy would cost less each', async () => {
      localStorage.setItem('pm_kelly_settings', JSON.stringify(LIMITED));
      offers([0.41, 30], [0.45, 10_000]);
      await start({ heldElsewhere: 102 });
      expect(bet()).toBe(59); // 30 shares at 41¢ and the others at 45¢: 44.1¢ each
      await price(id + 5000, 0.94);
      expect(bet()).toBe(null);
      expect(document.body.textContent).toContain('Calculated bet ($4.12) is below minimum practical size ($10).');
      await wait(11_000);
      expect(line()).toMatch(/^Was \$59 at [^.]+\.$/);
    });

    it('while a share costs more too, but less than the estimate: the cost is not the reason, so it is not given', async () => {
      localStorage.setItem('pm_kelly_settings', JSON.stringify(LIMITED));
      await start({ heldElsewhere: 102 });
      expect(bet()).toBe(59);
      await price(id + 5000, 0.94);
      book(0.42, 0.44);
      await price(id, 0.43);
      await reload();
      await wait(11_000);
      expect(bet()).toBe(null);
      expect(line()).toMatch(/^Was \$59 at [^.]+\.$/);
    });
  });

  it('is gone because a share costs more now: both costs are of the same small order, and the new one is that on the card', async () => {
    offers([0.41, 30], [0.45, 10_000]);
    await start();
    expect(document.body.textContent).toMatch(/shares at 44\.\d+c all-in/);
    offers([0.76, 30], [0.8, 10_000]);
    await price(id, 0.75);
    await reload();
    await wait(11_000);
    expect(document.body.textContent).toContain('a share costs 76.00c');
    expect(line()).toMatch(/^Was \$\d+ at [^.]+\. A share now costs 76¢, it was 41¢\.$/);
  });

  it('is another one because the price beside it changed: no line', async () => {
    await start();
    const was = bet();
    book(0.42, 0.44);
    await price(id, 0.43);
    await reload();
    await wait(12_000);
    expect(bet()).not.toBe(was);
    expect(bet()).toBeGreaterThan(0);
    expect(line()).toBe(null);
  });

  it('is another one because of another tab, until it is that bet again or the user changes something', async () => {
    startAtNoon();
    await start();
    const was = bet();
    await otherTab('pm_kelly_settings', JSON.stringify({ ...SETTINGS, bankroll: 500 }));
    const at = whenText(Date.now());
    expect(Math.abs(bet() - was / 2)).toBeLessThanOrEqual(1);
    await wait(11_000);
    expect(line()).toBe(`Was $${was} at ${at}. Your settings changed in another tab.`);
    await reload(); // still the reason
    await wait(1_000);
    expect(line()).toContain('Your settings changed in another tab.');
    await otherTab('pm_kelly_settings', JSON.stringify(SETTINGS));
    expect(line()).toBe(null);
    await otherTab('pm_kelly_settings', JSON.stringify({ ...SETTINGS, bankroll: 500 }));
    await wait(11_000);
    expect(line()).toContain('Your settings changed');
    await estimate(72);
    expect(line()).toBe(null);
    await wait(12_000);
    expect(line()).toBe(null);
  });

  it('is another one because the user holds more now', async () => {
    localStorage.setItem('pm_kelly_settings', JSON.stringify({ ...SETTINGS, maxPositionPct: 10 }));
    await start();
    expect(bet()).toBe(100);
    await act(async () => { hold(id, { size: 100 }); window.dispatchEvent(new StorageEvent('storage', { key: 'polymarket-portfolio-manual' })); });
    await wait(11_000);
    expect(bet()).toBe(60);
    expect(line()).toMatch(/^Was \$100 at .+\. Your holdings changed\.$/);
  });

  it('is said while the sizer is closed too, and not at all once the market has resolved', async () => {
    await start();
    await click(screen.getByText('Position Sizer (Kelly)'));
    await otherTab('pm_kelly_settings', JSON.stringify({ ...SETTINGS, bankroll: 500 }));
    await wait(11_000);
    expect(line()).toContain('Your settings changed in another tab.');
    closeOnSite(id, '["1","0"]');
    await resolveLive(id, 'YES');
    await wait(12_000);
    expect(line()).toBe(null);
  });
});

describe('what could not be loaded', () => {
  const failing = (what) => { let fails = true; site.answer = (url) => (url.includes(what) && fails ? new Response('', { status: 500 }) : null); return () => { fails = false; }; };
  it('the order book: said where it belongs, with a way to try again', async () => {
    const mend = failing('/book');
    await start({ pct: null });
    await until(() => document.body.textContent.includes('The order book could not be loaded.'));
    expect(document.body.textContent).toContain('No Suggested Bet');
    mend();
    await click(screen.getAllByRole('button', { name: 'Try again' }).find((b) => b.parentElement.textContent.startsWith('The order book')));
    await wait(500);
    expect(document.body.textContent).not.toContain('could not be loaded. Try again');
    expect(messages.getState().list).toEqual([]);
  });

  it('the price history', async () => {
    const mend = failing('prices-history');
    await start({ expand: false });
    await until(() => document.body.textContent.includes('The price history could not be loaded. Try again'));
    mend();
    await click(screen.getAllByRole('button', { name: 'Try again' }).find((b) => b.parentElement.textContent.startsWith('The price history')));
    await until(() => document.body.textContent.includes('No price data available')); // loaded, and there is none
  });

  it('that the website has no order book is not called a failure', async () => {
    site.answer = (url) => (url.includes('/book') ? new Response('{"error":"No orderbook exists for the requested token id"}', { status: 404 }) : null);
    await start({ pct: null });
    await until(() => document.body.textContent.includes('Polymarket has no order book for this market.'));
    expect(document.body.textContent).not.toMatch(/order book could not be loaded|or this market has none/);
  });
});

describe('an estimate from another tab', () => {
  it('is offered, taken over without being saved again, and then no longer offered', async () => {
    await start({ pct: null });
    const at = whenText(Date.now());
    await inOtherTab(0.62);
    expect(text('[data-other-tab]')).toBe(`You entered 62% in another tab at ${at}. Use it`);
    await click(screen.getByRole('button', { name: 'Use it' }));
    expect(text('[data-other-tab]')).toBe(null);
    expect(slider().value).toBe('62');
    expect(bet()).toBeGreaterThan(0);
    await wait(3_000);
    expect(getEstimates(id).versions).toHaveLength(1);
  });

  it('names the side when No is selected, and is gone once an own one is entered', async () => {
    await start({ pct: null });
    await click(screen.getByRole('button', { name: /^Buy No/ }));
    await inOtherTab(0.62);
    expect(text('[data-other-tab]')).toMatch(/^You entered 38% for No in another tab at .+\. Use it$/);
    await estimate(45);
    expect(text('[data-other-tab]')).toBe(null);
    await wait(2_000);
    expect(text('[data-other-tab]')).toBe(null);
  });

  it('own estimates, older ones and those of an import are not offered', async () => {
    await start();
    await wait(2_000);
    expect(getEstimates(id).versions).toHaveLength(1);
    expect(text('[data-other-tab]')).toBe(null);
    await inOtherTab(0.3, Date.now() - 86_400_000);
    expect(text('[data-other-tab]')).toBe(null);
  });
});
