// @vitest-environment jsdom
/** Exporting everything the user saved, and importing it without losing or doubling anything. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { exportData, importData, exportFileName, exportReminder, markExported, hasSavedData } from '../backup';
import { rng } from './helpers/invariant';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-29T12:00:00.000Z');
const all = () => Object.fromEntries(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)]));
const load = (items) => { localStorage.clear(); for (const [k, v] of Object.entries(items)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); };
const read = (key) => JSON.parse(localStorage.getItem(key));

const version = (day, yes, over = {}) => ({ at: new Date(NOW - day * DAY).toISOString(), side: 'YES', yes, yesPrice: 0.5, noPrice: 0.5, priceStale: false, endDate: '2027-01-01T00:00:00.000Z', closed: false, ...over });
const market = (id, versions, outcome = null, over = {}) => ({ outcome, marketId: id, question: `Will ${id}?`, slug: `ev-${id}`, conditionId: `0x${id}`, outcomes: ['Yes', 'No'], versions, ...over });
const outcome = (result = 'YES') => ({ result, closedAt: '2026-12-20T00:00:00.000Z', endDate: null, recordedAt: '2026-12-20T01:00:00.000Z', eventId: '1', eventSlug: 'e', gameId: null, tags: [] });
const bet = (id, day, over = {}) => ({ id, createdAt: new Date(NOW - day * DAY).toISOString(), marketId: 'm', marketQuestion: 'Q?', side: 'YES', estProb: 0.6, marketPrice: 0.5, betSize: 10, robustness: 'SOLID', reEvaluations: [], resolved: false, outcome: null, ...over });
const position = (id, size, addedAt, over = {}) => ({ marketId: id, marketQuestion: `Will ${id}?`, side: 'YES', size, entryPrice: 0.4, market: { id, yesPrice: 0.4 }, source: 'manual', addedAt, ...over });

/** A long-time user's browser, with everything older versions left behind. */
const FULL = {
  'pm_estimates:1': market('1', [version(5, 0.6), version(3, 0.7)]), 'pm_estimates:2': market('2', [version(9, 0.2, { side: 'NO' })], outcome('NO')),
  'pm_estimates:3': 'broken text', 'pm_estimates_unreadable:4:1700000000000': 'older broken text',
  pm_kelly_journal: [bet('b', 1), bet('a', 2, { resolved: true, outcome: 'WIN', resolvedAt: '2026-12-28T00:00:00.000Z', note: 'old field' })],
  'polymarket-portfolio-manual': [position('1', 10, 1), position('2', 20, 2)],
  pm_kelly_settings: { bankroll: 2500, defaultFraction: 0.25, maxPositionPct: 10, correlationPenalty: true }, 'polymarket-portfolio-wallet': `0x${'a'.repeat(40)}`, 'polymarket-scanner-auto-refresh': 'false',
  pm_kelly_calibration: { skill: 1 }, pm_execution_style: 'maker', 'polymarket-portfolio-dismissed-alerts': ['x'],
};
const CACHES = { pm_history: '[]', pm_watched_results: '{}', pm_market_facts: '{}', pm_leaderboard_cache: '{"data":[]}', 'pm_wallet_hist_0x1': '{}', pm_tradeflow_1: '{}', polymarket_base_rates_v2: '{}', 'polymarket-portfolio-cache': '{}' };

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('export', () => {
  it('holds all estimates with their history, the journal, positions and settings, and changes nothing', () => {
    load({ ...FULL, ...CACHES, somebody_else: 'x' }); const before = all();
    const file = JSON.parse(exportData());
    expect(all()).toEqual(before);
    expect(file).toMatchObject({ app: 'polymarket-scanner', format: 1, exportedAt: new Date(NOW).toISOString() });
    expect(file.estimates).toEqual([FULL['pm_estimates:1'], FULL['pm_estimates:2']]);
    expect(file.journal).toEqual(FULL.pm_kelly_journal); expect(file.positions).toEqual(FULL['polymarket-portfolio-manual']);
    expect(file.settings).toEqual({ sizer: FULL.pm_kelly_settings, wallet: FULL['polymarket-portfolio-wallet'], autoRefresh: 'false' });
    expect(JSON.stringify(file)).toContain('broken text'); expect(JSON.stringify(file)).toContain('older broken text');
    expect(JSON.stringify(file)).not.toMatch(/somebody_else|pm_history|watched_results|market_facts|leaderboard_cache|wallet_hist|base_rates/);
  });
  it('is named after the day', () => expect(exportFileName(NOW)).toMatch(/^polymarket-scanner-2026-12-\d\d\.json$/));
});

