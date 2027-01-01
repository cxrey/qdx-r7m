// @vitest-environment jsdom
/**
 * The price of Yes and of No in every state a market can be in, however the app
 * came to know it: when loading, live, while polling, in a search, and from a
 * pasted link. Only a bid and an ask at most 10c apart give a price.
 */
import { createElement as h } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';

vi.mock('../hooks/useMarkets', () => import('./helpers/app').then((m) => m.useMarketsMock));
vi.mock('../components/FilterPanel', () => import('./helpers/app').then((m) => m.filterPanelMock));
vi.mock('recharts', () => import('./helpers/app').then((m) => m.rechartsMock));

import App from '../App';
import '../components/MarketDetailPanel';
import '../components/KellyCalculator';
import { resetGammaPause } from '../gammaPause';
import { clearClobRateLimit, resetBackoff } from '../ApiHealthManager';
import { resetEmptyResults } from '../batchFetchUtils';
import { whenText } from '../formatters';
import { ctl, site, setUp, raw, loaded, wait, until, rows, price, quote, sayLive, rowPrices, panelPrices, openMarket, openTitle, changeOnSite, paste, box, rowOf, startAtNoon } from './helpers/app';
import { PRICE_CASES, listedAs, bookAs } from './helpers/priceCases';
import { v2Trade, envelope } from './helpers/dataApiV2Fixtures';

const T = 60_000;
const json = (body) => new Response(JSON.stringify(body));
let bookOf; // id → { bid, ask }: what the website has as the order book
let tradesOf; // conditionId → rows

