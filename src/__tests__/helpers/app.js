/**
 * The real App with a made-up website: fetch and the live connection answer
 * from `site`. Used by the tests of what the app tells the user.
 *
 * A test file needs these mocks itself, because vi.mock is hoisted per file:
 *   vi.mock('../hooks/useMarkets', () => import('./helpers/app').then((m) => m.useMarketsMock));
 *   vi.mock('../components/FilterPanel', () => import('./helpers/app').then((m) => m.filterPanelMock));
 *   vi.mock('recharts', () => import('./helpers/app').then((m) => m.rechartsMock));
 */
import { useEffect, useState } from 'react';
import { act, fireEvent, screen } from '@testing-library/react';
import { expect, vi } from 'vitest';
import { processMarket } from '../../processMarket';
import { forgetPrices } from '../../priceMemory';
import { makeMarket } from './marketFixtures';

/** What the mocks and the tests share. */
export const ctl = { markets: [], setMarkets: null, setFilters: null, loading: false, refresh: async () => {} };

export const useMarketsMock = {
  useMarkets: () => {
    const [rawMarkets, setRawMarkets] = useState(ctl.markets);
    const [lastFetch, setLastFetch] = useState(null);
    ctl.setMarkets = (next) => act(async () => { setRawMarkets(next); setLastFetch(new Date()); });
    return { rawMarkets, setRawMarkets, loading: ctl.loading, error: null, progress: 0, lastFetch, noteRefreshed: () => setLastFetch(new Date()), refresh: () => ctl.refresh() };
  },
};
export const filterPanelMock = {
  default: function FilterPanel({ setFilters }) {
    useEffect(() => { ctl.setFilters = (changes) => act(async () => setFilters((f) => ({ ...f, ...changes }))); }, [setFilters]);
    return null;
  },
};
export const rechartsMock = Object.fromEntries(['AreaChart', 'Area', 'XAxis', 'YAxis', 'Tooltip', 'ResponsiveContainer', 'ReferenceLine', 'CartesianGrid', 'BarChart', 'Bar', 'LineChart', 'Line', 'Cell'].map((n) => [n, () => null]));

const conditionId = (id) => `0x${String(id).repeat(64).slice(0, 64)}`;
/** A market as the website sends it. */
export const raw = (id, over = {}) => makeMarket({
  id: String(id), question: `Will ${id} win?`, slug: `will-${id}-win`, clobTokenIds: JSON.stringify([`${id}1`, `${id}2`]), conditionId: conditionId(id),
  outcomePrices: '["0.4","0.6"]', volume: 50_000, volume24hr: 1_000 - Number(id) % 1000, description: 'The rules.', feesEnabled: false,
  events: [{ id: `e${id}`, slug: `event-${id}`, title: `Event ${id}` }], ...over,
});
export const loaded = (id, over) => processMarket(raw(id, over));