describe('import', () => {
  it('into an empty browser gives back everything', () => {
    load(FULL); const file = exportData(); localStorage.clear();
    const result = importData(file);
    expect(result).toMatchObject({ ok: true, markets: 2, versions: 3, journal: 2, positions: 2, settings: 'added', skipped: 0, wallet: FULL['polymarket-portfolio-wallet'] });
    const { 'pm_estimates:3': broken, ...rest } = FULL;
    const now = all();
    for (const [key, value] of Object.entries(rest)) expect(typeof value === 'string' ? now[key] : JSON.parse(now[key])).toEqual(value);
    expect(Object.entries(now).filter(([k, v]) => k.startsWith('pm_estimates_unreadable:3:') && v === broken)).toHaveLength(1);
  });

  it('of the same file again, or into the browser it came from, changes nothing', () => {
    load(FULL); const before = all(); const file = exportData();
    for (let i = 0; i < 2; i++) {
      expect(importData(file)).toMatchObject({ ok: true, markets: 0, versions: 0, outcomes: 0, journal: 0, positions: 0, settings: 'same', skipped: 0 });
      expect(all()).toEqual(before);
    }
  });

  it('joins the histories of one market in order of time, and takes over an outcome that is missing here', () => {
    load({ 'pm_estimates:1': market('1', [version(5, 0.6), version(3, 0.7), version(1, 0.8)], outcome()) }); const file = exportData();
    load({ 'pm_estimates:1': market('1', [version(4, 0.1), version(3, 0.7), version(2, 0.3)]) });
    expect(importData(file)).toMatchObject({ markets: 0, versions: 2, outcomes: 1 });
    expect(read('pm_estimates:1').versions.map((v) => v.yes)).toEqual([0.6, 0.1, 0.7, 0.3, 0.8]);
    expect(read('pm_estimates:1').outcome).toEqual(outcome());
  });

  it('never replaces an outcome, a journal result or a setting that is here', () => {
    load({ 'pm_estimates:1': market('1', [version(5, 0.6)], { ...outcome('NO'), recordedAt: 'later' }), pm_kelly_journal: [bet('a', 1, { resolved: true, outcome: 'LOSS' })], pm_kelly_settings: { bankroll: 9, extra: 1 }, 'polymarket-portfolio-wallet': 'other', pm_execution_style: 'maker' });
    const file = exportData();
    const here = { 'pm_estimates:1': market('1', [version(5, 0.6)], outcome('NO')), pm_kelly_journal: [bet('a', 1, { resolved: true, outcome: 'WIN' })], pm_kelly_settings: { bankroll: 500 }, 'polymarket-portfolio-wallet': 'mine', pm_execution_style: 'taker' };
    load(here);
    expect(importData(file)).toMatchObject({ ok: true, settings: 'kept', wallet: null, differing: 1 });
    expect(read('pm_estimates:1')).toEqual(here['pm_estimates:1']); expect(read('pm_kelly_journal')).toEqual(here.pm_kelly_journal);
    expect(read('pm_kelly_settings')).toEqual({ bankroll: 500, extra: 1 });
    expect(localStorage.getItem('polymarket-portfolio-wallet')).toBe('mine'); expect(localStorage.getItem('pm_execution_style')).toBe('taker');
  });

  it('completes a journal entry that is open here and resolved in the file, and keeps the order', () => {
    load({ pm_kelly_journal: [bet('c', 1), bet('a', 3, { resolved: true, outcome: 'WIN', resolvedAt: 'then', markout1d: 2 })] }); const file = exportData();
    load({ pm_kelly_journal: [bet('b', 2), bet('a', 3, { markout7d: 4 })] });
    expect(importData(file)).toMatchObject({ journal: 1, journalCompleted: 1 });
    expect(read('pm_kelly_journal').map((e) => e.id)).toEqual(['c', 'b', 'a']);
    expect(read('pm_kelly_journal')[2]).toMatchObject({ resolved: true, outcome: 'WIN', resolvedAt: 'then', markout1d: 2, markout7d: 4 });
  });

  it('leaves a result entered by hand here exactly as it is, and keeps an entry that lacks its market', () => {
    const byHand = bet('a', 3, { resolved: true, outcome: 'SCRATCH' });
    load({ pm_kelly_journal: [bet('a', 3, { resolved: true, outcome: 'WIN', resolvedAt: 'then', autoResolved: true }), { id: 'old', createdAt: '2026-01-01T00:00:00.000Z', note: 'x' }] }); const file = exportData();
    load({ pm_kelly_journal: [byHand] });
    expect(importData(file)).toMatchObject({ journal: 1, journalCompleted: 0, skipped: 0 });
    expect(read('pm_kelly_journal')).toEqual([byHand, { id: 'old', createdAt: '2026-01-01T00:00:00.000Z', note: 'x' }]);
  });

  it('takes the result of the website along with the entry that the app resolved by it, and only with it', () => {
    const resolved = bet('a', 3, { resolved: true, outcome: 'WIN', resolvedAt: 'then', autoResolved: true, result: 'YES' });
    load({ pm_kelly_journal: [resolved] }); const file = exportData();
    load({ pm_kelly_journal: [bet('a', 3)] });
    importData(file);
    expect(read('pm_kelly_journal')).toEqual([resolved]);
    const byHand = bet('a', 3, { resolved: true, outcome: 'LOSS' });
    load({ pm_kelly_journal: [byHand] });
    importData(file);
    expect(read('pm_kelly_journal')).toEqual([byHand]);
  });

  it('does not bring back a result that was taken back here, nor the history of another result', () => {
    const guessed = bet('a', 3, { resolved: true, outcome: 'WIN', resolvedAt: 'then', autoResolved: true });
    const takenBack = bet('a', 3, { resolved: false, outcome: null, resolvedAt: null, autoResolved: false, resolutionCheckedAt: 5, earlier: [{ outcome: 'WIN', resolvedAt: 'then' }] });
    load({ pm_kelly_journal: [guessed] }); const old = exportData();
    load({ pm_kelly_journal: [takenBack] }); const corrected = exportData();
    importData(old);
    expect(read('pm_kelly_journal')).toEqual([takenBack]);
    load({ pm_kelly_journal: [guessed] });
    importData(corrected);
    expect(read('pm_kelly_journal')).toEqual([guessed]);
    load({ pm_kelly_journal: [bet('a', 3)] });
    importData(corrected);
    expect(read('pm_kelly_journal')[0].earlier).toEqual(takenBack.earlier);
  });

  it('takes a result that the website gave, also when the same one was taken back here before', () => {
    const confirmed = bet('a', 3, { resolved: true, outcome: 'WIN', resolvedAt: 'then', autoResolved: true, result: 'YES' });
    load({ pm_kelly_journal: [confirmed] }); const file = exportData();
    load({ pm_kelly_journal: [bet('a', 3, { resolved: false, outcome: null, resolvedAt: null, autoResolved: false, earlier: [{ outcome: 'WIN', resolvedAt: 'then' }] })] });
    importData(file);
    expect(read('pm_kelly_journal')).toEqual([{ ...confirmed, earlier: [{ outcome: 'WIN', resolvedAt: 'then' }] }]);
  });

  it('adds what the result was before to a bet with the same result', () => {
    const here = bet('a', 3, { resolved: true, outcome: 'LOSS', resolvedAt: 'then', autoResolved: true, result: 'NO' });
    const there = { ...here, earlier: [{ outcome: 'WIN', resolvedAt: 'before' }] };
    load({ pm_kelly_journal: [there] }); const file = exportData();
    load({ pm_kelly_journal: [here] });
    importData(file);
    expect(read('pm_kelly_journal')).toEqual([there]);
  });

  it('counts results that differ from the file, for bets and for markets', () => {
    load({ 'pm_estimates:1': market('1', [version(5, 0.6)], outcome('NO')), pm_kelly_journal: [bet('a', 1, { resolved: true, outcome: 'LOSS' }), bet('b', 1, { resolved: true, outcome: 'WIN' })] }); const file = exportData();
    load({ 'pm_estimates:1': market('1', [version(5, 0.6)], outcome('YES')), pm_kelly_journal: [bet('a', 1, { resolved: true, outcome: 'WIN' }), bet('b', 1, { resolved: true, outcome: 'WIN' })] }); const before = all();
    expect(importData(file)).toMatchObject({ ok: true, differing: 2 }); expect(all()).toEqual(before);
  });

  it('does not connect a wallet that is not an address', () => {
    expect(importData(JSON.stringify({ app: 'polymarket-scanner', format: 1, settings: { wallet: 'https://x' } }))).toMatchObject({ ok: true, wallet: null, skipped: 1 });
    expect(all()).toEqual({});
  });

  it('adds a position only as often as the file has it more often, whatever price it was saved with', () => {
    load({ 'polymarket-portfolio-manual': [position('1', 10, 1), position('1', 10, undefined), position('1', 10, undefined), position('2', 5, 7)] }); const file = exportData();
    load({ 'polymarket-portfolio-manual': [position('1', 10, undefined), position('1', 10, 1, { market: { id: '1', yesPrice: 0.9 } }), position('3', 1, 1)] });
    expect(importData(file).positions).toBe(2);
    expect(read('polymarket-portfolio-manual').map((p) => [p.marketId, p.addedAt])).toEqual([['1', undefined], ['1', 1], ['3', 1], ['1', undefined], ['2', 7]]);
    expect(importData(file).positions).toBe(0);
  });

  it('copies text here that cannot be read before it saves over it', () => {
    load({ 'pm_estimates:1': market('1', [version(5, 0.6)]), pm_kelly_journal: [bet('a', 1)], 'polymarket-portfolio-manual': [position('1', 1, 1)], pm_kelly_settings: { bankroll: 7 } }); const file = exportData();
    load({ 'pm_estimates:1': 'bad e', pm_kelly_journal: 'bad j', 'polymarket-portfolio-manual': '[null]', pm_kelly_settings: 'bad s' });
    expect(importData(file)).toMatchObject({ ok: true, markets: 1, journal: 1, positions: 1, settings: 'added' });
    const texts = Object.values(all()); for (const t of ['bad e', 'bad j', '[null]', 'bad s']) expect(texts).toContain(t);
    expect(read('pm_estimates:1').versions).toHaveLength(1); expect(read('pm_kelly_journal')).toHaveLength(1); expect(read('pm_kelly_settings').bankroll).toBe(7);
  });

  it('refuses what is not an export, and changes nothing', () => {
    load(FULL); const before = all();
    for (const text of ['', 'not json', '[]', 'null', '{}', '{"app":"other","format":1}', JSON.stringify({ app: 'polymarket-scanner', format: 2 })]) {
      const result = importData(text); expect(result.ok).toBe(false); expect(result.error).toMatch(/\w/);
    }
    expect(importData(JSON.stringify({ app: 'polymarket-scanner', format: 2 })).error).toMatch(/newer/);
    expect(all()).toEqual(before);
  });

  it('skips damaged items, says how many, and imports the rest', () => {
    const file = JSON.stringify({
      app: 'polymarket-scanner', format: 1,
      estimates: [market('1', [version(1, 0.5)]), null, { marketId: '2' }, market('3', [version(1, 7)]), market('4', [{ ...version(1, 0.5), at: 'yesterday' }]), market('5', [version(1, 0.5)], { result: 'MAYBE' }), market(undefined, [version(1, 0.5)]), market('6', [version(1, 0.5, { yesPrice: 'x' })])],
      journal: [bet('a', 1), 5, {}], positions: [position('1', 1, 1), 'x', {}], settings: { sizer: [], wallet: 5 }, other: { evil: 'x', pm_leaderboard_cache: 'x', pm_kelly_journal: '[]', pm_execution_style: 7 },
    });
    expect(importData(file)).toMatchObject({ ok: true, markets: 1, journal: 1, positions: 1 });
    expect(importData(file).skipped).toBeGreaterThanOrEqual(11);
    expect(Object.keys(all())).toEqual(['pm_estimates:1', 'pm_kelly_journal', 'polymarket-portfolio-manual']);
  });

  it('is all or nothing when the browser runs out of space', () => {
    load(FULL); const file = exportData(); const here = { 'pm_estimates:1': market('1', [version(8, 0.1)]), pm_kelly_journal: 'bad' }; 
    for (let room = 0; room < 9; room++) {
      load(here); const before = all(); const real = Storage.prototype.setItem; let left = room;
      const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, v) { if (left-- <= 0 && left > -2) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); });
      const result = importData(file); spy.mockRestore();
      expect(result.ok).toBe(false); expect(result.error).toMatch(/Nothing was imported/); expect(all()).toEqual(before);
    }
  });

  it('tells the screens', () => {
    load(FULL); const file = exportData(); localStorage.clear(); const heard = vi.fn(); window.addEventListener('storage', heard);
    importData(file); window.removeEventListener('storage', heard);
    expect(heard).toHaveBeenCalledTimes(1); expect(heard.mock.calls[0][0].key).toBeNull();
  });

  it('of random data into random data keeps everything of both, once (300 pairs)', () => {
    const r = rng(1); const pick = (n) => Math.floor(r() * n);
    const V = Array.from({ length: 12 }, (_, i) => version(i + 1, (i + 1) / 20)); const B = Array.from({ length: 12 }, (_, i) => bet(`b${i}`, i + 1)); const P = Array.from({ length: 8 }, (_, i) => position(String(i % 3), i, i % 2 ? undefined : i));
    const some = (list) => list.filter(() => r() < 0.5);
    const browser = () => {
      const items = {};
      for (let i = 0; i < 4; i++) { const vs = some(V); if (vs.length) items[`pm_estimates:${i}`] = market(String(i), vs.reverse(), r() < 0.3 ? outcome() : null); }
      items.pm_kelly_journal = some(B).map((b) => (r() < 0.3 ? { ...b, resolved: true, outcome: 'WIN' } : b)); items['polymarket-portfolio-manual'] = some(P);
      if (r() < 0.5) items.pm_kelly_settings = { bankroll: pick(5) };
      return items;
    };
    const facts = () => Object.entries(all()).flatMap(([k, t]) => {
      const v = JSON.parse(t);
      if (k.startsWith('pm_estimates:')) return [...v.versions.map((x) => `${k} ${JSON.stringify(x)}`), ...(v.outcome ? [`${k} settled`] : [])];
      if (k === 'pm_kelly_journal') return v.flatMap((e) => [`bet ${e.id}`, ...(e.resolved ? [`won ${e.id}`] : [])]);
      return k === 'polymarket-portfolio-manual' ? v.map((p) => `position ${JSON.stringify(p)}`) : [];
    }).sort();
    for (let i = 0; i < 300; i++) {
      const [a, b] = [browser(), browser()];
      load(a); const fromA = facts(); const file = exportData();
      load(b); const fromB = facts(); importData(file);
      const both = facts();
      expect(both).toEqual([...new Set([...fromA, ...fromB])].sort());
      for (let m = 0; m < 4; m++) { const e = read(`pm_estimates:${m}`); if (e) expect(e.versions.map((v) => v.at)).toEqual(e.versions.map((v) => v.at).sort()); }
      if (b.pm_kelly_settings) expect(read('pm_kelly_settings')).toEqual(b.pm_kelly_settings);
      const after = all(); importData(file); expect(all()).toEqual(after);
    }
  });
});

