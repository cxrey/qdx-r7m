/**
 * Conditions that the code relies on: HTTP and input parsing. See INVARIANTS.md.
 * fetch is always a stub; nothing here reaches the network.
 */
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { proved, tested, broken } from '../helpers/invariant';
import { fetchCatalog, fetchMarketById, fetchMarketBySlug, fetchMarketByTokenId, fetchPriceHistory } from '../../api';
import { dataApiGet, resetDataApiRateLimit, isDataApiRateLimited } from '../../dataApi';
import { withTimeout } from '../../fetchUtils';
import { parseGammaMarkets } from '../../schemas';
import { detectMarketLink } from '../../utils/detectMarketLink';
import { GAMMA_API, CLOB_API, DATA_API } from '../../apiConfig';
import { fetchPositions, normalizePosition, matchPositionsToMarkets } from '../../PortfolioEngine';
import viteConfig from '../../../vite.config.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const HTML = '<!doctype html><html><body><div id="root"></div></body></html>';
const mk = (id, over = {}) => ({ id, question: `Q${id}?`, slug: `s${id}`, description: 'd', active: true, closed: false, volume: '1000', outcomePrices: '["0.5","0.5"]', clobTokenIds: '["a","b"]', ...over });
const ev = (id, volume, markets = [mk(`m${id}`)]) => ({ id, slug: `e${id}`, active: true, volume, markets });

