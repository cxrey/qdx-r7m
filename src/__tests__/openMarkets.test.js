/**
 * Downloading the list of all open markets for the search: complete, in as few
 * requests as possible, and stopped at once when the website says so.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { openMarketParts, newMarketParts, downloadOpenMarkets } from '../openMarkets';
import { plainText } from '../utils/marketSearch';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const HOUR = 3_600_000;
const market = (id, over = {}) => ({ id, question: `Question ${id}?`, description: 'The rules.', outcomes: '["Yes","No"]', outcomePrices: '["0.4","0.6"]', bestBid: 0.39, bestAsk: 0.41, clobTokenIds: `["${id}y","${id}n"]`, active: true, closed: false, archived: false, ...over });
const event = (id, hoursAgo, over = {}) => ({ id: String(id), slug: `event-${id}`, title: `Event ${id}`, startDate: new Date(NOW - hoursAgo * HOUR).toISOString(), active: true, closed: false, markets: [market(`m${id}`)], tags: [{ slug: 'sports' }], ...over });
const reply = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });

/** The website's list of events: answers by start date, 100 at a time, like the real one. */
function website(events, { pageSize = 100, answer } = {}) {
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const params = new URL(url, 'http://localhost').searchParams;
    requests.push({ url: String(url), params });
    const special = answer?.(params, requests.length);
    if (special) return special instanceof Response ? special : Promise.reject(special);
    const from = params.has('start_date_min') ? Date.parse(params.get('start_date_min')) : -Infinity;
    const to = params.has('start_date_max') ? Date.parse(params.get('start_date_max')) : Infinity;
    const at = Number(params.get('after_cursor') ?? 0);
    const part = events.filter((e) => Date.parse(e.startDate) >= from && Date.parse(e.startDate) <= to);
    return reply({ events: part.slice(at, at + pageSize), next_cursor: at + pageSize < part.length ? String(at + pageSize) : null });
  }));
  return requests;
}
async function download(parts, signal) {
  const found = new Map();
  const pages = [];
  const end = await downloadOpenMarkets(parts, (page) => {
    pages.push(page);
    Object.assign(parts[page.part], { cursor: page.cursor, done: page.done });
    for (const m of page.markets) found.set(m.id, m);
  }, signal);
  return { end, found, pages };
}

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); for (const f of ['log', 'warn']) vi.spyOn(console, f).mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the list of all open markets', () => {
  const ages = [-5, 0, 0.5, 3, 4, 4.0001, 8, 9, 12, 20, 24, 30, 90, 200, 500, 2000, 5000, 20_000];

  it('has every open market once, however old, and whatever its volume', async () => {
    const events = ages.map((age, i) => event(i, age, i % 3 === 0 ? {} : { volume: i * 10_000 })); // every third was never traded
    const requests = website(events);
    const { end, found, pages } = await download(openMarketParts());
    expect(end).toEqual({ outcome: 'complete' });
    expect([...found.keys()].sort()).toEqual(events.map((_, i) => `m${i}`).sort());
    expect(pages.every((p) => p.done)).toBe(true);
    // An event that was never traded has no volume at all: any limit or order by volume leaves it out
    for (const { url } of requests) expect(url).not.toMatch(/volume/);
    for (const { params } of requests) { expect(params.get('closed')).toBe('false'); expect(params.get('limit')).toBe('100'); }
  });

  it('follows every page, and asks for none twice', async () => {
    const events = Array.from({ length: 950 }, (_, i) => event(i, (i * 37) % 3000));
    const requests = website(events);
    const { found } = await download(openMarketParts());
    expect(found.size).toBe(950);
    expect(new Set(requests.map((r) => r.url)).size).toBe(requests.length);
    expect(requests.length).toBeLessThanOrEqual(Math.ceil(950 / 100) + openMarketParts().length);
  });

  it('never has more than 5 requests under way: the browser allows 6, and the prices on screen need one', async () => {
    let now = 0; let most = 0;
    vi.stubGlobal('fetch', vi.fn(async () => { now++; most = Math.max(most, now); await new Promise((r) => setTimeout(r, 2)); now--; return reply({ events: [], next_cursor: null }); }));
    await download(openMarketParts());
    expect(most).toBe(5);
  });

  it('leaves out what is not open: settled, inactive and archived markets, and inactive events', async () => {
    website([event(1, 1, { markets: [market('open'), market('settled', { closed: true }), market('slot', { active: false }), market('old', { archived: true })] }), event(2, 1, { active: false })]);
    expect([...(await download(openMarketParts())).found.keys()]).toEqual(['open']);
  });

  it('gives markets like those of the table, with the event\'s title, without the long description', async () => {
    website([event(7, 1, { title: 'Browns vs. Bengals' }), event(8, 1, { markets: [market('bare', { description: undefined })] })]);
    const { found, pages } = await download(openMarketParts());
    expect(found.get('m7')).toMatchObject({ question: 'Question m7?', eventTitle: 'Browns vs. Bengals', slug: 'event-7', yesPrice: 0.4, categories: ['Sports'], clobTokenIds: ['m7y', 'm7n'] });
    expect(found.get('m7').description).toBeNull(); // not downloaded, which is not the same as having none
    const page = pages.find((p) => p.markets.length > 0);
    expect(page.texts).toEqual(page.markets.map((x) => plainText(`${x.question}\n${x.eventTitle}`)));
  });

  it('sends nothing of what was typed: the function is not even given it', () => {
    expect(downloadOpenMarkets.length).toBeLessThanOrEqual(3);
    expect(openMarketParts.length).toBe(0);
  });
});

