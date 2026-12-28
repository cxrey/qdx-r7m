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
import { broken, given, proved, tested, TICKS, SLIDER, FEE_SCHEDULES, rng } from '../helpers/invariant';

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

  // KEL-05's first assertion required the average-cost formula, which is wrong when shares cost
  // different prices. These two replace it (see INVARIANTS.md). Nothing in the search below comes
  // from the app: it has its own fee formula, and buys from the offers itself.
  const feeOf = (price, fee) => (fee?.enabled ? fee.feeRate * (price * (1 - price)) ** fee.exponent : 0);
  const buy = (offers, dollars) => {
    let left = dollars;
    let shares = 0;
    for (const o of offers) {
      const spend = Math.min(left, o.cost * o.size);
      shares += spend / o.cost;
      left -= spend;
    }
    return shares;
  };
  /**
   * The best bet out of every size on a grid, then on ever finer grids around the best one.
   * Growth has a single peak, because each offer costs more than the last.
   */
  const search = (p, offers, bankroll) => {
    const growth = (bet) => p * Math.log(bankroll - bet + buy(offers, bet)) + (1 - p) * Math.log(bankroll - bet);
    const most = Math.min(bankroll * (1 - 1e-9), offers.reduce((sum, o) => sum + o.cost * o.size, 0));
    let best = 0;
    let top = growth(0);
    let step = most / 400;
    for (let from = 0, to = most; step > bankroll * 1e-8; step /= 20) {
      for (let bet = from; bet <= to + step / 2; bet += step) {
        const g = growth(Math.min(bet, most));
        if (g > top) { top = g; best = Math.min(bet, most); }
      }
      from = Math.max(0, best - step);
      to = Math.min(most, best + step);
    }
    // When the estimate equals the cost, every size grows alike but for rounding: that is no bet
    if (top - growth(0) < 1e-13) best = 0;
    return { best, top, growth, most };
  };
  /** 3,000 books of 1-8 offers a side, most of them thin, with an estimate, a fee schedule and a bankroll. */
  function* cases(seed) {
    const r = rng(seed);
    for (let i = 0; i < 3000; i++) {
      const tick = r() < 0.5 ? 0.01 : 0.001;
      const mid = 0.05 + r() * 0.9;
      const levels = (dir) => {
        let price = Math.round(mid / tick) * tick;
        return Array.from({ length: 1 + Math.floor(r() * 8) }, () => {
          price += dir * tick * (1 + Math.floor(r() ** 3 * 0.3 / tick));
          return { price: Number(price.toFixed(3)), size: Number((10 ** (r() * 5)).toFixed(2)) };
        }).filter((l) => l.price > 0 && l.price < 1);
      };
      const book = { bids: levels(-1), asks: levels(1) };
      const side = r() < 0.5 ? 'YES' : 'NO';
      const bookSide = r() < 0.5 ? 'YES' : 'NO';
      const fee = FEE_SCHEDULES[Math.floor(r() * FEE_SCHEDULES.length)];
      const offers = (side === bookSide ? book.asks : book.bids.map((b) => ({ price: 1 - b.price, size: b.size })))
        .map((l) => ({ size: l.size, cost: l.price + feeOf(l.price, fee) }));
      const quoted = side === bookSide ? mid : 1 - mid; // of the side being bought, inside the spread
      const p = Math.min(0.99, Math.max(0.01, Math.round((quoted + (r() - 0.25) * 0.5) * 200) / 200));
      const bankroll = Math.round(10 ** (2 + r() * 3));
      const maxFraction = [0.05, 0.1, 0.25, 0.4, 0.5][Math.floor(r() * 5)];
      const args = { estProb: side === 'YES' ? p : 1 - p, side, marketPrice: quoted, feeParams: fee, bankroll, maxFraction, book, bookSide };
      yield { p, offers, bankroll, maxFraction, args };
    }
  }

  tested('KEL-05', 'the full bet is the one an independent brute-force search finds for expected log growth, fees included (3,000 random books)', () => {
    const bad = [];
    const seen = { none: 0, everyOffer: 0, severalPrices: 0, withFees: 0 };
    for (const { p, offers, bankroll, args } of cases(105)) {
      const { fullDollars } = calculateKellyAtExecution(args);
      const { best, top, growth, most } = search(p, offers, bankroll);
      // The same size to within a cent (or a millionth of the bankroll), and no size grows faster
      const sameSize = Math.abs(fullDollars - best) <= Math.max(0.01, bankroll * 1e-6);
      if (!sameSize || growth(Math.min(fullDollars, most)) < top - 1e-12 || (best === 0) !== (fullDollars < 1e-6)) bad.push({ args, fullDollars, best });
      if (best === 0) seen.none++;
      else if (best > most - 0.01) seen.everyOffer++;
      else if (best > offers[0].cost * offers[0].size) seen.severalPrices++;
      if (best > 0 && feeOf(0.5, args.feeParams) > 0) seen.withFees++;
    }
    given(Object.values(seen).every((n) => n > 200), `every kind of case is covered: ${JSON.stringify(seen)}`);
    expect(bad.slice(0, 3)).toEqual([]);
  });

  tested('KEL-05', 'the reduced bet is the full bet times the fraction, within the shares on offer, the bankroll and the exposure limit (3,000 random books)', () => {
    // $10,000, estimate 75%, 25 shares at 40c then plenty at 74c: the best full bet is $376, and a quarter of it is $94
    const thin = { bids: [{ price: 0.38, size: 1000 }], asks: [{ price: 0.4, size: 25 }, { price: 0.74, size: 100000 }] };
    const example = calculateKellyAtExecution({ estProb: 0.75, side: 'YES', marketPrice: 0.39, bankroll: 10000, maxFraction: 0.5, book: thin });
    expect({ full: Math.round(example.fullDollars), fraction: example.kelly.fractionMultiplier, bet: Math.round(example.kelly.fractionalKelly * 10000) })
      .toEqual({ full: 376, fraction: 0.25, bet: 94 });

    const bad = [];
    const seen = { quarter: 0, eighth: 0, yours: 0, none: 0, limited: 0 };
    const r = rng(106);
    for (const { p, offers, bankroll, maxFraction, args } of cases(107)) {
      const { kelly, quote } = calculateKellyAtExecution(args);
      const bet = kelly.noEdge ? 0 : kelly.fractionalKelly * bankroll;
      const { best, most } = search(p, offers, bankroll);
      const cheapestEdge = offers.length > 0 ? (p - offers[0].cost) * 100 : -100;
      const edge = best > 0 ? (p - best / buy(offers, best)) * 100 : 0;
      // On a boundary between two fractions, rounding decides which one applies
      if (Math.abs(cheapestEdge - 0.5) < 1e-6 || [2, 10].some((x) => Math.abs(edge - x) < 1e-4) || Math.abs(Math.abs(p - 0.5) - 0.2) < 1e-6) continue;

      const strongest = edge >= 10 && Math.abs(p - 0.5) > 0.2 ? 0.5 : edge >= 2 ? 0.25 : 0.125;
      const expected = cheapestEdge < 0.5 ? 0 : best * Math.min(maxFraction, strongest);
      if (Math.abs(bet - expected) > Math.max(0.01, bankroll * 1e-6)) bad.push(['size', args, bet, expected]);
      if (bet > most + 1e-9 || bet > bankroll) bad.push(['more than on offer or than the bankroll', args, bet]);
      // The cost it is quoted at is what that bet really pays
      if (bet > 0 && Math.abs(quote.cost - bet / buy(offers, bet)) > 1e-9) bad.push(['cost', args, quote.cost]);

      const settings = { bankroll, maxPositionPct: 100, maxTotalExposure: r() * 40, minPracticalBet: 0, correlationPenalty: false };
      const held = r() * bankroll * 0.4;
      const portfolio = r() < 0.5 ? null : { hasPortfolio: true, summary: { totalValue: held } };
      const room = Math.max(0, bankroll * settings.maxTotalExposure / 100 - (portfolio ? held : 0));
      const { adjustedDollars } = applyPortfolioConstraints(bet, { id: 'm' }, portfolio, settings, args.side);
      if (Math.abs(adjustedDollars - Math.min(bet, room)) > 1e-9) bad.push(['exposure', adjustedDollars, bet, room]);

      if (bet === 0) seen.none++;
      else if (maxFraction <= strongest) seen.yours++;
      else seen[strongest === 0.25 ? 'quarter' : 'eighth']++;
      if (bet > room) seen.limited++;
    }
    given(Object.values(seen).every((n) => n > 50), `every kind of case is covered: ${JSON.stringify(seen)}`);
    expect(bad.slice(0, 3)).toEqual([]);
  });

  tested('KEL-06', '"no edge" means no size has an edge', () => {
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
