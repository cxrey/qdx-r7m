/**
 * Decision-journal scoring: Brier / log loss against what happened to YES,
 * the market-price benchmark, and auto-resolution from settled markets.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  computeCalibrationMetrics,
  yesOutcome,
  marketYesProb,
  autoResolveJournal,
  resolveJournalEntry,
  saveJournalEntry,
  getJournalEntries,
  correctJournal,
} from '../KellyEngine.js';
import { outcomeOf } from '../utils/outcomes.js';

let store = {};
beforeEach(() => {
  store = {};
  vi.stubGlobal('localStorage', {
    getItem: vi.fn((key) => store[key] ?? null),
    setItem: vi.fn((key, val) => { store[key] = val; }),
    removeItem: vi.fn((key) => { delete store[key]; }),
    clear: vi.fn(() => { store = {}; }),
  });
});

const entry = (over) => ({ resolved: true, side: 'YES', outcome: 'WIN', estProb: 0.6, marketPrice: 0.5, ...over });

describe('scoring basis', () => {
  it('a winning NO bet means YES did not happen', () => {
    expect(yesOutcome(entry({ side: 'NO', outcome: 'WIN' }))).toBe(0);
    expect(yesOutcome(entry({ side: 'NO', outcome: 'LOSS' }))).toBe(1);
    expect(yesOutcome(entry({ side: 'YES', outcome: 'WIN' }))).toBe(1);
    expect(yesOutcome(entry({ outcome: 'SCRATCH' }))).toBeNull();
    expect(yesOutcome(entry({ resolved: false }))).toBeNull();
  });

  it('a winning NO bet at P(YES)=0.2 scores 0.04, not 0.64', () => {
    const m = computeCalibrationMetrics([entry({ side: 'NO', outcome: 'WIN', estProb: 0.2, marketPrice: 0.7 })]);
    expect(m.brierScore).toBeCloseTo(0.04, 10);
  });

  it('the market benchmark converts a NO price to P(YES)', () => {
    expect(marketYesProb(entry({ side: 'NO', marketPrice: 0.7 }))).toBeCloseTo(0.3, 10);
    expect(marketYesProb(entry({ side: 'YES', marketPrice: 0.7 }))).toBe(0.7);
  });

  it('calibration buckets count YES outcomes, whichever side was bet', () => {
    const m = computeCalibrationMetrics([
      entry({ side: 'NO', outcome: 'WIN', estProb: 0.25 }), // YES didn't happen
      entry({ side: 'YES', outcome: 'WIN', estProb: 0.22 }), // YES happened
    ]);
    expect(m.buckets).toHaveLength(1);
    expect(m.buckets[0]).toMatchObject({ range: '20-30%', count: 2, wins: 1, actualRate: 0.5 });
  });
});

describe('scores', () => {
  it('log loss of a single YES at p=0.8 is −ln 0.8', () => {
    const m = computeCalibrationMetrics([entry({ estProb: 0.8 })]);
    expect(m.logLoss).toBeCloseTo(-Math.log(0.8), 10);
  });

  it('log loss is clipped so a 0% call that happened is finite', () => {
    const m = computeCalibrationMetrics([entry({ estProb: 0 })]);
    expect(m.logLoss).toBeCloseTo(-Math.log(0.01), 10);
  });

  it('the market is scored on the same bets', () => {
    const m = computeCalibrationMetrics([entry({ estProb: 0.8, marketPrice: 0.5 })]);
    expect(m.marketBrier).toBeCloseTo(0.25, 10);
    expect(m.brierScore).toBeCloseTo(0.04, 10);
    expect(m.benchmarkCount).toBe(1);
  });

});

describe('autoResolveJournal', () => {
  const NOW = Date.parse('2026-10-26T12:00:00Z');
  const past = '2026-10-20T00:00:00Z';
  const future = '2026-12-01T00:00:00Z';

  it('resolves settled markets, leaves open ones, and skips entries not yet due', async () => {
    saveJournalEntry({ marketId: 'settled', side: 'NO', estProb: 0.3, marketPrice: 0.7, endDate: past });
    saveJournalEntry({ marketId: 'open', side: 'YES', estProb: 0.6, marketPrice: 0.5, endDate: past });
    saveJournalEntry({ marketId: 'future', side: 'YES', estProb: 0.6, marketPrice: 0.5, endDate: future });
    const fetchMarket = vi.fn(async (id) => (id === 'settled'
      ? { closed: true, outcomePrices: '["0","1"]' }
      : { closed: false, outcomePrices: '["0.6","0.4"]' }));

    const n = await autoResolveJournal(fetchMarket, { now: NOW, delayMs: 0 });
    expect(n).toBe(1);
    expect(fetchMarket.mock.calls.map(([id]) => id).sort()).toEqual(['open', 'settled']);
    const byId = Object.fromEntries(getJournalEntries().map((e) => [e.marketId, e]));
    expect(byId.settled).toMatchObject({ resolved: true, outcome: 'WIN', autoResolved: true });
    expect(byId.open.resolved).toBe(false);
    expect(byId.future.resolved).toBe(false);
  });

  it('an unsettled market is looked up at most hourly; a failed lookup is retried', async () => {
    saveJournalEntry({ marketId: 'open', side: 'YES', estProb: 0.6, marketPrice: 0.5, endDate: past });
    saveJournalEntry({ marketId: 'down', side: 'YES', estProb: 0.6, marketPrice: 0.5, endDate: past });
    const fetchMarket = vi.fn(async (id) => (id === 'open' ? { closed: false, outcomePrices: '["0.6","0.4"]' } : null));
    await autoResolveJournal(fetchMarket, { now: NOW, delayMs: 0 });
    await autoResolveJournal(fetchMarket, { now: NOW + 10 * 60_000, delayMs: 0 });
    expect(fetchMarket.mock.calls.map(([id]) => id).sort()).toEqual(['down', 'down', 'open']);
  });
});

describe('the journal takes a result only where the website gives one', () => {
  const NOW = Date.parse('2026-10-26T12:00:00Z');
  const PAST = '2026-10-20T00:00:00Z';
  const raw = (prices, over) => ({ closed: true, outcomePrices: JSON.stringify(prices), ...over });
  const look = (answer, now = NOW) => autoResolveJournal(async () => answer, { now, delayMs: 0 });
  const bet = (over) => saveJournalEntry({ marketId: 'm', side: 'YES', estProb: 0.6, marketPrice: 0.5, endDate: PAST, ...over });

  it.each([
    ['Yes won', raw(['1', '0']), 'WIN', 'LOSS'],
    ['No won', raw(['0', '1']), 'LOSS', 'WIN'],
    ['resolved, with prices next to 1 and 0', raw(['0.9999', '0.0001'], { umaResolutionStatus: 'resolved' }), 'WIN', 'LOSS'],
    ['resolved with no winner', raw(['0.5', '0.5'], { umaResolutionStatus: 'resolved' }), 'SCRATCH', 'SCRATCH'],
    ['the names the other way round, Yes won', raw(['0', '1'], { outcomes: '["No","Yes"]' }), 'WIN', 'LOSS'],
  ])('%s', async (_, answer, yes, no) => {
    bet({ side: 'YES' });
    bet({ side: 'NO' });
    expect(await look(answer)).toBe(2);
    expect(getJournalEntries().map((e) => [e.side, e.outcome]).sort()).toEqual([['NO', no], ['YES', yes]]);
  });

  it.each([
    ['closed at 99.5¢ without a result', raw(['0.995', '0.005'])],
    ['closed at 0.5¢ without a result', raw(['0.005', '0.995'])],
    ['closed at 99.5¢ and disputed', raw(['0.995', '0.005'], { umaResolutionStatus: 'disputed' })],
    ['closed at 99.5¢ with a proposed result', raw(['0.995', '0.005'], { umaResolutionStatus: 'proposed' })],
    ['closed at 50/50 without a result', raw(['0.5', '0.5'])],
    ['closed at 50/50 and disputed', raw(['0.5', '0.5'], { umaResolutionStatus: 'disputed' })],
    ['closed at 97¢', raw(['0.97', '0.03'])],
    ['closed without prices', { closed: true }],
    ['open', raw(['1', '0'], { closed: false })],
  ])('%s: the bet stays open, and is not scored', async (_, answer) => {
    bet();
    expect(await look(answer)).toBe(0);
    expect(getJournalEntries()[0]).toMatchObject({ resolved: false, outcome: null });
    expect(computeCalibrationMetrics().totalResolved).toBe(0);
  });

  describe('a result that an earlier version saved, which also took last prices for one', () => {
    const RESOLVED_AT = '2026-06-01T00:00:00.000Z'; // long before the 30 days in which marketFacts.js asks again
    const saved = (over) => {
      const { id } = bet();
      store.pm_kelly_journal = JSON.stringify([{ ...getJournalEntries()[0], resolved: true, outcome: 'WIN', resolvedAt: RESOLVED_AT, autoResolved: true, ...over }]);
      return id;
    };
    const earlier = [{ outcome: 'WIN', resolvedAt: RESOLVED_AT }];

    it('is taken back when the website has no result, and what was saved stays in the entry', async () => {
      const id = saved();
      await look(raw(['0.995', '0.005']));
      expect(getJournalEntries()).toEqual([expect.objectContaining({ id, resolved: false, outcome: null, earlier })]);
      expect(computeCalibrationMetrics().totalResolved).toBe(0);
      // Its result comes later, and is taken as any other
      await look(raw(['0', '1']), NOW + 2 * 3_600_000);
      expect(getJournalEntries()[0]).toMatchObject({ resolved: true, outcome: 'LOSS', autoResolved: true, earlier });
    });

    it('is corrected when the website has another one', async () => {
      saved();
      await look(raw(['0', '1']));
      expect(getJournalEntries()[0]).toMatchObject({ resolved: true, outcome: 'LOSS', earlier });
    });

    it('stays as it is, with its date, when it was right, and is not asked about again', async () => {
      saved();
      await look(raw(['1', '0']));
      expect(getJournalEntries()[0]).toMatchObject({ resolved: true, outcome: 'WIN', resolvedAt: RESOLVED_AT });
      expect(getJournalEntries()[0].earlier).toBeUndefined();
      const again = vi.fn(async () => null);
      await autoResolveJournal(again, { now: NOW + 86_400_000, delayMs: 0 });
      expect(again).not.toHaveBeenCalled();
    });

    it('stays as it is while the website does not answer, or does not have the market', async () => {
      saved();
      const before = getJournalEntries()[0];
      await look(null);
      expect(getJournalEntries()[0]).toMatchObject(before);
    });

    it('that the user gave is never looked up', async () => {
      saved({ autoResolved: undefined });
      const fetchMarket = vi.fn(async () => raw(['0', '1']));
      await autoResolveJournal(fetchMarket, { now: NOW, delayMs: 0 });
      expect(fetchMarket).not.toHaveBeenCalled();
      expect(getJournalEntries()[0].outcome).toBe('WIN');
    });
  });

  it('the user\'s own result after one was taken back is final', async () => {
    const { id } = bet();
    store.pm_kelly_journal = JSON.stringify([{ ...getJournalEntries()[0], resolved: true, outcome: 'WIN', resolvedAt: '2026-06-01T00:00:00.000Z', autoResolved: true }]);
    await look(raw(['0.995', '0.005']));
    resolveJournalEntry(id, 'SCRATCH');
    const own = getJournalEntries()[0];
    const fetchMarket = vi.fn(async () => raw(['0', '1']));
    await autoResolveJournal(fetchMarket, { now: NOW + 86_400_000, delayMs: 0 });
    expect(fetchMarket).not.toHaveBeenCalled();
    expect(getJournalEntries()[0]).toEqual(own);
  });

  it('every wrong result is taken back, however many other bets wait for theirs', async () => {
    for (let i = 0; i < 25; i++) bet({ marketId: `old${i}` });
    store.pm_kelly_journal = JSON.stringify(getJournalEntries().map((e) => ({ ...e, resolved: true, outcome: 'WIN', resolvedAt: '2026-06-01T00:00:00.000Z', autoResolved: true })));
    for (let i = 0; i < 25; i++) bet({ marketId: `new${i}` });
    for (let day = 0; day < 3; day++) await look(raw(['0.995', '0.005']), NOW + day * 86_400_000);
    expect(getJournalEntries().filter((e) => e.resolved)).toEqual([]);
  });

  it('a bet last tried in the future, by a clock that was wrong, does not wait behind all others', async () => {
    for (let i = 0; i < 25; i++) bet({ marketId: `m${i}` });
    const wrong = NOW + 365 * 86_400_000;
    store.pm_kelly_journal = JSON.stringify(getJournalEntries().map((e) => (e.marketId === 'm7'
      ? { ...e, lookupFailedAt: wrong } : { ...e, lookupFailedAt: NOW - 2 * 86_400_000 })));
    const asked = [];
    await autoResolveJournal(async (id) => { asked.push(id); return null; }, { now: NOW, delayMs: 0 });
    expect(asked[0]).toBe('m7');
  });

  it('an entry that cannot be told apart, or that does not say which side was bet, gets no result', async () => {
    store.pm_kelly_journal = JSON.stringify([{ marketId: 'a', side: 'YES' }, { marketId: 'b', side: 'NO' }, { id: 'x', marketId: 'c' }]);
    const before = store.pm_kelly_journal;
    await look(raw(['1', '0']));
    expect(store.pm_kelly_journal).toBe(before);
  });

  it('a result corrected later keeps saying which result it is', async () => {
    bet();
    await look(raw(['1', '0']));
    correctJournal(getJournalEntries(), outcomeOf(raw(['0', '1'])));
    expect(getJournalEntries()[0]).toMatchObject({ outcome: 'LOSS', result: 'NO' });
  });
});
