// @vitest-environment jsdom
/**
 * What uses a price uses only a reliable one: filters, sorting, holdings, the
 * exposure limit, saved estimates, messages and the bet sizer. In the real app.
 */
import { createElement as h } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react';

vi.mock('../hooks/useMarkets', () => import('./helpers/app').then((m) => m.useMarketsMock));
vi.mock('../components/FilterPanel', () => import('./helpers/app').then((m) => m.filterPanelMock));
vi.mock('recharts', () => import('./helpers/app').then((m) => m.rechartsMock));

import App from '../App';
import '../components/MarketDetailPanel';
import '../components/KellyCalculator';
import '../components/PortfolioDashboard';
import '../components/EstimatesPage';
import { resetGammaPause } from '../gammaPause';
import { clearClobRateLimit, resetBackoff } from '../ApiHealthManager';
import { resetEmptyResults } from '../batchFetchUtils';
import { compareWithMarket } from '../estimateScoring';
import { getEstimates, listEstimates } from '../estimates';
import { messages } from '../messages';
import { ctl, site, setUp, raw, loaded, wait, until, rows, quote, openMarket, closeOnSite, hold, text, box, rowOf } from './helpers/app';
import { PRICE_CASES, listedAs, bookAs } from './helpers/priceCases';
import { v2Position, envelope } from './helpers/dataApiV2Fixtures';

const T = 60_000;
const SETTINGS = { bankroll: 1000, maxPositionPct: 100, maxTotalExposure: 100, minPracticalBet: 1, defaultFraction: 0.25 };
const WALLET = '0x' + '1'.repeat(40);
const unreliable = PRICE_CASES.filter((c) => !c.reliable);
const names = (...ids) => ids.map((id) => `Will ${id} win?`);
const click = (element) => act(async () => { fireEvent.click(element); });
const button = (name) => screen.getByRole('button', { name });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
let offers; // id → { bid, ask }: what the website has as the order book
let wallet; // its positions
const market = (id, { over, ...c }) => { offers.set(String(id), c); return loaded(id, { ...listedAs(c), ...over }); };
/** The list as loaded: markets with these offers, from 7001 on. */
const start = async (...cases) => {
  ctl.markets = cases.map((c, i) => market(7001 + i, c));
  render(h(App));
  await until(() => rows().length === cases.length);
};

