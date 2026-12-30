// @vitest-environment jsdom
/**
 * Rows 1, 12 and 13 of the approved table: which markets are the user's, how
 * the app learns that one has resolved, and what it says. The website is asked
 * through `lookup`, which gets market IDs and returns those that have closed.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createMessages } from '../messages';
import { createResultWatch } from '../resultWatch';
import { saveEstimate, getEstimates } from '../estimates';
import { autoResolveJournal, saveJournalEntry, resolveJournalEntry, getAllJournalEntries } from '../KellyEngine';

const market = (id, over = {}) => ({ id, question: `Will ${id} win?`, slug: `event-${id}`, conditionId: `0x${id.padStart(64, '0')}`, outcomes: ['Yes', 'No'], yesPrice: 0.6, noPrice: 0.4, closed: false, ...over });
const estimate = (id, yes = 0.62) => saveEstimate(market(id), { yes, side: 'YES', at: Date.now() });
const journal = (id, over = {}) => saveJournalEntry({ marketId: id, marketQuestion: `Will ${id} win?`, conditionId: market(id).conditionId, side: 'YES', estProb: 0.62, marketPrice: 0.5, betSize: 94.2, ...over });
const hold = (id, over = {}) => ({ market: market(id), conditionId: market(id).conditionId, side: 'YES', size: 120, source: 'manual', ...over });
const YES = '["1","0"]'; const NO = '["0","1"]'; const HALF = '["0.5","0.5"]';
const settled = (id, outcomePrices = YES, over = {}) => ({ id, question: `Will ${id} win?`, closed: true, outcomePrices, umaResolutionStatus: 'resolved', closedTime: new Date().toISOString(), events: [], tags: [], ...over });

let site; // id → raw closed market
let app;
const lookup = vi.fn(async (ids) => ids.map((id) => site.get(id)).filter(Boolean));
/** The app, started. `positions`: what is held; `wallet`: the address, when its list has been downloaded. */
function start({ hidden = false } = {}) {
  const messages = createMessages({ hidden: () => app.hidden });
  app = { hidden, messages, watch: createResultWatch({ messages, lookup, hidden: () => app.hidden }), positions: [], wallet: null };
  app.stop = messages.start();
  app.check = () => app.watch.check({ positions: app.positions, wallet: app.wallet });
  app.popups = () => messages.getState().popups.map((p) => p.text);
  app.list = () => messages.getState().list.map((e) => e.text);
  return app;
}
const restart = async (over) => { const { positions, wallet } = app; app.stop(); start(over); Object.assign(app, { positions, wallet }); await app.check(); await pass(); };
const pass = (ms = 11_000) => vi.advanceTimersByTimeAsync(ms);
/** Everything entered so far is known to be open. */
const known = async () => { await app.check(); await pass(); expect(app.list()).toEqual([]); };