/** The website. `open`: id → an open market, those of `ctl.markets` unless set or taken out here; `closed`: id → the raw market as it is once closed; `answer(url)`: a Response of its own, or null. */
export let site;
class FakeSocket {
  static OPEN = 1;
  constructor() { this.readyState = 0; site.socket = this; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
  send(text) {
    if (text === 'PING') { setTimeout(() => this.onmessage?.({ data: 'PONG' }), 0); return; }
    const { operation, assets_ids } = JSON.parse(text);
    for (const asset of assets_ids) if (operation === 'unsubscribe') site.followed.delete(asset); else site.followed.add(asset);
  }
  close() { this.readyState = 3; }
}

/** The website lets the browser, and servers on the way, keep an answer this long: `max-age=300`. */
const KEPT_MS = 300_000;

/** Before each test. */
export function setUp() {
  localStorage.clear();
  forgetPrices();
  Object.assign(ctl, { markets: [], loading: false, refresh: vi.fn(async () => {}) });
  site = { events: [], open: new Map(), gone: new Set(), closed: new Map(), answer: null, requests: [], kept: new Map(), followed: new Set(), socket: null, hidden: false };
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('fetch', vi.fn(async (input) => {
    const url = String(input);
    site.requests.push(url);
    const own = await site.answer?.(url);
    if (own) return own;
    const kept = site.kept.get(url);
    if (kept && Date.now() - kept.at < KEPT_MS) return new Response(kept.body);
    const json = (body, status = 200) => {
      const text = JSON.stringify(body);
      if (url.includes('gamma') && status === 200) site.kept.set(url, { at: Date.now(), body: text });
      return new Response(text, { status });
    };
    const query = new URL(url, 'http://x').searchParams;
    if (/\/markets\?.*closed=true/.test(url)) {
      return json([...site.closed.values()].filter((m) => query.getAll('id').includes(m.id) || query.getAll('condition_ids').includes(m.conditionId) || query.get('slug') === m.slug));
    }
    if (/\/markets\?/.test(url) && (query.has('id') || query.has('condition_ids'))) {
      const known = [...new Set([...ctl.markets.map((m) => m.id), ...site.open.keys()])].filter((id) => !site.closed.has(id) && !site.gone.has(id)).map(onSite);
      return json(known.filter((m) => query.getAll('id').includes(m.id) || query.getAll('condition_ids').includes(m.conditionId)));
    }
    const id = url.match(/\/markets\/(\d+)/)?.[1];
    if (id) { const m = site.closed.get(id) ?? site.events.flatMap((e) => e.markets).find((x) => x.id === id); return json(m ?? {}, m ? 200 : 404); }
    if (url.includes('/events/keyset')) return json({ events: site.events, next_cursor: null });
    if (url.includes('/events?slug=')) return json(site.events.filter((e) => e.slug === query.get('slug')));
    if (url.includes('/events?limit=')) return json(site.events);
    if (url.includes('/book')) return json({ bids: [{ price: '0.39', size: '1000' }], asks: [{ price: '0.41', size: '1000' }] });
    if (url.includes('/data-api')) return json({ data: [], pagination: {} });
    return json([]);
  }));
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb) { this.cb = cb; }
    observe(target) { this.cb([{ target, contentRect: { width: 1200, height: 800 }, borderBoxSize: [{ blockSize: 44, inlineSize: 1200 }] }], this); }
    unobserve() {} disconnect() {}
  });
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => site.hidden);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (site.hidden ? 'hidden' : 'visible'));
  for (const m of ['log', 'warn', 'error', 'debug', 'info']) vi.spyOn(console, m).mockImplementation(() => {});
}

/** An open market on the website. It is the same every time it is asked for. */
const onSite = (id) => { if (!site.open.has(id)) site.open.set(id, raw(id)); return site.open.get(id); };
/** The website changes something about an open market, or `null` takes it away. */
export const changeOnSite = (id, over) => { if (over) site.open.set(String(id), { ...onSite(String(id)), ...over }); else site.gone.add(String(id)); };

/** In steps, because React shows what changed only at the end of each act(). */
export async function wait(ms) {
  do {
    const step = Math.min(ms, 500);
    await act(async () => { await vi.advanceTimersByTimeAsync(step); });
    ms -= step;
  } while (ms > 0);
}
/** Up to 20 seconds of the clock for `check`. */
export const until = async (check) => { for (let i = 0; i < 200 && !check(); i++) await wait(100); expect(check()).toBeTruthy(); };
/**
 * The clock goes on at noon tomorrow. For a time on screen that the app takes itself, some moment after
 * the event: called first in a test, the first minute is long enough that both are in it.
 */
export const startAtNoon = () => vi.setSystemTime(new Date().setHours(36, 0, 0, 0));
/** The computer sleeps this long, and the app has looked again and waited its 10 seconds. */
export const sleep = async (ms) => { await act(async () => { vi.setSystemTime(Date.now() + ms); document.dispatchEvent(new Event('visibilitychange')); }); await wait(12_000); };
export const setHidden = (hidden) => act(async () => { site.hidden = hidden; document.dispatchEvent(new Event('visibilitychange')); });