describe('when the website says to slow down', () => {
  it.each([[429, { 'retry-after': '90' }, 90], [429, {}, 60], [429, { 'retry-after': '5' }, 60], [403, {}, 300]])('HTTP %i %o: no request follows, and it says how long to wait', async (status, headers, seconds) => {
    let refused = false; let after = 0;
    website(Array.from({ length: 3000 }, (_, i) => event(i, (i * 37) % 3000)), {
      answer: (_, n) => { if (refused) after++; if (n === 9) { refused = true; return reply({}, status, headers); } },
    });
    const { end, found } = await download(openMarketParts());
    expect(end).toEqual({ outcome: 'limited', status, seconds });
    expect(after).toBeLessThanOrEqual(4); // at most those that had already been started
    expect(found.size).toBeGreaterThan(0); // what came before counts
  });

  it('continues later where it stopped', async () => {
    const events = Array.from({ length: 1500 }, (_, i) => event(i, (i * 37) % 3000));
    const parts = openMarketParts();
    website(events, { answer: (_, n) => (n >= 9 ? reply({}, 429) : null) });
    const first = await download(parts);
    const requests = website(events);
    const second = await download(parts);
    expect(second.end.outcome).toBe('complete');
    expect(new Set([...first.found.keys(), ...second.found.keys()]).size).toBe(1500);
    expect(requests.length).toBeLessThan(15 + parts.length); // fewer than from the start
  });
});

describe('when the website fails', () => {
  it('tries a page twice, then says so, and does not go on through the whole list', async () => {
    const requests = website([event(1, 1)], { answer: () => reply({}, 500) });
    expect((await download(openMarketParts())).end).toEqual({ outcome: 'failed' });
    expect(requests.length).toBeGreaterThan(5); // 5 at once, of which one is asked for again
    expect(requests.length).toBeLessThanOrEqual(10);
  }, 10_000);

  it('one failure in between is made up for', async () => {
    const events = Array.from({ length: 300 }, (_, i) => event(i, i));
    website(events, { answer: (_, n) => (n === 3 ? new TypeError('Failed to fetch') : null) });
    const { end, found } = await download(openMarketParts());
    expect(end.outcome).toBe('complete');
    expect(found.size).toBe(300);
  }, 10_000);

  it('a page of something else, such as the app\'s own, is a failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html>')));
    expect((await download(openMarketParts())).end).toEqual({ outcome: 'failed' });
  }, 10_000);

  it('stops without a word when the search was given up', async () => {
    const controller = new AbortController();
    const requests = website(Array.from({ length: 3000 }, (_, i) => event(i, 1)), { answer: (_, n) => { if (n === 7) controller.abort(); } });
    expect((await download(openMarketParts(), controller.signal)).end).toEqual({ outcome: 'stopped' });
    expect(requests.length).toBeLessThan(13);
  });
});

describe('markets that opened after the download', () => {
  it('are one request away', async () => {
    const requests = website([event('new', -0.2), event('old', 30)]);
    const { found } = await download(newMarketParts(NOW - 10 * 60_000));
    expect([...found.keys()]).toEqual(['mnew']);
    expect(requests).toHaveLength(1);
    expect(Date.parse(requests[0].params.get('start_date_min'))).toBeLessThan(NOW - 10 * 60_000); // with some overlap
  });
});
