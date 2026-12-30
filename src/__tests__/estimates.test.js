// @vitest-environment jsdom
/** Saving the user's estimates, which version counts, and recording outcomes. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  saveEstimate, getEstimates, listEstimates, recordOutcome, outcomeOf, scoredVersion, sideLabel, onEstimatesChange, updateOutcomes,
} from '../estimates';
import { fetchClosedMarkets } from '../api';

const END = '2026-06-10T00:00:00.000Z';
const market = (over = {}) => ({
  id: '101', question: 'Will A win?', slug: 'a-vs-b', conditionId: '0xc', outcomes: ['Yes', 'No'],
  yesPrice: 0.4, noPrice: 0.6, priceStale: false, endDateIso: END, closed: false, ...over,
});
const enter = (yes, at, over = {}, side = 'YES') => saveEstimate(market(over), { yes, side, at: Date.parse(at) });
/** A settled market as Gamma sends it. */
const settled = (over = {}) => ({
  id: '101', question: 'Will A win?', closed: true, outcomePrices: '["1", "0"]', umaResolutionStatus: null,
  closedTime: '2026-06-10 02:03:04.56789+00', endDate: '2026-06-10T00:00:00Z', gameId: null,
  events: [{ id: '77', slug: 'a-vs-b', gameId: 9 }], tags: [{ slug: 'sports' }, { slug: 'games' }], ...over,
});

beforeEach(() => { localStorage.clear(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('saving an estimate', () => {
  it('keeps the market, side, time, market price and estimate', () => {
    expect(enter(0.55, '2026-06-01T10:00:00Z')).toBeTruthy();
    const record = getEstimates('101');
    expect(record).toMatchObject({ marketId: '101', question: 'Will A win?', slug: 'a-vs-b', conditionId: '0xc', outcomes: ['Yes', 'No'], outcome: null });
    expect(record.versions).toEqual([{
      at: '2026-06-01T10:00:00.000Z', side: 'YES', yes: 0.55, yesPrice: 0.4, noPrice: 0.6, reliablePrice: true, endDate: END, closed: false,
    }]);
  });

  it('keeps every version when the estimate changes', () => {
    for (let i = 0; i < 250; i++) enter((i % 99 + 1) / 100, '2026-06-01T10:00:00Z', { yesPrice: i / 250 });
    const { versions } = getEstimates('101');
    expect(versions).toHaveLength(250);
    expect(versions.map((v) => v.yes)).toEqual(Array.from({ length: 250 }, (_, i) => (i % 99 + 1) / 100));
    expect(versions[100].yesPrice).toBe(0.4);
  });

  it('keeps markets apart, and leaves every other saved item alone', () => {
    const others = {
      pm_kelly_settings: '{"bankroll":123}', pm_kelly_journal: '[{"id":"x","estProb":0.7}]', pm_kelly_calibration: '{}',
      'polymarket-portfolio-manual': '[1]', 'polymarket-portfolio-wallet': '0xabc', polymarket_base_rates_v2: '{"a":1}', pm_wallet_hist_0x1: '{}', other: 'text',
    };
    for (const [k, v] of Object.entries(others)) localStorage.setItem(k, v);
    enter(0.55, '2026-06-01T10:00:00Z');
    enter(0.2, '2026-06-01T10:01:00Z', { id: '102', question: 'Will C win?' });
    recordOutcome('101', settled());
    for (const [k, v] of Object.entries(others)) expect(localStorage.getItem(k)).toBe(v);
    expect(listEstimates().records.map((r) => [r.marketId, r.versions.length]).sort()).toEqual([['101', 1], ['102', 1]]);
  });

  it('adds to what is stored now, so two open tabs do not overwrite each other', () => {
    enter(0.55, '2026-06-01T10:00:00Z');
    const key = Object.keys(localStorage).find((k) => k.startsWith('pm_estimates:'));
    const other = JSON.parse(localStorage.getItem(key)); // another tab adds a version
    other.versions.push({ ...other.versions[0], yes: 0.6 });
    localStorage.setItem(key, JSON.stringify(other));
    enter(0.7, '2026-06-01T10:05:00Z');
    expect(getEstimates('101').versions.map((v) => v.yes)).toEqual([0.55, 0.6, 0.7]);
  });

  it('reports a failure when the browser refuses to store it, and keeps what was there', () => {
    enter(0.55, '2026-06-01T10:00:00Z');
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    expect(enter(0.7, '2026-06-01T10:05:00Z')).toBeNull();
    set.mockRestore();
    expect(getEstimates('101').versions.map((v) => v.yes)).toEqual([0.55]);
  });

  it('never overwrites stored text it cannot read: it is copied first, or nothing is saved', () => {
    for (const text of ['{"versions":[{"yes":0.3}', '{"versions":"x"}', 'null', '[]']) {
      localStorage.clear();
      localStorage.setItem('pm_estimates:101', text);
      expect(listEstimates()).toMatchObject({ records: [], unreadable: 1 });
      expect(enter(0.55, '2026-06-01T10:00:00Z')).toBeTruthy();
      expect(Object.keys(localStorage).filter((k) => localStorage.getItem(k) === text)).toHaveLength(1);
      expect(getEstimates('101').versions.map((v) => v.yes)).toEqual([0.55]);
      expect(listEstimates()).toMatchObject({ unreadable: 1 }); // still reported
    }
    localStorage.clear();
    localStorage.setItem('pm_estimates:101', 'broken');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    expect(enter(0.55, '2026-06-01T10:00:00Z')).toBeNull();
    expect(localStorage.getItem('pm_estimates:101')).toBe('broken');
  });

  it('works without any storage at all', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, key() { throw new Error('denied'); }, get length() { throw new Error('denied'); } });
    expect(enter(0.55, '2026-06-01T10:00:00Z')).toBeNull();
    expect(getEstimates('101')).toBeNull();
    expect(listEstimates()).toEqual({ records: [], unreadable: 0 });
  });

  it('tells the page when something is saved, here or in another tab', () => {
    const seen = vi.fn();
    const stop = onEstimatesChange(seen);
    enter(0.55, '2026-06-01T10:00:00Z');
    expect(seen).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new StorageEvent('storage', { key: 'pm_estimates:5' }));
    expect(seen).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new StorageEvent('storage', { key: 'pm_kelly_journal' }));
    stop();
    enter(0.6, '2026-06-01T10:00:00Z');
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it('names the outcome a side stands for, unless it is just Yes or No', () => {
    expect(sideLabel({ outcomes: ['Yes', 'No'] }, 'YES')).toBe('Yes');
    expect(sideLabel({ outcomes: ['Over', 'Under'] }, 'YES')).toBe('Yes (Over)');
    expect(sideLabel({ outcomes: ['76ers', 'Kings'] }, 'NO')).toBe('No (Kings)');
    for (const outcomes of [undefined, null, [], ['', '']]) expect(sideLabel({ outcomes }, 'NO')).toBe('No');
  });
});

