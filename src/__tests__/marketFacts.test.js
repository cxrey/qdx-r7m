// @vitest-environment jsdom
/** Rows 4, 5, 6, 15, 16 and 17: what the website changes about the user's markets, and what the app says of it. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createMessages } from '../messages';
import { createMarketFacts, factOf, FACTS_KEY } from '../marketFacts';
import { correctOutcome, getEstimates, recordOutcome, saveEstimate } from '../estimates';
import { getAllJournalEntries, saveJournalEntry } from '../KellyEngine';
import { exportData, importData } from '../backup';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse('2026-12-12T14:00:00Z');

let site;      // id → the raw market, as the website has it; a missing one is not there
let asked;     // what the app asked for
let messages;
let facts;
const raw = (id, over = {}) => ({
  id: String(id), conditionId: `0xc${id}`, question: `Will ${id} win?`, outcomes: '["Yes","No"]', outcomePrices: '["0.4","0.6"]', closed: false,
  endDate: '2027-01-05T18:00:00Z', description: 'The rules.', umaResolutionStatuses: '[]', ...over,
});
const change = (id, over) => site.set(String(id), { ...site.get(String(id)), ...over });
const settle = (id, prices, over) => change(id, { closed: true, umaResolutionStatus: 'resolved', outcomePrices: JSON.stringify(prices), closedTime: new Date().toISOString(), ...over });

const ask = vi.fn(async ({ ids, conditionIds, closed }) => {
  asked.push({ ids, conditionIds, closed });
  return [...site.values()].filter((m) => m.closed === closed && (ids?.includes(m.id) || conditionIds?.includes(m.conditionId)));
});
const make = () => createMarketFacts({ messages, ask });
const market = (id) => ({ id: String(id), conditionId: `0xc${id}`, question: `Will ${id} win?`, outcomes: ['Yes', 'No'] });
const held = (id, over = {}) => ({ source: 'manual', marketId: String(id), conditionId: `0xc${id}`, side: 'YES', size: 120, market: market(id), ...over });
const estimate = (id, yes = 0.62) => saveEstimate({ ...market(id), yesPrice: 0.5, noPrice: 0.5, endDateIso: '2027-01-05T18:00:00Z' }, { yes, side: 'YES', at: Date.now() });
const journal = (id) => saveJournalEntry({ marketId: String(id), conditionId: `0xc${id}`, marketQuestion: `Will ${id} win?`, side: 'YES', estProb: 0.62, marketPrice: 0.5, betSize: 25 });

let positions;
const pass = (ms) => vi.advanceTimersByTimeAsync(ms);
/** The next check, and the 10 seconds after it. */
const check = async (after = 5 * MINUTE) => { await pass(after); await facts.check({ positions, wallet: null, control: { id: '999' } }); await pass(11_000); };
const said = () => messages.getState().list.map((m) => m.text);
const pops = () => messages.getState().list.filter((m) => m.pop).map((m) => m.text);
const line = (id) => factOf(facts.getState(), market(id))?.status ?? null;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  localStorage.clear();
  asked = [];
  site = new Map([['999', raw(999)], ...[1, 2, 3].map((id) => [String(id), raw(id)])]);
  positions = [];
  messages = createMessages({ hidden: () => false });
  facts = make();
  for (const m of ['log', 'warn', 'error']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('nothing is asked or said', () => {
  it('without a market of the user\'s', async () => {
    await check();
    expect(asked).toEqual([]);
    expect(said()).toEqual([]);
  });

  it('the first time a market is seen, whatever its state: it was so before', async () => {
    positions = [held(1), held(2)];
    change(1, { umaResolutionStatus: 'disputed', umaResolutionStatuses: '["proposed","disputed"]' });
    change(2, { closed: true });
    await check(); await check();
    expect(said()).toEqual([]);
    expect(line(1)).toBe('disputed');
    expect(line(2)).toBe('closed');
  });

  it('about a check that failed', async () => {
    positions = [held(1)];
    await check();
    ask.mockRejectedValueOnce(new Error('HTTP 500'));
    await expect(check()).resolves.toBeUndefined();
    expect(said()).toEqual([]);
    expect(line(1)).toBe('open');
  });
});

describe('row 4: the rules of your market change', () => {
  const RULES = 'The rules. If it is late, No wins.';
  it('is a pop-up for one you hold or have in the journal, and in the history only for one you estimated', async () => {
    positions = [held(1)]; journal(2); estimate(3);
    await check();
    for (const id of [1, 2, 3]) change(id, { description: RULES });
    await check();
    expect(pops().sort()).toEqual([
      'Will 1 win?: Polymarket changed the rules. You hold 120 Yes shares.',
      'Will 2 win?: Polymarket changed the rules. You recorded a $25 bet on Yes in your journal, with Yes at 62%.',
    ]);
    expect(said()).toHaveLength(3);
    expect(said()).toContain('Will 3 win?: Polymarket changed the rules. You estimated Yes at 62%.');
  });

  it('keeps the old text beside the new one until the panel has been closed', async () => {
    positions = [held(1)];
    await check();
    change(1, { description: RULES });
    await check();
    expect(factOf(facts.getState(), market(1)).changes.rules).toMatchObject({ before: 'The rules.', now: RULES });
    facts.seen('1');
    expect(factOf(facts.getState(), market(1)).changes).toBeUndefined();
    await check();
    expect(said()).toHaveLength(1);
  });

  it('says nothing about spaces and line breaks', async () => {
    positions = [held(1)];
    await check();
    change(1, { description: '  The\r\n\nrules. ' });
    await check();
    expect(said()).toEqual([]);
  });

  it('is said once although two tabs see it, and also when it happened while the app was closed', async () => {
    positions = [held(1)];
    await check();
    change(1, { description: RULES });
    const other = make(); // the same app, started again or in another tab
    await Promise.all([facts.check({ positions, wallet: null, control: { id: '999' } }), other.check({ positions, wallet: null, control: { id: '999' } })]);
    await pass(11_000);
    expect(said()).toHaveLength(1);
  });

  it('several at once are one pop-up', async () => {
    positions = [held(1), held(2)];
    await check();
    change(1, { description: RULES }); change(2, { description: RULES });
    await check();
    expect(messages.getState().popups.map((p) => p.text)).toEqual(['Polymarket changed the rules of 2 markets you hold.']);
  });
});

describe('row 5: a result is proposed or disputed', () => {
  it('a proposed one is a line only', async () => {
    positions = [held(1)];
    await check();
    change(1, { umaResolutionStatus: 'proposed', umaResolutionStatuses: '["proposed"]' });
    await check();
    expect(line(1)).toBe('proposed');
    expect(said()).toEqual([]);
  });

  it('the first dispute is one pop-up for a market you hold or have in the journal; later ones are not', async () => {
    positions = [held(1)]; journal(2); estimate(3);
    await check();
    for (const id of [1, 2, 3]) change(id, { umaResolutionStatus: 'disputed', umaResolutionStatuses: '["proposed","disputed"]' });
    await check();
    expect(pops().sort()).toEqual([
      'Will 1 win?: The proposed result is disputed. It is not final. You hold 120 Yes shares.',
      'Will 2 win?: The proposed result is disputed. It is not final. You recorded a $25 bet on Yes in your journal, with Yes at 62%.',
    ]);
    expect(said()).toHaveLength(2);
    expect(line(3)).toBe('disputed');
    change(1, { umaResolutionStatus: 'proposed', umaResolutionStatuses: '["proposed","disputed","proposed"]' });
    await check();
    expect(line(1)).toBe('proposed');
    change(1, { umaResolutionStatus: 'disputed', umaResolutionStatuses: '["proposed","disputed","proposed","disputed"]' });
    await check();
    expect(line(1)).toBe('disputed');
    expect(said()).toHaveLength(2);
  });

  it('a dispute that was answered with a new proposal between two checks is reported too', async () => {
    positions = [held(1)];
    await check();
    change(1, { umaResolutionStatus: 'proposed', umaResolutionStatuses: '["proposed","disputed","proposed"]' });
    await check();
    expect(pops()).toEqual(['Will 1 win?: The proposed result was disputed, and a result has been proposed again. It is not final. You hold 120 Yes shares.']);
  });

  it('goes away when the status does', async () => {
    positions = [held(1)];
    change(1, { umaResolutionStatus: 'proposed' });
    await check();
    change(1, { umaResolutionStatus: null });
    await check();
    expect(line(1)).toBe('open');
  });
});

describe('row 6: the result changes later', () => {
  it('scores the estimate with the new result, keeps the earlier one with both dates, and says so', async () => {
    estimate(1);
    await check();
    settle(1, ['1', '0']);
    recordOutcome('1', site.get('1'));
    await check();
    expect(said()).toEqual([]);
    await pass(2 * DAY);
    settle(1, ['0', '1']);
    await check();
    expect(said()).toEqual(['Will 1 win?: Polymarket now says No won. It said Yes on Dec 12. You estimated Yes at 62%.']);
    expect(pops()).toEqual([]);
    const { outcome, versions } = getEstimates('1');
    expect(outcome).toMatchObject({ result: 'NO', recordedAt: expect.stringMatching(/^2026-12-14/) });
    expect(outcome.earlier).toEqual([{ result: 'YES', closedAt: expect.stringMatching(/^2026-12-12/), recordedAt: expect.stringMatching(/^2026-12-12/) }]);
    expect(versions).toHaveLength(1);
    // An export has it, and the notes of this module stay out of it
    const file = JSON.parse(exportData());
    expect(file.estimates[0].outcome.earlier).toHaveLength(1);
    expect(JSON.stringify(file)).not.toContain(FACTS_KEY);
  });

  it('a corrected result comes along with an export, and an older file does not undo it', async () => {
    estimate(1);
    settle(1, ['1', '0']);
    recordOutcome('1', site.get('1'));
    const old = exportData();
    settle(1, ['0', '1']);
    correctOutcome('1', site.get('1'));
    const corrected = getEstimates('1');
    expect(corrected.outcome).toMatchObject({ result: 'NO', earlier: [{ result: 'YES' }] });
    const file = exportData();
    expect(importData(old)).toMatchObject({ ok: true, differing: 1 });
    expect(getEstimates('1')).toEqual(corrected);
    localStorage.clear();
    expect(importData(file)).toMatchObject({ ok: true, markets: 1 });
    expect(getEstimates('1')).toEqual(corrected);
  });
  it('is a pop-up for a market you hold', async () => {
    positions = [held(1)];
    await check();
    settle(1, ['1', '0']);
    await check();
    await pass(DAY);
    settle(1, ['0', '1']);
    await check();
    expect(pops()).toEqual(['Will 1 win?: Polymarket now says No won. It said Yes on Dec 12. You hold 120 Yes shares, now worth $0.']);
  });

  it('corrects what the app wrote in the journal, and keeps what was there', async () => {
    const { id } = journal(1);
    localStorage.setItem('pm_kelly_journal', JSON.stringify([{ ...getAllJournalEntries()[0], resolved: true, autoResolved: true, outcome: 'WIN', resolvedAt: new Date().toISOString() }]));
    settle(1, ['1', '0']);
    await check();
    await pass(DAY);
    settle(1, ['0', '1']);
    await check();
    expect(getAllJournalEntries()[0]).toMatchObject({ id, outcome: 'LOSS', earlier: [{ outcome: 'WIN', resolvedAt: expect.stringMatching(/^2026-12-12/) }] });
  });

  it('does not say that the website changed a result which an earlier version only took from the last price', async () => {
    journal(1);
    localStorage.setItem('pm_kelly_journal', JSON.stringify([{ ...getAllJournalEntries()[0], resolved: true, autoResolved: true, outcome: 'WIN', resolvedAt: new Date().toISOString() }]));
    change(1, { closed: true, umaResolutionStatus: 'disputed', outcomePrices: '["0.995","0.005"]' });
    await check();
    settle(1, ['0', '1']);
    await check();
    expect(said()).toEqual([]);
  });

  it.each([['first', false], ['last', true]])('says so and corrects every bet, when the bet that an earlier version guessed comes %s', async (_, reverse) => {
    journal(1); journal(1);
    const at = new Date().toISOString();
    const [one, other] = getAllJournalEntries().map((e) => ({ ...e, resolved: true, autoResolved: true, outcome: 'WIN', resolvedAt: at }));
    const bets = [one, { ...other, result: 'YES' }];
    localStorage.setItem('pm_kelly_journal', JSON.stringify(reverse ? bets.reverse() : bets));
    settle(1, ['0', '1']);
    await check();
    expect(said()).toHaveLength(1);
    expect(getAllJournalEntries().map((e) => e.outcome)).toEqual(['LOSS', 'LOSS']);
  });

  it('does not ask or say anything about a bet that an earlier version resolved more than 30 days ago', async () => {
    journal(7); // not on the website any more
    localStorage.setItem('pm_kelly_journal', JSON.stringify([{ ...getAllJournalEntries()[0], resolved: true, autoResolved: true, outcome: 'WIN', resolvedAt: '2026-06-01T00:00:00.000Z' }]));
    await check(); await check(DAY); await check(DAY);
    expect(asked).toEqual([]);
    expect(said()).toEqual([]);
  });

  it('asks once a day for 30 days, and never again', async () => {
    estimate(1);
    settle(1, ['1', '0']);
    recordOutcome('1', site.get('1'));
    await check();
    asked = [];
    await check(); await check();
    expect(asked).toEqual([]);
    await check(DAY);
    expect(asked).toHaveLength(1);
    await check(30 * DAY);
    asked = [];
    await check(2 * DAY);
    expect(asked).toEqual([]);
    settle(1, ['0', '1']);
    await check(2 * DAY);
    expect(said()).toEqual([]);
    expect(getEstimates('1').outcome.result).toBe('YES');
  });

  it('notices one that changed while the app was closed, from the result saved with the estimate', async () => {
    estimate(1);
    settle(1, ['1', '0']);
    recordOutcome('1', site.get('1')); // by an earlier version, which did not have these notes
    await pass(3 * DAY);
    settle(1, ['0', '1']);
    await check();
    expect(said()).toEqual(['Will 1 win?: Polymarket now says No won. It said Yes on Dec 12. You estimated Yes at 62%.']);
  });
});

describe('row 15: your market closes without a result', () => {
  it('is in the history, and a line until it resolves', async () => {
    positions = [held(1)];
    await check();
    change(1, { closed: true });
    await check(); await check();
    expect(said()).toEqual(['Will 1 win? closed for trading. There is no result yet. You hold 120 Yes shares.']);
    expect(pops()).toEqual([]);
    expect(line(1)).toBe('closed');
    settle(1, ['1', '0']);
    await check();
    expect(line(1)).toBe('resolved');
    expect(said()).toHaveLength(1); // the result itself is row 12
  });

  it('names no final prices when the website lists none', async () => {
    estimate(1);
    await check();
    change(1, { closed: true, umaResolutionStatus: 'resolved', outcomePrices: undefined });
    await check();
    expect(said()).toEqual(['Will 1 win? closed for trading. There is no result yet. You estimated Yes at 62%.']);
  });

  it('reports final prices once, also when an answer in between does not list them', async () => {
    estimate(1);
    await check();
    settle(1, ['0.7', '0.3']);
    await check();
    change(1, { outcomePrices: undefined });
    await check();
    change(1, { outcomePrices: '["0.7","0.3"]' });
    await check();
    expect(said()).toHaveLength(1);
  });

  it('drops final prices that an earlier version saved although it could not read them', async () => {
    estimate(1);
    await check();
    settle(1, ['0.7', '0.3']);
    await check();
    const saved = JSON.parse(localStorage.getItem('pm_market_facts'));
    saved.markets[1].prices = [];
    localStorage.setItem('pm_market_facts', JSON.stringify(saved));
    change(1, { outcomePrices: undefined });
    await check();
    expect(JSON.parse(localStorage.getItem('pm_market_facts')).markets[1]).not.toHaveProperty('prices');
  });

  it('names final prices that are not a result', async () => {
    estimate(1);
    await check();
    settle(1, ['0.7', '0.3']);
    await check();
    expect(said()).toEqual(['Will 1 win? closed for trading. There is no result yet. Its final prices are Yes 70¢ and No 30¢, which this app cannot read as a result. You estimated Yes at 62%.']);
  });

  it('only the result is reported when that comes within the 10 seconds', async () => {
    positions = [held(1)];
    await check();
    change(1, { closed: true });
    await pass(MINUTE);
    await facts.check({ positions, wallet: null, control: { id: '999' } });
    await pass(3_000);
    settle(1, ['1', '0']);
    facts.settled('1');
    await pass(20_000);
    expect(said()).toEqual([]);
  });
});

describe('row 16: the website does not have your market any more', () => {
  it('is said after 24 hours, once, and the line stays until it is back', async () => {
    estimate(1); positions = [held(2)];
    await check();
    site.delete('1'); site.delete('2');
    await check();
    await check(23 * HOUR);
    expect(said()).toEqual([]);
    expect(line(1)).toBe('open');
    await check(HOUR);
    expect(said().sort()).toEqual([
      'Will 1 win?: Polymarket no longer has this market. You estimated Yes at 62%, which cannot be scored.',
      'Will 2 win?: Polymarket no longer has this market. You hold 120 Yes shares.',
    ]);
    expect(pops()).toEqual([]);
    expect(line(1)).toBe('gone');
    await check(DAY);
    expect(said()).toHaveLength(2);
    site.set('1', raw(1));
    await check();
    expect(line(1)).toBe('open');
  });

  it('does not count a check in which the website had nothing of other markets either', async () => {
    positions = [held(1)];
    await check();
    const all = site;
    site = new Map();
    await check(); await check(2 * DAY);
    expect(said()).toEqual([]);
    site = all;
    site.delete('1');
    await check(); await check(23 * HOUR);
    expect(said()).toEqual([]);
    await check(2 * HOUR);
    expect(said()).toHaveLength(1);
  });

  it('starts again when it was there in between', async () => {
    positions = [held(1)];
    await check();
    site.delete('1');
    await check(); await check(20 * HOUR);
    site.set('1', raw(1));
    await check();
    site.delete('1');
    await check(); await check(20 * HOUR);
    expect(said()).toEqual([]);
  });
});

describe('row 17: the scheduled end or the question changes', () => {
  it('is in the history, with a line until the panel has been closed', async () => {
    estimate(1); positions = [held(2)];
    await check();
    change(1, { endDate: '2027-01-31T18:00:00Z' });
    change(2, { question: 'Will 2 win in January?' });
    await check();
    expect(said().sort()).toEqual([
      'Will 1 win?: the scheduled end moved from Jan 5, 2027 to Jan 31, 2027. You estimated Yes at 62%.',
      'Will 2 win? is now called Will 2 win in January? You hold 120 Yes shares.',
    ]);
    expect(pops()).toEqual([]);
    expect(factOf(facts.getState(), market(1)).changes.end).toMatchObject({ before: '2027-01-05T18:00:00Z', now: '2027-01-31T18:00:00Z' });
    facts.seen('1');
    expect(factOf(facts.getState(), market(1)).changes).toBeUndefined();
  });

  it('gives the time when the day is the same', async () => {
    estimate(1);
    await check();
    change(1, { endDate: '2027-01-05T20:30:00Z' });
    await check();
    expect(said()[0]).toMatch(/moved from Jan 5, 2027, \d\d:\d\d [AP]M to Jan 5, 2027, \d\d:\d\d [AP]M\. You estimated/);
  });
});

describe('what is asked', () => {
  it('a position that is only known by its condition is asked for by that, and one market of others is asked for too', async () => {
    positions = [held(1, { source: 'wallet', marketId: '0xc1', market: { id: '0xc1', conditionId: '0xc1', question: 'Will 1 win?' } })];
    await facts.check({ positions, wallet: null, control: { id: '999', conditionId: '0xc999' } });
    expect(asked).toEqual([{ conditionIds: ['0xc1', '0xc999'], ids: undefined, closed: false }]);
    expect(factOf(facts.getState(), { id: '1', conditionId: '0xC1' }).rules).toBe('The rules.');
  });

  it('at most 100 at once', async () => {
    positions = Array.from({ length: 150 }, (_, i) => held(1000 + i));
    for (const p of positions) site.set(p.marketId, raw(p.marketId));
    await facts.check({ positions, wallet: null, control: { id: '999' } });
    expect(asked.map((a) => a.ids.length)).toEqual([100, 52]);
  });

  it('what the browser refuses to store is remembered until the app is closed', async () => {
    positions = [held(1)];
    await check();
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    change(1, { description: 'Other rules.' });
    await check(); await check();
    expect(said()).toHaveLength(1);
    set.mockRestore();
  });

  it('a market that is not the user\'s any more is forgotten', async () => {
    positions = [held(1), held(2)];
    await check();
    positions = [held(2)];
    await check();
    expect(factOf(facts.getState(), market(1))).toBeUndefined();
    expect(factOf(facts.getState(), market(2))).toBeTruthy();
  });
});