describe('the reminder', () => {
  it('appears 7 days after the first thing that is in no export was entered', () => {
    expect(hasSavedData()).toBe(false); expect(exportReminder(NOW)).toBeNull(); // nothing to protect
    for (const [item, day] of [['pm_estimates:1', 5], ['pm_kelly_journal', 2], ['polymarket-portfolio-manual', null]]) {
      localStorage.clear(); load({ [item]: FULL[item] });
      const first = day == null ? Math.min(...FULL[item].map((p) => p.addedAt)) : NOW - day * DAY;
      expect(exportReminder(first + 7 * DAY - 1)).toBeNull(); expect(exportReminder(first + 7 * DAY)).toEqual({ last: null });
    }
    localStorage.clear(); load(FULL); markExported(NOW);
    expect(exportReminder(NOW + 300 * DAY)).toBeNull(); // everything is in that export
    load({ pm_kelly_journal: [bet('c', -1), ...FULL.pm_kelly_journal] }); markExported(NOW); // c was entered a day later
    expect(exportReminder(NOW + 8 * DAY - 1)).toBeNull(); expect(exportReminder(NOW + 8 * DAY)).toEqual({ last: NOW });
    localStorage.setItem('polymarket-scanner-last-export', 'nonsense'); expect(exportReminder(NOW + 8 * DAY)).toEqual({ last: null });
  });
  it('is not part of the export', () => { load(FULL); markExported(NOW); expect(exportData()).not.toContain('last-export'); });
});