describe('the version that is scored', () => {
  const status = () => { const { status: s, version, reason } = scoredVersion(getEstimates('101')); return { s, yes: version?.yes, reason }; };

  it('is the last one before the scheduled end', () => {
    enter(0.3, '2026-06-01T10:00:00Z');
    enter(0.5, '2026-06-09T23:59:59Z', { yesPrice: 0.45 });
    enter(0.99, '2026-06-10T00:00:00Z', { yesPrice: 0.99 }); // at the end itself: too late
    enter(0.99, '2026-06-10T01:00:00Z', { yesPrice: 0.99 });
    expect(status().s).toBe('waiting');
    recordOutcome('101', settled());
    expect(status()).toMatchObject({ s: 'scored', yes: 0.5 });
    expect(getEstimates('101').versions).toHaveLength(4);
  });

  it('is never one entered after the market closed, even before the scheduled end', () => {
    enter(0.3, '2026-06-01T10:00:00Z');
    enter(0.99, '2026-06-05T10:00:00Z', { yesPrice: 1, noPrice: 0 }); // it closed on 4 June; this tab did not know
    enter(0.99, '2026-06-03T10:00:00Z', { closed: true });
    recordOutcome('101', settled({ closedTime: '2026-06-04 00:00:00+00' }));
    expect(status()).toMatchObject({ s: 'scored', yes: 0.3 });
  });

  it('follows the end that was scheduled when it was entered, and the final one if none was known', () => {
    enter(0.3, '2026-06-12T10:00:00Z', { endDateIso: '2026-06-20T00:00:00.000Z' }); // postponed to the 20th
    recordOutcome('101', settled({ closedTime: '2026-06-19 00:00:00+00' }));
    expect(status()).toMatchObject({ s: 'scored', yes: 0.3 });
    localStorage.clear();
    enter(0.3, '2026-06-01T10:00:00Z', { endDateIso: null });
    enter(0.4, '2026-06-10T01:00:00Z', { endDateIso: null });
    recordOutcome('101', settled());
    expect(status()).toMatchObject({ s: 'scored', yes: 0.3 });
  });

  it('is left out, with the reason, when it cannot be compared', () => {
    const cases = [
      [() => enter(0.3, '2026-06-01T10:00:00Z'), settled({ outcomePrices: '["0.5", "0.5"]', umaResolutionStatus: 'resolved' }), /50\/50/],
      [() => enter(0.3, '2026-06-11T10:00:00Z'), settled(), /after/],
      [() => enter(0.3, '2026-06-01T10:00:00Z', { yesPrice: null, noPrice: null }), settled(), /price/],
      // Only the last one counts, so an earlier one with a price does not replace it
      [() => { enter(0.3, '2026-06-01T10:00:00Z'); enter(0.4, '2026-06-02T10:00:00Z', { yesPrice: null, noPrice: null, bestBid: 0.02, bestAsk: 0.95 }); }, settled(), /reliable market price/],
    ];
    for (const [enterThem, raw, reason] of cases) {
      localStorage.clear();
      enterThem();
      recordOutcome('101', raw);
      expect(status()).toEqual({ s: 'left out', yes: undefined, reason: expect.stringMatching(reason) });
    }
  });
});