beforeEach(() => {
  setUp(); resetGammaPause(); clearClobRateLimit(); resetBackoff(); resetEmptyResults();
  bookOf = new Map(PRICE_CASES.map((c) => [String(c.id), c]));
  tradesOf = new Map();
  site.answer = (url) => {
    const q = new URL(url, 'http://x').searchParams;
    const token = q.get('token_id');
    if (url.includes('/book') && bookOf.has(token.slice(0, -1))) return json(bookAs(bookOf.get(token.slice(0, -1)), token.endsWith('2') ? 'NO' : 'YES'));
    if (url.includes('/v2/trades') && tradesOf.has(q.get('condition'))) return json(envelope(tradesOf.get(q.get('condition'))));
    return null;
  };
});
afterEach(() => { cleanup(); resetGammaPause(); clearClobRateLimit(); resetBackoff(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const ready = (id) => until(() => rows().includes(`Will ${id} win?`));
/** A sentence, in plain words, whatever the state. */
const SENTENCE = /(?:\S+ ){4,}\S+\./;
function expectCase({ name, yes, no, last, reliable, bid, ask }, prices, was) {
  for (const [side, [text, onHover]] of [['yes', yes], ['no', no]]) {
    const shown = prices[side];
    const what = `${name}, ${side}: “${shown.text}” / “${shown.hover}”`;
    expect.soft(shown.text, what).toBe(text);
    expect.soft(shown.hover, what).toContain(onHover);
    expect.soft(shown.hover, what).toMatch(SENTENCE);
    expect.soft(`${shown.text} ${shown.hover}`, what).not.toMatch(/\bold\b|out of date/);
    if (last != null && (bid == null) !== (ask == null)) expect.soft(shown.hover, what).toMatch(/last trade/i);
    if (reliable || !was) expect.soft(shown.hover, what).not.toMatch(/\bwas [\d.]+¢/);
    else expect.soft(shown.hover, what).toContain(`was ${was[side]} at `);
  }
}

describe('when loading', () => {
  it.each(PRICE_CASES)('$name', async (c) => {
    ctl.markets = [loaded(c.id, listedAs(c))];
    render(h(App));
    await ready(c.id);
    expectCase(c, rowPrices(c.id));
    await openMarket(c.id);
    await until(() => document.body.textContent.includes('Share Price'));
    for (const prices of panelPrices()) expectCase(c, prices);
  }, T);

  it('a market whose first outcome is No has its prices the right way round', async () => {
    const c = PRICE_CASES[3];
    // The website's bid and ask are those of its first outcome
    ctl.markets = [loaded(c.id, { ...listedAs({ bid: 0.555, ask: 0.98 }), outcomes: '["No","Yes"]', clobTokenIds: JSON.stringify([`${c.id}2`, `${c.id}1`]) })];
    render(h(App));
    await ready(c.id);
    expectCase(c, rowPrices(c.id));
  }, T);
});

describe('after a live update', () => {
  const EVENTS = {
    best_bid_ask: (id, { bid, ask }) => ({ event_type: 'best_bid_ask', asset_id: `${id}1`, best_bid: String(bid ?? 0), best_ask: String(ask ?? 1) }),
    price_change: (id, { bid, ask }) => ({ event_type: 'price_change', market: 'c', price_changes: [{ asset_id: `${id}1`, price: '0.01', size: '5', side: 'BUY', best_bid: String(bid ?? 0), best_ask: String(ask ?? 1) }] }),
    'price_change of No': (id, { bid, ask }) => ({ event_type: 'price_change', market: 'c', price_changes: [{ asset_id: `${id}2`, price: '0.01', size: '5', side: 'BUY', best_bid: String(ask == null ? 0 : Number((1 - ask).toFixed(4))), best_ask: String(bid == null ? 1 : Number((1 - bid).toFixed(4))) }] }),
    book: (id, c) => ({ event_type: 'book', asset_id: `${id}1`, market: 'c', ...bookAs(c) }),
  };
  it.each(Object.keys(EVENTS))('%s: every state, and “was” with the last reliable price', async (event) => {
    bookOf.clear(); // the same as before for all: 39 and 41c
    ctl.markets = PRICE_CASES.map((c) => loaded(c.id, { lastTradePrice: c.last }));
    render(h(App));
    await ready(1101);
    expect(rowPrices(1103).yes.text).toBe('40.0¢');
    for (const c of PRICE_CASES) await sayLive(EVENTS[event](c.id, c));
    for (const c of PRICE_CASES) expectCase(c, rowPrices(c.id), { yes: '40¢', no: '60¢' });
    // And back
    for (const c of PRICE_CASES) await quote(c.id, 0.59, 0.61);
    for (const c of PRICE_CASES) expect([rowPrices(c.id).yes.text, rowPrices(c.id).no.text]).toEqual(['60.0¢', '40.0¢']);
    expect(rowPrices(1103).yes.hover).not.toContain('was ');
  }, T);

  it('an open market shows the same as its row', async () => {
    const c = PRICE_CASES[3];
    bookOf.clear();
    ctl.markets = [loaded(c.id)];
    render(h(App));
    await openMarket(c.id);
    await quote(c.id, c.bid, c.ask);
    for (const prices of [rowPrices(c.id), ...panelPrices()]) expectCase(c, prices, { yes: '40¢', no: '60¢' });
  }, T);

  it('“was” has the last reliable price and when it was still right', async () => {
    startAtNoon();
    bookOf.clear();
    ctl.markets = [loaded(1101)];
    render(h(App));
    await ready(1101);
    await price(1101, 0.12);
    const at = whenText(Date.now());
    await quote(1101, 0.02, null);
    await wait(180_000);
    expect(rowPrices(1101).yes.text).toBe('above 2¢');
    expect(rowPrices(1101).yes.hover).toMatch(new RegExp(`\\bwas 12¢ at ${at}`));
    expect(rowPrices(1101).no.hover).toMatch(new RegExp(`\\bwas 88¢ at ${at}`));
  }, T);
});

describe('the last trade', () => {
  const c = { ...PRICE_CASES[2], id: 1203 }; // not opened in another test: its trades would be known already
  beforeEach(() => { bookOf.set('1203', c); bookOf.set('1210', PRICE_CASES[9]); bookOf.set('1211', PRICE_CASES[9]); });
  const at = () => Math.floor(Date.now() / 1000);

  it('has its time once the website said it, whichever side was traded', async () => {
    const year = new Date().getFullYear() + 1;
    vi.setSystemTime(new Date(year, 0, 3, 12)); // so one trade is of today, one of this year and one of the year before
    ctl.markets = [loaded(c.id, listedAs(c)), loaded(1210, listedAs(PRICE_CASES[9])), loaded(1211, listedAs(PRICE_CASES[9]))];
    const [trade1, trade2, trade3] = [at() - 3600, at() - 5 * 86_400, at() - 86_400];
    tradesOf.set(ctl.markets[0].conditionId, [v2Trade({ token_id: `${c.id}1`, condition_id: ctl.markets[0].conditionId, price: 0.02, timestamp: trade1 })]);
    // Nobody traded Yes since: the list does not have the newer trade of No
    tradesOf.set(ctl.markets[1].conditionId, [v2Trade({ token_id: '12102', condition_id: ctl.markets[1].conditionId, outcome: 'No', outcome_index: 1, price: 0.9, timestamp: trade2 })]);
    tradesOf.set(ctl.markets[2].conditionId, [v2Trade({ token_id: '12112', condition_id: ctl.markets[2].conditionId, outcome: 'No', outcome_index: 1, price: 0.9, timestamp: trade3 })]);
    render(h(App));
    await ready(c.id);
    await until(() => /last trade .+/.test(rowPrices(c.id).yes.text));
    expect(rowPrices(c.id).yes.text).toBe('2¢ last trade 11:00 AM');
    expect(rowPrices(c.id).no.text).toBe('98¢ last trade 11:00 AM');
    await until(() => /last trade .+/.test(rowPrices(1210).yes.text));
    expect(rowPrices(1210).yes.text).toBe(`10¢ last trade Dec 29, ${year - 1}, 12:00 PM`);
    expect(rowPrices(1210).no.text).toBe(`90¢ last trade Dec 29, ${year - 1}, 12:00 PM`);
    await until(() => /last trade .+/.test(rowPrices(1211).yes.text));
    expect(rowPrices(1211).yes.text).toBe('10¢ last trade Jan 2, 12:00 PM');
  }, T);

  // The website's list has only the last trade of Yes: until the trades are downloaded, an older one is on screen
  it('is looked up for the rows that show one before all other rows, however far down they are', async () => {
    const wide = Array.from({ length: 4 }, (_, i) => loaded(1240 + i, { ...listedAs(c), volume24hr: 1 }));
    for (const { id } of wide) bookOf.set(id, c);
    ctl.markets = [...Array.from({ length: 12 }, (_, i) => loaded(1250 + i, listedAs(PRICE_CASES[0]))), ...wide];
    for (const m of ctl.markets) tradesOf.set(m.conditionId, [v2Trade({ token_id: `${m.id}2`, condition_id: m.conditionId, outcome: 'No', outcome_index: 1, price: 0.7, timestamp: at() - 3600 })]);
    render(h(App));
    await ready(1243);
    const asked = () => site.requests.filter((url) => url.includes('/v2/trades')).map((url) => new URL(url, 'http://x').searchParams.get('condition'));
    await until(() => asked().length >= 4);
    expect(new Set(asked().slice(0, 4))).toEqual(new Set(wide.map((m) => m.conditionId)));
    await wait(1500);
    for (const { id } of wide) expect(rowPrices(id).yes.text).toMatch(/^30¢ last trade ./);
  }, T);

  it('comes live too, of Yes or of No, and does not move a reliable price', async () => {
    startAtNoon(); // at midnight the expected text would get a date that the row, drawn before, does not have
    ctl.markets = [loaded(c.id, listedAs(c)), loaded(1101, listedAs(PRICE_CASES[0]))];
    render(h(App));
    await ready(c.id);
    /** → when the trade was made (ms) */
    const trade = async (id, side, p) => {
      const madeAt = Date.now();
      await sayLive({ event_type: 'last_trade_price', asset_id: `${id}${side}`, market: 'c', price: String(p), size: '10', side: 'BUY', timestamp: String(madeAt) });
      return madeAt;
    };
    const first = await trade(c.id, 1, 0.09);
    expect(rowPrices(c.id).yes.text).toBe(`9¢ last trade ${whenText(first)}`);
    const second = await trade(c.id, 2, 0.7);
    expect([rowPrices(c.id).yes.text, rowPrices(c.id).no.text]).toEqual([`30¢ last trade ${whenText(second)}`, `70¢ last trade ${whenText(second)}`]);
    await trade(1101, 1, 0.9);
    expect(rowPrices(1101).yes.text).toBe('12.0¢');
  }, T);
});

it('while polling: every state, and “was” with the last reliable price', async () => {
  vi.stubGlobal('WebSocket', class { static OPEN = 1; constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 3; this.onclose?.({ code: 1006 }); }, 100); } send() {} close() {} });
  bookOf.clear();
  ctl.markets = PRICE_CASES.map((c) => loaded(c.id, { lastTradePrice: c.last }));
  render(h(App));
  await ready(1101);
  await wait(6 * 60_000);
  expect(rowPrices(1104).yes.text).toBe('40.0¢');
  bookOf = new Map(PRICE_CASES.map((c) => [String(c.id), c]));
  for (const c of PRICE_CASES) changeOnSite(c.id, listedAs(c));
  await wait(65_000);
  for (const c of PRICE_CASES) expectCase(c, rowPrices(c.id), { yes: '40¢', no: '60¢' });
}, 2 * T);

