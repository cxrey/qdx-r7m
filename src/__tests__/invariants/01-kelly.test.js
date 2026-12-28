import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  calculateKelly, calculateKellyAtExecution, calculateMultiOutcomeKelly, calculateSensitivityTable,
  calculateReEvalTrigger, applyPortfolioConstraints, getKellySettings, getJournalEntries,
  saveJournalEntry, resolveJournalEntry, computeCalibrationMetrics, autoResolveJournal,
  updateMarkouts, outcomeFromSettledMarket, MAX_KELLY_FRACTION,
} from '../../KellyEngine';
import { allInCost } from '../../executionCost';
import * as cfg from '../../engineConfig';
import { setupLocalStorageMock } from '../helpers/mockLocalStorage';
import { broken, proved, tested, TICKS, SLIDER, FEE_SCHEDULES, rng } from '../helpers/invariant';

const JOURNAL = 'pm_kelly_journal';
const SETTINGS = 'pm_kelly_settings';
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-28T12:00:00Z');

let ls;
beforeEach(() => {
  ls = setupLocalStorageMock();
  vi.stubGlobal('localStorage', ls.mock);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const settledYes = { closed: true, outcomePrices: '["1","0"]' };

describe('Kelly sizing', () => {
  proved('KEL-01', 'a sized bet always has p above cost, 0 < fraction <= 0.5, and finite non-negative growth (all slider values x all ticks x all fee schedules x both sides)', () => {
    const bad = [];
    for (const fee of FEE_SCHEDULES) for (const side of ['YES', 'NO']) for (const price of TICKS) for (const est of SLIDER) {
      const k = calculateKelly(est, price, side, fee);
      const p = side === 'YES' ? est : 1 - est;
      if (!k.valid) bad.push(['invalid', est, price, side]);
      else if (k.noEdge) { if (k.fullKelly !== 0) bad.push(['noEdge with size', est, price, side]); }
      else if (!(p > k.cost && k.fractionalKelly > 0 && k.fractionalKelly <= MAX_KELLY_FRACTION
        && Number.isFinite(k.growthRate) && k.growthRate >= 0)) bad.push(['bad size', est, price, side, k.fractionalKelly, k.growthRate]);
      if (bad.length > 5) break;
    }
    expect(bad).toEqual([]);
  });

  proved('KEL-02', 'a NO bet at P(YES)=x sizes the same as a YES bet at P(YES)=1-x (all slider values x all ticks)', () => {
    const bad = [];
    for (const price of TICKS) for (const est of SLIDER) {
      const no = calculateKelly(est, price, 'NO');
      const yes = calculateKelly(1 - est, price, 'YES');
      if (Boolean(no.noEdge) !== Boolean(yes.noEdge) || Math.abs((no.fullKelly ?? 0) - (yes.fullKelly ?? 0)) > 1e-9) bad.push([est, price]);
    }
    expect(bad).toEqual([]);
  });

  broken('KEL-03', 'an estimate or price that is not a number is rejected', () => {
    expect(calculateKelly(NaN, 0.5).valid).toBe(false);
    expect(calculateKelly(0.6, undefined).valid).toBe(false);
  });

  broken('KEL-04', 'side is YES or NO, and anything else is rejected rather than sized as NO', () => {
    // 80% YES at 40c is a strong YES bet. Lower-case "yes" is silently sized as NO.
    const k = calculateKelly(0.8, 0.4, 'yes');
    expect(k.valid === false || k.fullKelly > 0).toBe(true);
  });

  broken('KEL-05', 'the size returned at execution can be filled at the cost it was sized with', () => {
    // $10 on offer at 40c, then a deep level at 74c. Your estimate is 75%.
    const book = { bids: [{ price: 0.38, size: 1000 }], asks: [{ price: 0.4, size: 25 }, { price: 0.74, size: 100000 }] };
    const bankroll = 10000;
    const { kelly, quote } = calculateKellyAtExecution({
      estProb: 0.75, side: 'YES', marketPrice: 0.39, bankroll, maxFraction: 0.5, book,
    });
    const dollars = kelly.fractionalKelly * bankroll;
    const real = allInCost({ side: 'YES', dollars, price: 0.39, book });
    const sizeAtRealCost = (calculateKelly(0.75, 0.39, 'YES', null, { cost: real.cost, maxFraction: 0.5 }).fractionalKelly ?? 0) * bankroll;
    expect({ sizedAt: quote.cost.toFixed(2), dollars: Math.round(dollars) })
      .toEqual({ sizedAt: real.cost.toFixed(2), dollars: Math.round(sizeAtRealCost) });
  });

  broken('KEL-06', '"no edge" means no size has an edge', () => {
    // 125 shares at 40c is a 20-point edge on a 60% estimate, but the loop only tries the large size.
    const book = { bids: [{ price: 0.38, size: 1000 }], asks: [{ price: 0.4, size: 125 }, { price: 0.75, size: 100000 }] };
    const { kelly } = calculateKellyAtExecution({ estProb: 0.6, side: 'YES', marketPrice: 0.39, bankroll: 10000, maxFraction: 0.5, book });
    const small = calculateKelly(0.6, 0.39, 'YES', null, { cost: allInCost({ side: 'YES', dollars: 50, price: 0.39, book }).cost });
    expect(small.noEdge).toBe(false);
    expect(kelly.noEdge).toBe(false);
  });

  broken('KEL-07', 'the sensitivity table includes your own estimate for every slider value', () => {
    const missing = SLIDER.filter((p) => !calculateSensitivityTable(0.5, p, 'YES', getKellySettings()).some((r) => r.isCenter));
    expect(missing).toEqual([]);
  });

  broken('KEL-08', 'later time milestones fall on later dates', () => {
    // With 100 days left, "75% of time elapsed" is 75 days away, not 25.
    const days = calculateReEvalTrigger(0.5, 0.6, 100).triggers.filter((t) => t.type === 'TIME').map((t) => t.daysFromNow);
    expect(days).toEqual([50, 75, 90]);
  });

  tested('KEL-09', 'default settings match the constants documented in engineConfig', () => {
    const s = getKellySettings();
    expect([s.bankroll, s.maxPositionPct, s.defaultFraction])
      .toEqual([cfg.KELLY_DEFAULT_BANKROLL, cfg.KELLY_DEFAULT_MAX_POSITION_PCT, cfg.KELLY_DEFAULT_FRACTION]);
  });
});

describe('Multi-outcome sizing', () => {
  broken('KEL-10', 'the outcomes passed in are the complete set (a partial set must not create an edge)', () => {
    // Two of ten candidates, both estimated exactly at the market price: no edge exists.
    const r = calculateMultiOutcomeKelly([
      { name: 'A', estProb: 0.2, marketPrice: 0.2 },
      { name: 'B', estProb: 0.1, marketPrice: 0.1 },
    ]);
    expect(r.totalAllocation).toBe(0);
  });

  tested('KEL-11', 'total allocation never exceeds 80% (20,000 random events)', () => {
    const r = rng(11);
    let worst = 0;
    for (let i = 0; i < 20000; i++) {
      const outcomes = Array.from({ length: 2 + Math.floor(r() * 12) }, (_, j) => ({ name: `o${j}`, estProb: 0.01 + r() * 0.98, marketPrice: 0.01 + r() * 0.98 }));
      worst = Math.max(worst, calculateMultiOutcomeKelly(outcomes).totalAllocation);
    }
    expect(worst).toBeLessThanOrEqual(cfg.MULTI_OUTCOME_ALLOCATION_CAP + 1e-9);
  });
});

describe('Portfolio limits', () => {
  const settings = { bankroll: 1000, maxPositionPct: 20, maxTotalExposure: 80, minPracticalBet: 5, correlationPenalty: true };

  tested('KEL-12', 'the adjusted size never exceeds the raw size, the position cap or the remaining exposure (50,000 random cases)', () => {
    const r = rng(12);
    const bad = [];
    for (let i = 0; i < 50000; i++) {
      const s = { ...settings, bankroll: r() * 5000, maxPositionPct: r() * 100, maxTotalExposure: r() * 100 };
      const totalValue = r() * 6000;
      const raw = r() * 3000;
      const portfolio = { hasPortfolio: true, summary: { totalValue }, screenTrade: () => ({ maxCorrelation: r() }) };
      const out = applyPortfolioConstraints(raw, {}, portfolio, s, 'YES').adjustedDollars;
      const cap = Math.min(raw, s.bankroll * s.maxPositionPct / 100, Math.max(0, s.bankroll * s.maxTotalExposure / 100 - totalValue));
      if (!(out >= 0 && out <= cap + 1e-9)) bad.push([raw, cap, out]);
    }
    expect(bad).toEqual([]);
  });

  broken('KEL-13', '"Max Position" limits the position, including shares already held in this market', () => {
    // Holding 400 YES shares at 50c is $200, already the full 20% of a $1,000 bankroll.
    const portfolio = {
      hasPortfolio: true, summary: { totalValue: 200 },
      screenTrade: () => ({ alreadyHeld: { yes: 400, no: 0 }, maxCorrelation: 0 }),
    };
    const { adjustedDollars } = applyPortfolioConstraints(200, { yesPrice: 0.5 }, portfolio, settings, 'YES');
    expect(200 + adjustedDollars).toBeLessThanOrEqual(200);
  });
});

describe('Settings and journal storage', () => {
  broken('KEL-14', 'stored settings are numbers (a stored null must fall back to the default)', () => {
    ls.store[SETTINGS] = JSON.stringify({ bankroll: null });
    expect(getKellySettings().bankroll).toBe(1000);
  });

  broken('KEL-15', 'the stored journal is always an array', () => {
    ls.store[JOURNAL] = '{}';
    expect(Array.isArray(getJournalEntries())).toBe(true);
  });

  broken('KEL-16', 'saving an entry never destroys a journal that could not be parsed', () => {
    const damaged = `${JSON.stringify([{ id: 'a' }, { id: 'b' }]).slice(0, -1)}`;
    ls.store[JOURNAL] = damaged;
    saveJournalEntry({ marketId: 'm', side: 'YES', estProb: 0.6, marketPrice: 0.5 });
    expect(Object.values(ls.store).some((v) => v.includes('"id":"a"'))).toBe(true);
  });

  broken('KEL-17', 'an open journal entry stays until it is resolved or deleted', () => {
    const first = saveJournalEntry({ marketId: 'first', side: 'YES', estProb: 0.6, marketPrice: 0.5 });
    for (let i = 0; i < 200; i++) saveJournalEntry({ marketId: `m${i}`, side: 'YES', estProb: 0.6, marketPrice: 0.5 });
    expect(getJournalEntries().some((e) => e.id === first.id)).toBe(true);
  });

  tested('KEL-18', 'an entry saved while auto-resolution is waiting on the network is kept', async () => {
    const a = saveJournalEntry({ marketId: 'a', side: 'YES', estProb: 0.6, marketPrice: 0.5 });
    let b;
    await autoResolveJournal(async () => { b = saveJournalEntry({ marketId: 'b', side: 'NO', estProb: 0.4, marketPrice: 0.5 }); return settledYes; }, { delayMs: 0, now: NOW });
    const byId = Object.fromEntries(getJournalEntries().map((e) => [e.id, e]));
    expect(byId[a.id].outcome).toBe('WIN');
    expect(byId[b.id].resolved).toBe(false);
  });

  broken('KEL-19', 'auto-resolution never overwrites an outcome the user entered while it was running', async () => {
    const e = saveJournalEntry({ marketId: 'a', side: 'YES', estProb: 0.6, marketPrice: 0.5 });
    await autoResolveJournal(async () => { resolveJournalEntry(e.id, 'SCRATCH'); return settledYes; }, { delayMs: 0, now: NOW });
    expect(getJournalEntries()[0].outcome).toBe('SCRATCH');
  });

  broken('KEL-20', 'every due entry is eventually looked up, even if 20 newer ones always fail', async () => {
    saveJournalEntry({ marketId: 'old', side: 'YES', estProb: 0.6, marketPrice: 0.5 });
    for (let i = 0; i < 20; i++) saveJournalEntry({ marketId: `gone${i}`, side: 'YES', estProb: 0.6, marketPrice: 0.5 });
    const asked = new Set();
    for (let run = 0; run < 25; run++) {
      await autoResolveJournal(async (id) => { asked.add(id); return id === 'old' ? settledYes : null; }, { delayMs: 0, now: NOW + run * DAY });
    }
    expect(asked.has('old')).toBe(true);
  });

  broken('KEL-21', 'the clock never moves backwards (a check stamped in the future must not block later checks)', async () => {
    ls.store[JOURNAL] = JSON.stringify([{ id: 'j', marketId: 'm', side: 'YES', resolved: false, resolutionCheckedAt: NOW + 365 * DAY }]);
    expect(await autoResolveJournal(async () => settledYes, { delayMs: 0, now: NOW })).toBe(1);
  });

  broken('KEL-22', 'price history arrives oldest first', async () => {
    ls.store[JOURNAL] = JSON.stringify([{ id: 'j', side: 'YES', yesTokenId: 'y', marketPrice: 0.5, createdAt: new Date(NOW - 2 * DAY).toISOString() }]);
    const at = (NOW - DAY) / 1000;
    await updateMarkouts(async () => ({ history: [{ t: at - 60, p: 0.6 }, { t: at - 7200, p: 0.4 }] }), { now: NOW, delayMs: 0 });
    expect(getJournalEntries()[0].markout1d).toBeCloseTo(10, 6);
  });

  broken('KEL-23', 'outcome 0 of a market is YES', () => {
    const raw = { closed: true, outcomes: '["No","Yes"]', outcomePrices: '["0","1"]' }; // Yes won
    expect(outcomeFromSettledMarket({ side: 'YES' }, raw)).toBe('WIN');
  });
});

describe('Calibration', () => {
  proved('KEL-24', 'every YES-side slider estimate lands in exactly one bucket, the one that contains it (all 197 slider values)', () => {
    const bad = SLIDER.filter((p, i) => {
      const { buckets } = computeCalibrationMetrics([{ resolved: true, outcome: 'WIN', side: 'YES', estProb: p }]);
      const want = Math.floor((1 + i * 0.5) / 10) * 10;
      return buckets.length !== 1 || buckets[0].range !== `${want}-${want + 10}%`;
    });
    expect(bad).toEqual([]);
  });

  broken('KEL-25', 'the same P(YES) lands in the same bucket whether it was entered on the YES or the NO slider', () => {
    const bucket = (p) => computeCalibrationMetrics([{ resolved: true, outcome: 'WIN', side: 'YES', estProb: p }]).buckets[0].range;
    // KellyCalculator stores 1 - sideProb for a NO bet
    const differ = [10, 20, 30, 40, 50, 60, 70, 80, 90].filter((pct) => bucket(pct / 100) !== bucket(1 - (100 - pct) / 100));
    expect(differ).toEqual([]);
  });
});