let fetchStub;
beforeEach(() => {
  fetchStub = vi.fn();
  vi.stubGlobal('fetch', fetchStub);
  resetDataApiRateLimit();
  for (const m of ['warn', 'log', 'debug']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** A stand-in for GET /events/keyset over a live list of events. onRequest can move volumes between requests. */
function gammaServer(events, { pageSize = 100, onRequest = () => {} } = {}) {
  let n = 0;
  return async (url) => {
    const q = new URL(url, 'http://x').searchParams;
    onRequest(++n, q);
    const min = Number(q.get('volume_min'));
    const max = q.get('volume_max') ? Number(q.get('volume_max')) : Infinity;
    const from = Number(q.get('after_cursor') || 0);
    const hits = events.filter((e) => e.volume >= min && e.volume <= max).sort((a, b) => b.volume - a.volume);
    return json({ events: structuredClone(hits.slice(from, from + pageSize)), next_cursor: from + pageSize < hits.length ? String(from + pageSize) : null });
  };
}

describe('module 5: catalog crawl', () => {
  tested('API-01', 'a crawl of a catalog that does not change returns every listed market once and reports complete', async () => {
    const events = Array.from({ length: 730 }, (_, i) => ev(i, 15_000 + i * 997));
    fetchStub.mockImplementation(gammaServer(events));
    const { markets, complete } = await fetchCatalog(null);
    expect(complete).toBe(true);
    expect(new Set(markets.map((m) => m.id)).size).toBe(730);
    expect(markets.length).toBe(730);
  });

  broken('API-02', 'a crawl reported as complete contains every event, even if volumes move while it runs', async () => {
    // Trades push event "mover" from $79,900 to $80,100 after the upper band was read and before the lower one is
    const events = [ev('big', 300_000), ev('mid', 100_000), ev('mover', 79_900), ev('low', 50_000)];
    const serve = gammaServer(events);
    fetchStub.mockImplementation(async (url) => {
      const min = Number(new URL(url, 'http://x').searchParams.get('volume_min'));
      if (min === 80_000) { const res = await serve(url); events[2].volume = 80_100; return res; }
      if (min === 40_000) await new Promise((r) => setTimeout(r, 5)); // this band's reply is slower
      return serve(url);
    });
    const { markets, complete } = await fetchCatalog(null);
    expect(!complete || markets.some((m) => m.id === 'mmover')).toBe(true);
  });

  tested('API-03', 'a reply with no events list is not taken as the end of the catalog', async () => {
    fetchStub.mockImplementation(async () => json({ error: 'temporarily unavailable' })); // HTTP 200
    const { complete } = await fetchCatalog(null);
    expect(complete).toBe(false);
  });

  tested('API-04', 'a repeated cursor stops that band instead of using up the page budget all bands share', async () => {
    fetchStub.mockImplementation(async (url) => {
      const top = /volume_min=250000/.test(url);
      return json({ events: [ev(top ? 'top' : url.match(/volume_min=(\d+)/)[1], 1)], next_cursor: top ? 'same' : null });
    });
    await fetchCatalog(null);
    expect(fetchStub.mock.calls.length).toBeLessThan(20);
  });

  tested('API-05', 'one malformed market does not switch off validation for the rest', () => {
    const [good] = parseGammaMarkets([mk('1', { volume: '1500' }), mk('2', { description: null })]);
    expect(good.volume).toBe(1500); // the schema turns volume into a number
  });

  tested('API-06', 'the app\'s own index.html served in place of the API gives an incomplete, empty catalog and no exception', async () => {
    vi.useFakeTimers();
    fetchStub.mockImplementation(async () => new Response(HTML, { status: 200 }));
    const p = fetchCatalog(null);
    await vi.runAllTimersAsync();
    expect(await p).toEqual({ markets: [], complete: false });
  });
});

describe('module 5: single-market lookups', () => {
  tested('API-07', 'a pasted link shows the market it names, or nothing', async () => {
    fetchStub.mockImplementation(async (url) => json(url.includes('_q=') ? [mk('77', { slug: 'some-other-market', question: 'Something else?' })] : []));
    const res = await fetchMarketBySlug('will-the-bridge-open-by-june');
    expect((res?.markets ?? []).every((m) => m.slug === 'will-the-bridge-open-by-june')).toBe(true);
  });

  tested('API-08', 'dropping trailing numbers from a slug does not change which market is meant', async () => {
    fetchStub.mockImplementation(async (url) => json(/events\?slug=bridge-traffic-above$/.test(url) ? [ev('9', 1, [mk('9', { slug: 'bridge-traffic-above-500' })])] : []));
    const res = await fetchMarketBySlug('bridge-traffic-above-900');
    expect((res?.markets ?? []).map((m) => m.slug)).not.toContain('bridge-traffic-above-500');
  });

  tested('API-09', 'a market looked up by ID is the one asked for', async () => {
    fetchStub.mockResolvedValue(json(mk('999')));
    const res = await fetchMarketById('123');
    expect(res === null || res.markets[0].id === '123').toBe(true);
  });

  tested('API-10', 'a market ID is encoded before it goes into the URL', async () => {
    fetchStub.mockResolvedValue(json({}));
    await fetchMarketById('../events?limit=500');
    expect(fetchStub.mock.calls[0][0]).toBe(`${GAMMA_API}/markets/${encodeURIComponent('../events?limit=500')}`);
  });

  tested('API-11', '"rate limited" is told apart from "no such market"', async () => {
    fetchStub.mockResolvedValueOnce(json({}, 429)).mockResolvedValueOnce(json({}, 404));
    const outcome = async () => { try { return await fetchMarketById('1'); } catch (e) { return e.status; } };
    expect(await outcome()).not.toEqual(await outcome());
  });

  tested('API-12', 'a timed-out first lookup still tries the second ID type', async () => {
    fetchStub.mockImplementation(async (url) => {
      if (url.includes('clob_token_ids')) throw new DOMException('timed out', 'AbortError'); // withTimeout, not the user
      return json([mk('5', { positionIds: ['12345678901'] })]);
    });
    expect((await fetchMarketByTokenId('12345678901'))?.markets).toHaveLength(1);
  });
});

describe('module 5: Data API paging', () => {
  const page = (rows, cursor) => json({ data: rows, pagination: { next_cursor: cursor, has_more: Boolean(cursor) } });

  tested('API-13', 'a later page that is not JSON does not lose the pages already read', async () => {
    fetchStub.mockResolvedValueOnce(page([{ a: 1 }], 'c1')).mockResolvedValueOnce(new Response(HTML, { status: 200 }));
    const res = await dataApiGet('/v2/positions', {}, { maxPages: 5 }).catch((e) => ({ threw: e.name }));
    expect(res).toMatchObject({ ok: true, rows: [{ a: 1 }] });
  });

  tested('API-14', 'a position that appears on two pages is counted once', async () => {
    const pos = { token_id: 'y', condition_id: 'c', current_size: 100, avg_price: 0.5 };
    fetchStub.mockResolvedValueOnce(page([pos], 'c1')).mockResolvedValueOnce(page([pos], null));
    const { positions } = await fetchPositions('0x' + '1'.repeat(40));
    const matched = matchPositionsToMarkets(positions.map(normalizePosition), [{ id: 'm', conditionId: 'c', clobTokenIds: ['y', 'n'], yesPrice: 0.5, noPrice: 0.5 }]);
    expect(matched.reduce((s, p) => s + p.size, 0)).toBe(100);
  });

  tested('API-15', 'price history is in time order, so the last point is the newest', async () => {
    fetchStub.mockResolvedValue(page([{ timestamp: 300, price: 0.7 }, { timestamp: 100, price: 0.2 }], null));
    const { history } = await fetchPriceHistory('tok', '1d', 60);
    expect(history.at(-1)).toEqual({ t: 300, p: 0.7 });
  });

  tested('API-16', 'a 429 pauses background requests for 60 s and a 403 for 5 min, and the longer pause wins', async () => {
    vi.useFakeTimers({ now: 1e12 });
    for (const s of [403, 429]) { fetchStub.mockResolvedValueOnce(json({}, s)); await dataApiGet('/v2/trades').catch(() => {}); }
    vi.setSystemTime(1e12 + 299_000); expect(isDataApiRateLimited()).toBe(true);
    vi.setSystemTime(1e12 + 301_000); expect(isDataApiRateLimited()).toBe(false);
  });
});

describe('module 5: timeouts, links and the proxy', () => {
  broken('API-17', 'a request that has finished leaves no timer running', async () => {
    vi.useFakeTimers();
    fetchStub.mockImplementation(async () => json({ id: '1' }));
    for (let i = 0; i < 50; i++) await fetchMarketById('1');
    expect(vi.getTimerCount()).toBe(0);
  });

  broken('API-18', 'finished requests leave no listeners on a long-lived abort signal', () => {
    vi.useFakeTimers();
    const ctrl = new AbortController();
    const add = vi.spyOn(ctrl.signal, 'addEventListener');
    const remove = vi.spyOn(ctrl.signal, 'removeEventListener');
    for (let i = 0; i < 50; i++) withTimeout(ctrl.signal, 1000);
    vi.advanceTimersByTime(2000); // every request is long over
    expect(add.mock.calls.length - remove.mock.calls.length).toBe(0);
  });

  tested('API-19', 'typing a year searches for text, not for a market with that ID', () => {
    expect(['2024', '2025', '2026', '2028'].map((y) => detectMarketLink(y).type)).toEqual(['TEXT', 'TEXT', 'TEXT', 'TEXT']);
  });

  proved('API-20', 'a run of 1 to 80 digits is classified by length alone: ID for 4–8, token for 10 or more, text otherwise', () => {
    for (let n = 1; n <= 80; n++) for (const d of '123456789') {
      const want = n >= 10 ? 'TOKEN_ID' : n >= 4 && n <= 8 ? 'MARKET_ID' : 'TEXT';
      expect(detectMarketLink(d.repeat(n)).type).toBe(want);
    }
  });

  broken('API-21', 'market IDs never reach 9 digits', () => {
    expect(detectMarketLink('100000000').type).toBe('MARKET_ID');
  });

  tested('API-22', 'a link to one market inside an event keeps which market it was', () => {
    const url = 'https://polymarket.com/event/who-wins-the-cup/will-red-win-the-cup';
    expect(JSON.stringify(detectMarketLink(url))).toContain('will-red-win-the-cup');
  });

  tested('API-23', 'every API base path has a dev and a preview proxy to its own https host, with the prefix removed', () => {
    const hosts = { [GAMMA_API]: 'https://gamma-api.polymarket.com', [CLOB_API]: 'https://clob.polymarket.com', [DATA_API]: 'https://data-api.polymarket.com' };
    for (const [base, target] of Object.entries(hosts)) for (const cfg of [viteConfig.server.proxy, viteConfig.preview.proxy]) {
      expect(cfg[base].target).toBe(target);
      expect(cfg[base].rewrite(`${base}/a/b?c=${base}`)).toBe(`/a/b?c=${base}`);
    }
  });
});