beforeEach(() => {
  localStorage.clear(); site = new Map(); lookup.mockClear();
  vi.useFakeTimers();
  for (const m of ['log', 'warn', 'error', 'debug']) vi.spyOn(console, m).mockImplementation(() => {});
  start();
});
afterEach(() => { app.stop(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('row 12: a market that is held resolves', () => {
  it('says who won and what the shares are worth', async () => {
    app.positions = [hold('101')];
    await known();
    site.set('101', settled('101'));
    await app.check(); await pass();
    expect(app.popups()).toEqual(['Will 101 win? resolved: Yes won. You hold 120 Yes shares, now worth $120.']);
  });

  it.each([
    ['No won', hold('101'), NO, 'Will 101 win? resolved: No won. You hold 120 Yes shares, now worth $0.'],
    ['no winner', hold('101'), HALF, 'Will 101 win? resolved with no winner. Each share pays 50¢. You hold 120 Yes shares, now worth $60.'],
    ['other names', hold('101', { market: market('101', { outcomes: ['Over', 'Under'] }), side: 'NO', size: 10.5 }), NO, 'Will 101 win? resolved: No (Under) won. You hold 10.5 No (Under) shares, now worth $10.50.'],
  ])('%s', async (_, position, prices, text) => {
    app.positions = [position];
    await known();
    site.set('101', settled('101', prices));
    await app.check(); await pass();
    expect(app.popups()).toEqual([text]);
  });

  it('counts both sides, and positions in the same market together', async () => {
    app.positions = [hold('101', { size: 100 }), hold('101', { size: 20 }), hold('101', { side: 'NO', size: 50 })];
    await known();
    site.set('101', settled('101'));
    await app.check(); await pass();
    expect(app.popups()).toEqual(['Will 101 win? resolved: Yes won. You hold 120 Yes shares and 50 No shares, now worth $120.']);
  });

  it('from the live connection, without asking the website', async () => {
    app.positions = [hold('101')];
    await known();
    lookup.mockClear();
    app.watch.live(app.positions, '101', 'NO');
    await pass();
    expect(app.popups()).toEqual(['Will 101 win? resolved: No won. You hold 120 Yes shares, now worth $0.']);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('is told once, however the app learns of it and however often', async () => {
    app.positions = [hold('101')];
    await known();
    app.watch.live(app.positions, '101', 'YES');
    await pass(3_000);
    app.watch.live(app.positions, '101', 'YES');
    site.set('101', settled('101'));
    await app.check();
    await pass(60_000);
    app.watch.live(app.positions, '101', 'YES'); // after a list refresh the app is told again
    await app.check(); await pass(60_000);
    await restart(); await restart();
    expect(app.list()).toHaveLength(1);
  });

  it('a market of somebody else is nothing', async () => {
    app.positions = [hold('101')];
    await known();
    app.watch.live(app.positions, '999', 'YES');
    await pass();
    expect(app.list()).toEqual([]);
  });

  it('that closed but has no result yet is not reported as resolved', async () => {
    app.positions = [hold('101')];
    await known();
    site.set('101', settled('101', '["0.93","0.07"]', { umaResolutionStatus: 'proposed' }));
    await app.check(); await pass();
    expect(app.list()).toEqual([]);
    site.set('101', settled('101', YES));
    await app.check(); await pass();
    expect(app.list()).toHaveLength(1);
  });
});

describe('row 12: with a wallet', () => {
  // What the wallet's list says of a position: the final price of its side once the market has resolved
  const inWallet = (id, over = {}) => ({ ...hold(id), source: 'wallet', resolved: false, reportedPrice: 0.6, ...over });
  const wallet = '0xabc';

  it('the settled markets of a wallet that was just connected are not reported', async () => {
    app.wallet = wallet;
    app.positions = [inWallet('101', { resolved: true, reportedPrice: 1 }), inWallet('102')];
    await app.check(); await pass();
    expect(app.list()).toEqual([]);
    app.positions = [app.positions[0], inWallet('102', { resolved: true, reportedPrice: 0 })];
    await app.check(); await pass();
    expect(app.popups()).toEqual(['Will 102 win? resolved: No won. You hold 120 Yes shares, now worth $0.']);
  });

  it('a market bought and resolved since the app was last open is reported', async () => {
    app.wallet = wallet;
    app.positions = [inWallet('101')];
    await known();
    app.positions = [inWallet('101'), inWallet('103', { side: 'NO', resolved: true, reportedPrice: 1 })];
    await restart();
    expect(app.popups()).toEqual(['Will 103 win? resolved: No won. You hold 120 No shares, now worth $120.']);
  });

  it('the website is not asked about it market by market', async () => {
    app.wallet = wallet;
    app.positions = [inWallet('101'), inWallet('102')];
    await app.check();
    expect(lookup).not.toHaveBeenCalled();
  });

  it('a market known by its condition ID only is the same market', async () => {
    journal('101');
    await known();
    app.wallet = wallet;
    app.positions = [inWallet('101', { market: { id: market('101').conditionId, conditionId: market('101').conditionId, question: 'Will 101 win?' } })];
    await known();
    app.watch.live(app.positions, '101', 'YES');
    await pass();
    app.positions = app.positions.map((p) => ({ ...p, resolved: true, reportedPrice: 1 }));
    await app.check(); await pass(60_000);
    expect(app.list()).toHaveLength(1);
  });

  it('after another wallet was connected, only its new results count', async () => {
    app.wallet = wallet;
    app.positions = [inWallet('101')];
    await known();
    app.wallet = '0xdef';
    app.positions = [inWallet('201', { resolved: true, reportedPrice: 1 })];
    await app.check(); await pass();
    expect(app.list()).toEqual([]);
  });
});

describe('row 1: a market that is not held resolves', () => {
  it('with a journal entry it is a pop-up that says what was recorded', async () => {
    journal('101');
    await known();
    site.set('101', settled('101', NO));
    await app.check(); await pass();
    expect(app.popups()).toEqual(['Will 101 win? resolved: No won. You recorded a $94 bet on Yes in your journal, with Yes at 62%.']);
  });

  it('with several entries it says how many, and the last one', async () => {
    journal('101', { side: 'NO', betSize: 10, estProb: 0.3 });
    vi.setSystemTime(Date.now() + 1000);
    journal('101');
    await known();
    site.set('101', settled('101'));
    await app.check(); await pass();
    expect(app.popups()).toEqual(['Will 101 win? resolved: Yes won. You recorded 2 bets in your journal, the last $94 on Yes, with Yes at 62%.']);
  });

  it('held and in the journal, it says both', async () => {
    journal('101');
    app.positions = [hold('101')];
    await known();
    site.set('101', settled('101'));
    await app.check(); await pass();
    expect(app.popups()).toEqual(['Will 101 win? resolved: Yes won. You hold 120 Yes shares, now worth $120. You recorded a $94 bet on Yes in your journal, with Yes at 62%.']);
  });

  it('only estimated, it goes to the history without a pop-up', async () => {
    estimate('101');
    await known();
    site.set('101', settled('101'));
    await app.check(); await pass();
    expect(app.popups()).toEqual([]);
    expect(app.list()).toEqual(['Will 101 win? resolved: Yes won. You estimated Yes at 62%.']);
    expect(getEstimates('101').outcome.result).toBe('YES');
  });

  it('an entry that was resolved by hand has a result already', async () => {
    const entry = journal('101');
    await known();
    resolveJournalEntry(entry.id, 'WIN');
    site.set('101', settled('101'));
    await app.check(); await pass();
    expect(app.list()).toEqual([]);
  });

  it('an entry that the journal page resolved first is still reported', async () => {
    journal('101');
    await known();
    site.set('101', settled('101'));
    expect(await autoResolveJournal(async (id) => site.get(id))).toBe(1);
    await app.check(); await pass();
    expect(app.popups()).toHaveLength(1);
  });

  it('the live result comes first, and the estimate is scored by the next check', async () => {
    estimate('101');
    await known();
    app.watch.live(app.positions, '101', 'YES');
    await pass();
    expect(app.list()).toHaveLength(1);
    expect(getEstimates('101').outcome).toBeNull();
    site.set('101', settled('101'));
    await app.check(); await pass();
    expect(getEstimates('101').outcome.result).toBe('YES');
    expect(app.list()).toHaveLength(1);
  });

  it('a live result without a winner is looked up before anything is said', async () => {
    journal('101');
    await known();
    app.watch.live(app.positions, '101', 'VOID');
    await pass();
    expect(app.list()).toEqual([]);
    site.set('101', settled('101', HALF));
    await app.check(); await pass();
    expect(app.popups()).toEqual(['Will 101 win? resolved with no winner. Each share pays 50¢. You recorded a $94 bet on Yes in your journal, with Yes at 62%.']);
  });
});

describe('row 13: resolved while the app was closed, asleep or hidden', () => {
  it('is one pop-up for all that are held or in the journal; estimates only count in the history', async () => {
    journal('101'); estimate('104');
    app.positions = [hold('102'), hold('103')];
    await known();
    for (const id of ['101', '102', '103', '104']) site.set(id, settled(id));
    await restart();
    expect(app.popups()).toEqual(['While you were away, 3 markets you hold or have in your journal resolved.']);
    expect(app.messages.getState().unread).toBe(4);
  });

  it('a single market gets its own message', async () => {
    app.positions = [hold('102')];
    await known();
    site.set('102', settled('102'));
    await restart();
    expect(app.popups()).toEqual(['Will 102 win? resolved: Yes won. You hold 120 Yes shares, now worth $120.']);
  });

  it('in a hidden tab it waits for the tab to be visible', async () => {
    app.positions = [hold('102'), hold('103')];
    await known();
    app.hidden = true;
    app.watch.live(app.positions, '102', 'YES');
    await pass(3_600_000);
    app.watch.live(app.positions, '103', 'YES');
    await pass(3_600_000);
    app.hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(app.popups()).toEqual(['While you were away, 2 markets you hold resolved.']);
  });

  it('with the app open it does not say that you were away', async () => {
    app.positions = [hold('102'), hold('103')];
    await known();
    site.set('102', settled('102')); site.set('103', settled('103'));
    await app.check(); await pass();
    expect(app.popups()).toEqual(['2 markets you hold resolved.']);
  });
});

describe('what was there before', () => {
  it('at the first start after the update, old settled markets are not reported', async () => {
    journal('101'); estimate('102');
    app.positions = [hold('103')];
    for (const id of ['101', '102', '103']) site.set(id, settled(id));
    await app.check(); await pass(60_000);
    expect(app.list()).toEqual([]);
    expect(getEstimates('102').outcome.result).toBe('YES');
  });

  it('nor are those that an import brings', async () => {
    await known();
    journal('101');
    app.watch.imported();
    site.set('101', settled('101'));
    await app.check(); await pass(60_000);
    expect(app.list()).toEqual([]);
  });

  it('a market entered after the start that resolves before the first check is reported', async () => {
    await known();
    journal('101');
    app.watch.note(app.positions);
    site.set('101', settled('101'));
    await app.check(); await pass();
    expect(app.popups()).toHaveLength(1);
  });

  it('while nothing is the user\'s, nothing is asked', async () => {
    await app.check();
    expect(lookup).not.toHaveBeenCalled();
    expect(app.watch.getState()).toMatchObject({ any: false });
  });
});

describe('when the results were last checked', () => {
  it('is known, also when a check fails and after a restart', async () => {
    estimate('101');
    vi.setSystemTime(new Date('2026-12-30T14:05:00Z'));
    await app.check();
    expect(app.watch.getState()).toMatchObject({ any: true, failed: false, checkedAt: Date.parse('2026-12-30T14:05:00Z') });
    vi.setSystemTime(new Date('2026-12-30T14:10:00Z'));
    lookup.mockRejectedValueOnce(new Error('HTTP 503'));
    await app.check();
    expect(app.watch.getState()).toMatchObject({ any: true, failed: true, checkedAt: Date.parse('2026-12-30T14:05:00Z') });
    app.stop(); start();
    expect(app.watch.getState()).toMatchObject({ checkedAt: Date.parse('2026-12-30T14:05:00Z') });
  });

  it('a failed check reports nothing and loses nothing', async () => {
    app.positions = [hold('101')];
    await known();
    site.set('101', settled('101'));
    lookup.mockRejectedValueOnce(new Error('HTTP 503'));
    await app.check(); await pass();
    expect(app.list()).toEqual([]);
    await app.check(); await pass();
    expect(app.popups()).toHaveLength(1);
  });

  it('nothing of it changes what the user saved', async () => {
    journal('101');
    await known();
    const before = JSON.stringify(getAllJournalEntries());
    site.set('101', settled('101'));
    await app.check(); await pass();
    expect(JSON.stringify(getAllJournalEntries())).toBe(before);
  });
});