beforeEach(() => {
  setUp(); resetGammaPause(); clearClobRateLimit(); resetBackoff(); resetEmptyResults();
  localStorage.setItem('pm_kelly_settings', JSON.stringify(SETTINGS));
  offers = new Map();
  wallet = [];
  site.answer = (url) => {
    const q = new URL(url, 'http://x').searchParams;
    const token = q.get('token_id');
    if (url.includes('/book') && offers.has(token.slice(0, -1))) return json(bookAs(offers.get(token.slice(0, -1)), token.endsWith('2') ? 'NO' : 'YES'));
    if (url.includes('/v2/positions')) return json(envelope(wallet));
    return null;
  };
});
afterEach(() => { cleanup(); resetGammaPause(); clearClobRateLimit(); resetBackoff(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('price filters', () => {
  const partly = () => text('[data-partly-inside]');
  const ONLY_SELLERS = { ask: 0.001 };
  const WIDE = { bid: 0.02, ask: 0.445 };

  it('Yes: only a market whose whole possible range is inside the limits passes', async () => {
    await start({ bid: 0.02, ask: 0.04 }, ONLY_SELLERS, WIDE, { bid: 0.78 }, { ...WIDE, last: 0.03 }, {});
    await ctl.setFilters({ yesPriceRange: [0, 5] });
    await wait(1000);
    expect(rows().sort()).toEqual(names(7001, 7002));
    // Never in it: above 78¢. Partly: 2 to 44.5¢, with and without a trade, and no offers at all
    expect(partly()).toMatch(/^3 markets are hidden because only a part of their possible price range is inside your price limits\. ?Show them$/);
    await click(button('Show them'));
    expect(rows().sort()).toEqual(names(7001, 7002, 7003, 7005, 7006));
    expect(partly()).toMatch(/3 of the markets below .*Hide them$/);
    await click(button('Hide them'));
    expect(rows().sort()).toEqual(names(7001, 7002));
    await ctl.setFilters({ yesPriceRange: [2, 95] });
    await wait(1000);
    expect(rows().sort()).toEqual(names(7001, 7003, 7005)); // below 0.1¢ is 0 to 0.1¢: outside
    expect(partly()).toMatch(/^2 markets are hidden/);
  }, T);

  it('No: the other way round', async () => {
    await start({ bid: 0.96, ask: 0.98 }, { bid: 0.999 }, WIDE, { ask: 0.22 });
    await ctl.setFilters({ noPriceRange: [0, 5] });
    await wait(1000);
    expect(rows().sort()).toEqual(names(7001, 7002));
    expect(partly()).toBeNull(); // No: 55.5 to 98¢, and above 78¢
    await ctl.setFilters({ noPriceRange: [60, 100] });
    await wait(1000);
    expect(rows()).toEqual(names(7004));
    expect(partly()).toMatch(/^1 market is hidden because only a part of its possible price range is inside your price limits\. ?Show it$/);
  }, T);

  it('without price limits every market is there, whatever its price', async () => {
    await start(...PRICE_CASES);
    expect(partly()).toBeNull();
    await ctl.setFilters({ yesPriceRange: [0, 100], noPriceRange: [0, 100] });
    await wait(1000);
    expect(rows()).toHaveLength(PRICE_CASES.length);
  }, T);

  it('one that another filter hides as well is not counted, and those shown go when a limit changes', async () => {
    await start({ bid: 0.02, ask: 0.04 }, WIDE, { ...WIDE, over: { volume: 60_000 } });
    await ctl.setFilters({ yesPriceRange: [0, 5], volumeRange: [55_000, 50_000_000] });
    await wait(1000);
    expect(partly()).toMatch(/^1 market is hidden/);
    await ctl.setFilters({ volumeRange: [10_000, 50_000_000] });
    await wait(1000);
    await click(button('Show them'));
    expect(rows()).toHaveLength(3);
    await ctl.setFilters({ yesPriceRange: [0, 6] });
    await wait(1000);
    expect(rows()).toEqual(names(7001));
  }, T);

  it('in a search too, and they are not counted twice', async () => {
    await start({ bid: 0.02, ask: 0.04 }, WIDE, { bid: 0.78 });
    await ctl.setFilters({ yesPriceRange: [0, 5] });
    fireEvent.change(box(), { target: { value: 'win' } });
    await until(() => document.body.textContent.includes('Your filters hide'));
    expect(partly()).toMatch(/^1 market is hidden/);
    expect(document.body.textContent).toContain('Your filters hide 1 matching market.');
  }, T);

  it('a live change of the offers takes a market out of the list, and “Show why” says why', async () => {
    await start({ bid: 0.02, ask: 0.04 }, { bid: 0.01, ask: 0.03 }, { bid: 0.03, ask: 0.05 });
    await ctl.setFilters({ yesPriceRange: [0, 5] });
    await wait(1000);
    await quote(7002, 0.01, 0.6);
    await quote(7003, 0.5, 0.8);
    await wait(12_000);
    expect(rows()).toEqual(names(7001));
    await click(button('Show why'));
    const why = [...document.querySelectorAll('[data-left-market]')].map((e) => e.textContent).sort();
    expect(why[0]).toMatch(/^Will 7002 win\?: .*1¢ to 60¢/);
    expect(why[0]).toMatch(/your limit is 5¢/);
    expect(why[1]).toMatch(/^Will 7003 win\?: .*50¢ to 80¢/);
    expect(why.join()).not.toMatch(/30\.5¢|65¢/); // the midpoints
  }, T);
});

describe('sorting by price', () => {
  // Midpoints of 7003 to 7006 would be 23.25, 12.5, 89 and 50¢
  const CASES = [{ bid: 0.29, ask: 0.31 }, { bid: 0.69, ask: 0.71 }, { bid: 0.02, ask: 0.445, last: 0.9 }, { ask: 0.25 }, { bid: 0.78 }, {}]
    .map((c) => ({ ...c, over: { feesEnabled: true, feeSchedule: { rate: 0.05, exponent: 1, takerOnly: true, rebateRate: 0 } } }));
  it.each([
    ['yesPrice', true, [7001, 7002]], ['yesPrice', false, [7002, 7001]],
    ['noPrice', true, [7002, 7001]], ['noPrice', false, [7001, 7002]],
    ['fee', true, null], ['fee', false, null],
  ])('%s, ascending %s: markets without a reliable price come last', async (sortBy, sortAsc, first) => {
    await start(...CASES);
    await ctl.setFilters({ sortBy, sortAsc });
    await wait(1000);
    expect(rows().slice(2).sort()).toEqual(names(7003, 7004, 7005, 7006));
    if (first) expect(rows().slice(0, 2)).toEqual(names(...first));
  }, T);
});

describe('holdings', () => {
  const line = (id) => screen.getAllByTitle(`Will ${id} win?`).find((e) => e.parentElement.matches('.grid') && e.textContent).parentElement.textContent.replace(/\s+/g, ' ');
  const tile = (label) => screen.getByText(label).parentElement.textContent;
  const openTab = async () => { await click(button(/^Portfolio/)); await until(() => screen.queryByText('Total Value')); };

  it('added by hand: the range instead of a value, left out of totals and profit, and counted', async () => {
    ctl.markets = [market(7001, { bid: 0.49, ask: 0.51 }), ...unreliable.map((c) => market(c.id, c))];
    hold(7001, { size: 100, entryPrice: 0.4 });
    for (const c of unreliable) { hold(c.id, { side: 'YES', size: 100 }); hold(c.id, { side: 'NO', size: 100 }); }
    render(h(App));
    await openTab();
    await wait(1000);
    const RANGE = { 1103: ['2¢ to 44.5¢', '55.5¢ to 98¢'], 1104: ['2¢ to 44.5¢', '55.5¢ to 98¢'], 1105: ['25¢ to 35.1¢', '64.9¢ to 75¢'], 1106: ['below 25¢', 'above 75¢'], 1107: ['below 25¢', 'above 75¢'], 1108: ['above 78¢', 'below 22¢'], 1109: ['above 78¢', 'below 22¢'], 1110: ['7¢ last trade', '93¢ last trade'], 1111: ['no price', 'no price'] };
    for (const c of unreliable) {
      const shown = screen.getAllByTitle(`Will ${c.id} win?`).map((e) => e.parentElement.textContent);
      expect.soft(shown.some((t) => t.includes(RANGE[c.id][0])), `${c.name}, yes: ${shown}`).toBe(true);
      expect.soft(shown.some((t) => t.includes(RANGE[c.id][1])), `${c.name}, no: ${shown}`).toBe(true);
    }
    expect(tile('Total Value')).toMatch(/\$50\.00.*18 without a reliable price/);
    expect(tile('Total P&L')).toMatch(/\+\$10\.00.*18 without a reliable price/);
    expect(tile('In profit now')).toContain('1 of 1');
  }, T);

  it('of a market that is not in the list: its offers are asked for, by hand and in the wallet', async () => {
    const gone = { 8001: { bid: 0.02, ask: 0.445 }, 8002: { ask: 0.25 }, 8003: { bid: 0.49, ask: 0.51 } };
    const conditions = {};
    for (const [id, c] of Object.entries(gone)) {
      const m = raw(id, listedAs(c));
      conditions[id] = m.conditionId;
      site.open.set(id, m);
      site.events.push({ id: `e${id}`, slug: `e-${id}`, markets: [m] });
    }
    ctl.markets = [market(7001, { bid: 0.49, ask: 0.51 })];
    hold(8001, { size: 100, entryPrice: 0.4 });
    localStorage.setItem('polymarket-portfolio-wallet', WALLET);
    // The wallet's own list has the midpoint as the price
    wallet = [
      v2Position({ token_id: '80022', condition_id: conditions[8002], title: 'Will 8002 win?', outcome: 'No', outcome_index: 1, current_size: 100, avg_price: 0.4, current_price: 0.875 }),
      v2Position({ token_id: '80031', condition_id: conditions[8003], title: 'Will 8003 win?', current_size: 100, avg_price: 0.4, current_price: 0.5 }),
    ];
    render(h(App));
    await openTab();
    await until(() => /2¢ to 44\.5¢/.test(line(8001)) && /above 75¢/.test(line(8002)) && /50\.0¢/.test(line(8003)));
    expect(tile('Total Value')).toMatch(/\$50\.00.*2 without a reliable price/);
    expect(document.body.textContent).not.toMatch(/87\.5|23\.25/);
  }, T);

  it('that lose their reliable price live leave the totals', async () => {
    ctl.markets = [market(7001, { bid: 0.49, ask: 0.51 }), market(7002, { bid: 0.29, ask: 0.31 })];
    hold(7001, { size: 100 }); hold(7002, { size: 100 });
    render(h(App));
    await openTab();
    await wait(1000);
    expect(tile('Total Value')).toContain('$80.00');
    await quote(7002, null, 0.31);
    expect(tile('Total Value')).toMatch(/\$50\.00.*1 without a reliable price/);
    expect(line(7002)).toContain('below 31¢');
  }, T);
});

describe('the bet sizer', () => {
  const slider = () => document.querySelector('input[type="range"][min="1"][max="99"]');
  const enter = (pct) => act(async () => { fireEvent.change(slider(), { target: { value: String(pct) } }); });
  const sizer = () => screen.getByText('Position Sizer (Kelly)').closest('.rounded-lg').textContent;
  const openSizer = async (id) => {
    await openMarket(id);
    await until(() => screen.queryByText('Position Sizer (Kelly)'));
    await click(screen.getByText('Position Sizer (Kelly)'));
    await wait(1000);
  };

  it.each(unreliable)('$name: starts in the middle, names no market price, and suggests nothing on either side', async (c) => {
    ctl.markets = [market(c.id, c)];
    render(h(App));
    await until(() => rows().length === 1);
    await openSizer(c.id);
    expect(slider().value).toBe('50');
    const middle = Number((((c.bid ?? 0) + (c.ask ?? 1)) * 50).toFixed(2));
    for (const [side, own] of [['Yes', c.yes[0]], ['No', c.no[0]]]) {
      await click(screen.getByText(new RegExp(`^Buy ${side}`), { selector: 'button' }));
      await enter(side === 'Yes' ? 99 : 98.5);
      expect(sizer()).toContain('No Suggested Bet');
      expect(sizer()).toContain('no reliable price');
      expect(sizer()).toContain(own);
      expect(sizer()).not.toMatch(/showing the market price|Suggested Position Size|out of date/);
      expect(sizer()).not.toContain(`${middle}¢`);
      expect(sizer()).not.toContain(`${middle.toFixed(1)}c`);
    }
  }, T);

  it('a holding without a reliable price counts at the lowest offer to sell, or $1 without sellers', async () => {
    localStorage.setItem('pm_kelly_settings', JSON.stringify({ ...SETTINGS, maxTotalExposure: 30, defaultFraction: 1 }));
    ctl.markets = [market(7001, { bid: 0.39, ask: 0.41 }), market(7002, { bid: 0.02, ask: 0.445, last: 0.02 }), market(7003, { bid: 0.78 })];
    hold(7002, { side: 'YES', size: 200 });  // 200 × 44.5¢ = $89
    hold(7002, { side: 'NO', size: 100 });   // 100 × 98¢ = $98
    hold(7003, { side: 'YES', size: 100 });  // nobody sells: $100
    render(h(App));
    await until(() => rows().length === 3);
    await openSizer(7001);
    await enter(95);
    await until(() => sizer().includes('Suggested Position Size'));
    expect(sizer()).toMatch(/Total exposure limit: \$13 remaining of \$300 max/);
    expect(sizer()).toMatch(/200 shares of "Will 7002 win\?" at 44\.5¢/);
    expect(sizer()).toMatch(/100 shares of "Will 7003 win\?" at \$1/);
  }, T);

  it('the entry price of a position to add is empty without a reliable price', async () => {
    await start({ bid: 0.29, ask: 0.31 }, { bid: 0.02, ask: 0.445, last: 0.02 }, { ask: 0.25 });
    for (const [id, own] of [[7001, '30.0'], [7002, ''], [7003, '']]) {
      await click(rowOf(id).querySelector('button[title="Add to portfolio"]'));
      const inputs = [...document.querySelectorAll('form input')];
      expect(inputs[1].value).toBe(own);
      await click(screen.getByText('No', { selector: 'form button' }));
      expect([...document.querySelectorAll('form input')][1].value).toBe(own && '70.0');
      await click(button('Cancel'));
    }
  }, T);
});

describe('saved estimates', () => {
  const slider = () => document.querySelector('input[type="range"][min="1"][max="99"]');
  const estimate = async (id, pct) => {
    await openMarket(id);
    await until(() => screen.queryByText('Position Sizer (Kelly)'));
    if (!slider()) await click(screen.getByText('Position Sizer (Kelly)'));
    await act(async () => { fireEvent.change(slider(), { target: { value: String(pct) } }); });
    await wait(3000);
  };
  const settle = (id) => closeOnSite(id, '["1","0"]', { closedTime: new Date(Date.now() + 1000).toISOString(), endDate: new Date(Date.now() + 1000).toISOString() });

  it.each(unreliable)('$name: saves that there was no reliable market price, and is not scored against one', async (c) => {
    ctl.markets = [market(c.id, c)];
    render(h(App));
    await until(() => rows().length === 1);
    await estimate(c.id, 60);
    expect(getEstimates(c.id).versions.at(-1)).toMatchObject({ yes: 0.6, yesPrice: null, noPrice: null, reliablePrice: false });
    expect(document.body.textContent).toMatch(/Saved: 60\.0% for Yes, when the market had no reliable price/);
    settle(c.id);
    await click(button(/^My Estimates/));
    await until(() => getEstimates(c.id).outcome != null);
    const { scored, leftOut } = compareWithMarket(listEstimates().records, Date.now() + 1e10);
    expect(scored).toEqual([]);
    expect(leftOut[0].reason).toMatch(/no reliable market price/i);
  }, T);

  it('with a reliable price it is saved, and that it was one', async () => {
    ctl.markets = [market(7001, { bid: 0.29, ask: 0.31 })];
    render(h(App));
    await until(() => rows().length === 1);
    await estimate(7001, 60);
    expect(getEstimates(7001).versions.at(-1)).toMatchObject({ yes: 0.6, reliablePrice: true });
    expect(getEstimates(7001).versions.at(-1).yesPrice).toBeCloseTo(0.3);
  }, T);

  it('those saved before stay exactly as they are, are scored as before, and are marked and counted', async () => {
    const version = (over = {}) => ({ at: '2026-06-01T10:00:00.000Z', side: 'YES', yes: 0.6, yesPrice: 0.5, noPrice: 0.5, priceStale: false, endDate: '2026-06-10T00:00:00.000Z', closed: false, ...over });
    const record = (id, versions, outcome = null) => ({ outcome, marketId: String(id), question: `Will ${id} win?`, slug: 's', conditionId: `c${id}`, outcomes: ['Yes', 'No'], versions });
    const won = { result: 'YES', closedAt: '2026-06-11T00:00:00.000Z', endDate: '2026-06-10T00:00:00.000Z', recordedAt: '2026-06-11T00:00:00.000Z', eventId: 'e1', eventSlug: 's', gameId: null, tags: [] };
    const saved = {
      'pm_estimates:1': JSON.stringify(record(1, [version()], won)),
      'pm_estimates:2': JSON.stringify(record(2, [version(), version({ at: '2026-06-02T10:00:00.000Z' })])),
      'pm_estimates:3': JSON.stringify(record(3, [version({ reliablePrice: true })])),
    };
    for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value);
    ctl.markets = [market(7001, { bid: 0.29, ask: 0.31 })];
    render(h(App));
    await click(button(/^My Estimates/));
    await wait(2000);
    for (const [key, value] of Object.entries(saved)) expect(localStorage.getItem(key)).toBe(value);
    expect(text('[data-unchecked-prices]')).toMatch(/^3 of your 4 saved estimates, in 2 markets/);
    expect(screen.getByText(/Scored \(1\)/)).toBeTruthy();
    expect([...document.querySelectorAll('[data-unchecked]')]).toHaveLength(2);
  }, T);
});

describe('messages', () => {
  it('about a market without a reliable price name no price of it', async () => {
    const c = PRICE_CASES[3];
    ctl.markets = [market(c.id, c), market(7001, { bid: 0.29, ask: 0.31 })];
    hold(c.id, { size: 100 });
    site.open.set(String(c.id), raw(c.id, listedAs(c)));
    render(h(App));
    await until(() => rows().length === 2);
    await wait(5000);
    site.open.set(String(c.id), { ...site.open.get(String(c.id)), description: 'Other rules.' });
    await wait(330_000);
    const said = messages.getState().list.map((m) => m.text).join('\n');
    expect(said).toContain(`Will ${c.id} win?`);
    expect(said).not.toMatch(/23\.25|44\.5|¢/);
  }, T);
});
