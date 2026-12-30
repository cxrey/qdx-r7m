// @vitest-environment jsdom
/**
 * A closed market has no order book any more. Asking for one is useless, and
 * so is asking again for one that the website says does not exist. The whole
 * app runs here, and the made-up website counts what it is asked.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement as h } from 'react';
import { render, cleanup, fireEvent, screen } from '@testing-library/react';
import App from '../App';
import '../components/MarketDetailPanel';
import '../components/KellyCalculator';
import { resetGammaPause } from '../gammaPause';
import { clearClobRateLimit, resetBackoff } from '../ApiHealthManager';
import { resetEmptyResults } from '../batchFetchUtils';
import { ctl, site, setUp, loaded, wait, until, rows, rowOf, openMarket, resolveLive } from './helpers/app';

vi.mock('../hooks/useMarkets', () => import('./helpers/app').then((m) => m.useMarketsMock));
vi.mock('../components/FilterPanel', () => import('./helpers/app').then((m) => m.filterPanelMock));
vi.mock('recharts', () => import('./helpers/app').then((m) => m.rechartsMock));

const T = 90_000;
const MINUTE = 60_000;
let missing; // the markets whose order book the website does not have
let next = 7000; // other markets in each test: the app remembers what it downloaded
let open, other;

beforeEach(() => {
  setUp();
  resetEmptyResults();
  missing = new Set();
  [open, other] = [String(next++), String(next++)];
  site.answer = (url) => (url.includes('/book') && missing.has(url.match(/token_id=(\d+)\d$/)[1])
    ? new Response('{"error":"No orderbook exists for the requested token id"}', { status: 404 }) : null);
  ctl.markets = [loaded(open), loaded(other)];
});
afterEach(() => { cleanup(); resetGammaPause(); clearClobRateLimit(); resetBackoff(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** How often the app has asked for an order book of this market. */
const asked = (id) => site.requests.filter((url) => new RegExp(`/book\\?token_id=${id}\\d$`).test(url)).length;
const start = async () => {
  render(h(App));
  await until(() => rows().length === 2 && asked(open) > 0 && asked(other) > 0);
};
const hover = async (id) => { fireEvent.mouseEnter(rowOf(id)); await wait(2000); fireEvent.mouseLeave(rowOf(id)); };
const refreshList = (...ids) => ctl.setMarkets(ids.map((id) => loaded(id)));
const reload = () => screen.getByRole('button', { name: '↻' });

describe('order books that do not exist', () => {
  it.each([['with a winner', 'YES'], ['without a result', null]])('a market that has closed %s is never asked about again', async (_, winner) => {
    await start();
    await wait(2 * MINUTE);
    expect(asked(open), 'an open market is looked up every minute').toBeGreaterThan(1);
    missing.add(open);
    await resolveLive(open, winner);
    await wait(1000);
    const [before, ofOther] = [asked(open), asked(other)];
    await wait(5 * MINUTE);
    await hover(open);
    expect(rows(), 'its row is still on screen').toContain(`Will ${open} win?`);
    expect(asked(open)).toBe(before);
    expect(asked(other), 'the open one goes on').toBeGreaterThan(ofOther + 2);
  }, T);

  it('the website has none for an open market: asked again only after the next list refresh', async () => {
    missing.add(open);
    await start();
    await wait(5 * MINUTE);
    await hover(open);
    expect(asked(open)).toBe(1);
    await refreshList(open, other);
    await wait(5 * MINUTE);
    expect(asked(open)).toBe(2);
    missing.clear(); // now it has one
    await refreshList(open, other);
    await wait(3 * MINUTE);
    expect(asked(open)).toBeGreaterThan(3);
  }, T);

  it('nor does a list refresh ask about a market that has closed', async () => {
    missing.add(open);
    await start();
    await resolveLive(open, 'YES');
    await wait(1000);
    const before = asked(open);
    await ctl.setMarkets([{ ...loaded(open), closed: true, active: false }, loaded(other)]);
    await wait(3 * MINUTE);
    expect(asked(open)).toBe(before);
  }, T);

  it('an opened market that closes: no request for Yes or for No, and it says that there is no order book', async () => {
    await start();
    await openMarket(open);
    await wait(2000);
    missing.add(open);
    await resolveLive(open, 'YES');
    await wait(1000);
    const before = asked(open);
    fireEvent.click(screen.getByRole('button', { name: 'No' }));
    await wait(2 * MINUTE);
    fireEvent.click(reload());
    await wait(2000);
    expect(asked(open)).toBe(before);
    expect(reload().disabled).toBe(true);
    expect(screen.getAllByText(/has no order book/).length).toBeGreaterThan(0);
  }, T);

  it('an opened market without an order book: loaded by the next list refresh, if there is one then', async () => {
    missing.add(open);
    await start();
    await openMarket(open);
    await wait(2 * MINUTE);
    fireEvent.click(screen.getByRole('button', { name: 'No' }));
    fireEvent.click(reload());
    await wait(2000);
    expect(asked(open)).toBe(1);
    expect(screen.getAllByText(/has no order book/).length).toBeGreaterThan(0);
    missing.clear();
    await refreshList(open, other);
    await wait(5000);
    expect(screen.queryByText(/has no order book/)).toBeNull();
    expect(reload().disabled).toBe(false);
  }, T);

  it('a download that failed is tried again, as before', async () => {
    let fail = true;
    const answer = site.answer;
    site.answer = (url) => (fail && url.includes(`/book?token_id=${open}`) ? new Response('', { status: 500 }) : answer(url));
    await start();
    await wait(30_000);
    expect(asked(open)).toBeGreaterThan(2);
    fail = false;
    await wait(15_000);
    const before = asked(open);
    await wait(20_000);
    expect(asked(open)).toBe(before);
  }, T);
});