describe('found in another way', () => {
  const events = () => PRICE_CASES.map((c) => ({ id: `e${c.id}`, slug: `event-${c.id}`, title: `Event ${c.id}`, startDate: new Date().toISOString(), volume: 50_000, active: true, tags: [], markets: [raw(c.id, listedAs(c))] }));

  it('in a search: every state', async () => {
    site.events = events();
    ctl.markets = [loaded(1)];
    render(h(App));
    fireEvent.change(box(), { target: { value: 'win' } });
    await until(() => rows().length === PRICE_CASES.length + 1);
    for (const c of PRICE_CASES) expectCase(c, rowPrices(c.id));
  }, T);

  it.each(PRICE_CASES)('from a pasted link: $name', async (c) => {
    site.events = events();
    ctl.markets = [loaded(1)];
    render(h(App));
    await ready(1);
    await paste(`https://polymarket.com/event/event-${c.id}`);
    await until(() => openTitle() === `Will ${c.id} win?`);
    for (const prices of [rowPrices(c.id), ...panelPrices()]) expectCase(c, prices);
  }, T);
});

describe('what else the app downloads', () => {
  it('an order book that came for the Spread column gives the price too, so the two agree', async () => {
    const c = PRICE_CASES[3];
    ctl.markets = [loaded(c.id)]; // the list had 39 and 41c
    render(h(App));
    await ready(c.id);
    expect(rowPrices(c.id).yes.text).toBe('40.0¢');
    await until(() => rowPrices(c.id).yes.text !== '40.0¢');
    expectCase(c, rowPrices(c.id), { yes: '40¢', no: '60¢' });
  }, T);

  it('the chart does not: its points are midpoints of whatever offers there were, and the panel says so', async () => {
    const c = PRICE_CASES[3];
    const answer = site.answer;
    site.answer = (url) => (url.includes('prices-history') ? json({ data: [{ timestamp: 1, price: 0.3 }, { timestamp: Math.floor(Date.now() / 1000), price: 0.2325 }], pagination: {} }) : answer(url));
    ctl.markets = [loaded(c.id, listedAs(c))];
    render(h(App));
    await openMarket(c.id);
    await wait(3000);
    for (const prices of [rowPrices(c.id), ...panelPrices()]) expectCase(c, prices);
    expect(document.querySelector('[data-chart-note]').textContent).toMatch(/middle|halfway/);
  }, T);

  it('the fee column has no fee without a price to buy at', async () => {
    const fees = { feesEnabled: true, feeSchedule: { rate: 0.05, exponent: 1, takerOnly: true, rebateRate: 0 } };
    ctl.markets = [loaded(1101, { ...listedAs(PRICE_CASES[0]), ...fees }), loaded(1104, { ...listedAs(PRICE_CASES[3]), ...fees })];
    render(h(App));
    await ready(1104);
    const fee = (id) => rowOf(id).children[8].textContent;
    expect(fee(1101)).toMatch(/^\d\.\d\d¢$/);
    expect(fee(1104)).toBe('—');
  }, T);
});