const say = (event) => act(async () => { site.socket.onmessage({ data: JSON.stringify(event) }); });
/** The live connection says that a market resolved: 'YES', 'NO' or null for no winner. */
export const resolveLive = (id, winner) => say({ event_type: 'market_resolved', market: conditionId(id), assets_ids: [`${id}1`, `${id}2`], winning_asset_id: winner === 'YES' ? `${id}1` : winner === 'NO' ? `${id}2` : null, winning_outcome: winner === 'YES' ? 'Yes' : winner === 'NO' ? 'No' : null, timestamp: String(Date.now()) });
/** The live connection has a new price of Yes. It is on screen a good second later. */
export const price = async (id, yes) => { await say({ event_type: 'best_bid_ask', asset_id: `${id}1`, best_bid: String(yes - 0.01), best_ask: String(yes + 0.01), timestamp: String(Date.now()) }); await wait(1500); };
/** The live connection has another best offer to buy and to sell Yes. "0" and "1" stand for no offer. */
export const quote = async (id, bid, ask) => { await say({ event_type: 'best_bid_ask', asset_id: `${id}1`, best_bid: String(bid ?? 0), best_ask: String(ask ?? 1), timestamp: String(Date.now()) }); await wait(1500); };
/** The live connection says what it likes. The clock is 1.5 seconds further then: for a time on screen, give the event its own `timestamp`. */
export const sayLive = async (event) => { await say({ timestamp: String(Date.now()), ...event }); await wait(1500); };
/** What a price on screen says, and what the pointer shows on it. */
export const readPrice = (el) => ({ text: el.textContent.replace(/\s+/g, ' ').trim(), hover: (el.closest('[title]') ?? el.querySelector('[title]'))?.title ?? '' });
/** The two prices in a market's row. */
export const rowPrices = (id) => { const [, yes, no] = rowOf(id).children; return { yes: readPrice(yes), no: readPrice(no) }; };
/** The two prices in the line under the question of the open market, and those in its card. */
export const panelPrices = () => {
  const line = (side) => [...document.querySelectorAll('span')].find((s) => s.firstChild?.data?.trim() === `${side}:` && s.firstElementChild)?.firstElementChild;
  const title = [...document.querySelectorAll('div')].find((d) => d.childElementCount === 0 && d.textContent === 'Share Price');
  const inCard = (side) => [...title.parentElement.querySelectorAll('div')].find((d) => d.childElementCount === 0 && d.textContent === side).nextElementSibling;
  return [{ yes: readPrice(line('Yes')), no: readPrice(line('No')) }, { yes: readPrice(inCard('Yes')), no: readPrice(inCard('No')) }];
};
/** The website has closed a market, with these final prices. */
export const closeOnSite = (id, outcomePrices, over = {}) => site.closed.set(String(id), raw(id, { closed: true, active: false, outcomePrices, umaResolutionStatus: 'resolved', closedTime: new Date().toISOString(), ...over }));

export const box = () => screen.getByPlaceholderText(/Search markets/);
export const paste = (text) => act(async () => { fireEvent.paste(box(), { clipboardData: { getData: () => text } }); });
export const rows = () => [...document.querySelectorAll('.market-row > :first-child a')].map((a) => a.textContent);
export const rowOf = (id) => screen.getByText(`Will ${id} win?`, { selector: 'a' }).closest('.market-row').firstChild;
export const openMarket = async (id) => { fireEvent.click(rowOf(id)); await until(() => openTitle() === `Will ${id} win?`); };
export const openTitle = () => document.querySelector('h2.truncate')?.textContent ?? null;
export const popups = () => [...document.querySelectorAll('[data-pop-up]')].map((p) => p.querySelector('[data-pop-up-text]').textContent);
export const historyButton = () => screen.getByRole('button', { name: /^History/ });
export const text = (selector) => document.querySelector(selector)?.textContent ?? null;
export const hold = (id, over = {}) => localStorage.setItem('polymarket-portfolio-manual', JSON.stringify([
  ...JSON.parse(localStorage.getItem('polymarket-portfolio-manual') ?? '[]'),
  { marketId: String(id), conditionId: conditionId(id), side: 'YES', size: 120, entryPrice: 0.4, market: loaded(id), addedAt: Date.now(), source: 'manual', ...over },
]));