describe('the outcome', () => {
  it('is read from a settled market only', () => {
    const at = (prices, over) => outcomeOf(settled({ outcomePrices: JSON.stringify(prices), ...over }));
    expect(at(['1', '0'])).toBe('YES');
    expect(at(['0', '1'])).toBe('NO');
    expect(at(['0.5', '0.5'], { umaResolutionStatus: 'resolved' })).toBe('VOID');
    expect(at(['0.995', '0.005'], { umaResolutionStatus: 'resolved' })).toBe('YES');
    // Closed but not settled yet: these are only the last prices
    for (const prices of [['0.995', '0.005'], ['0.5', '0.5'], ['0.3', '0.7']]) expect(at(prices)).toBeNull();
    expect(at(['1', '0'], { closed: false })).toBeNull();
    for (const outcomePrices of [undefined, null, '', 'x', '[]', '["1"]', '["a","b"]']) expect(outcomeOf(settled({ outcomePrices }))).toBeNull();
    expect(outcomeOf(null)).toBeNull();
  });

  it('is stored once, with the facts used to group related markets, and never replaced', () => {
    enter(0.55, '2026-06-01T10:00:00Z');
    expect(recordOutcome('101', settled(), Date.parse('2026-06-10T03:00:00Z'))).toBe(true);
    const { outcome } = getEstimates('101');
    expect(outcome).toEqual({
      result: 'YES', closedAt: '2026-06-10T02:03:04.000Z', endDate: END, recordedAt: '2026-06-10T03:00:00.000Z',
      eventId: '77', eventSlug: 'a-vs-b', gameId: 9, tags: ['sports', 'games'],
    });
    expect(recordOutcome('101', settled({ outcomePrices: '["0", "1"]' }))).toBe(false);
    enter(0.6, '2026-06-11T10:00:00Z');
    expect(getEstimates('101').outcome).toEqual(outcome);
    expect(recordOutcome('999', settled())).toBe(false); // nothing was estimated there
    expect(getEstimates('999')).toBeNull();
  });
});

describe('looking up outcomes', () => {
  it('asks only about markets without an outcome, at most 100 at a time, and records what has settled', async () => {
    for (let i = 1; i <= 150; i++) enter(0.5, '2026-06-01T10:00:00Z', { id: String(i) });
    recordOutcome('7', settled());
    const asked = [];
    const lookup = vi.fn(async (ids) => { asked.push(...ids); return ids.filter((id) => id === '3' || id === '140').map((id) => settled({ id, outcomePrices: '["0", "1"]' })); });
    expect(await updateOutcomes(lookup)).toEqual({ recorded: 2, waiting: 147, failed: false });
    expect(lookup.mock.calls.map(([ids]) => ids.length)).toEqual([100, 49]);
    expect(asked).not.toContain('7');
    expect(getEstimates('140').outcome.result).toBe('NO');
  });

  it('makes no request when nothing is waiting', async () => {
    const lookup = vi.fn();
    enter(0.5, '2026-06-01T10:00:00Z');
    recordOutcome('101', settled());
    expect(await updateOutcomes(lookup)).toEqual({ recorded: 0, waiting: 0, failed: false });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('keeps what it found when a request fails, and ignores markets it did not ask about', async () => {
    for (let i = 1; i <= 120; i++) enter(0.5, '2026-06-01T10:00:00Z', { id: String(i) });
    const lookup = vi.fn().mockResolvedValueOnce([settled({ id: '1' }), settled({ id: '5000' }), null]).mockRejectedValueOnce(new Error('HTTP 503'));
    expect(await updateOutcomes(lookup)).toEqual({ recorded: 1, waiting: 119, failed: true });
    expect(getEstimates('5000')).toBeNull();
  });

  it('asks Polymarket for closed markets with their tags, and fails loudly on an error', async () => {
    const reply = (body, ok = true, status = 200) => ({ ok, status, json: async () => body });
    const fetch = vi.fn(async () => reply([settled()]));
    vi.stubGlobal('fetch', fetch);
    expect(await fetchClosedMarkets(['101', '102', 'x&closed=false'])).toHaveLength(1);
    const url = new URL(fetch.mock.calls[0][0], 'http://localhost');
    expect(url.pathname).toMatch(/\/markets$/);
    // Without a limit Polymarket returns 20 at most; one ID that is not a number fails the whole request
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ closed: 'true', include_tag: 'true', limit: '100' });
    expect(url.searchParams.getAll('id')).toEqual(['101', '102']);
    fetch.mockResolvedValueOnce(reply(null, false, 429));
    await expect(fetchClosedMarkets(['101'])).rejects.toThrow('429');
    fetch.mockResolvedValueOnce(reply({ error: 'x' }));
    await expect(fetchClosedMarkets(['101'])).rejects.toThrow();
    fetch.mockClear();
    expect(await fetchClosedMarkets(['x'])).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
