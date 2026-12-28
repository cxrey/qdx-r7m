// @vitest-environment jsdom
/**
 * Invariant audit, module 10: analysis engines and their cards. See INVARIANTS.md.
 */
import { createElement as h } from 'react';
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { proved, tested, broken, given, TICKS, rng } from '../helpers/invariant';
import { calculateTheta, projectDecayCurve, analyzeTheta } from '../../ThetaEngine';
import { calculateCompoundProbability, analyzeConjunction } from '../../ConjunctionEngine';
import { analyzeResolution, analyzeTemporalStructure, calculateStrictnessScore } from '../../ResolutionAnalyzer';
import { computeBaseRates, analyzeBaseRate, getBaseRates } from '../../BaseRateEngine';
import { calculateMispricingZone, interpolateEfficiency } from '../../VolumeEfficiencyEngine';
import ThetaCard from '../../components/ThetaCard';
import ConjunctionCard from '../../components/ConjunctionCard';

vi.mock('recharts', () => Object.fromEntries(['AreaChart', 'Area', 'XAxis', 'YAxis', 'Tooltip', 'ResponsiveContainer', 'ReferenceLine', 'CartesianGrid'].map((n) => [n, () => null])));

const STRUCTURES = ['STANDARD', 'CUMULATIVE', 'TOUCH_CUMULATIVE'];
const CARD_PRICES = TICKS.filter((p) => p >= 0.02 && p <= 0.95);

beforeEach(() => {
  localStorage.clear();
  for (const m of ['log', 'warn', 'error', 'debug', 'info']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('module 10: time decay', () => {
  tested('ANA-01', 'time passing never raises Yes, for all 0.001 ticks, 1 to 400 days and all structures', () => {
    let bad = 0;
    for (const p of CARD_PRICES) for (let d = 1; d <= 400; d += d < 30 ? 1 : 10) for (const s of STRUCTURES) {
      const t = calculateTheta(p, d, s);
      if (!(t.dailyYesTheta <= 1e-12 && t.dailyNoTheta === -t.dailyYesTheta && p + t.dailyYesTheta >= -1e-9)) bad++;
    }
    expect(bad).toBe(0);
  });

  broken('ANA-02', 'the price projected for today is today\'s price', () => {
    const [today] = projectDecayCurve(0.6, 1, 'STANDARD', [0]);
    expect(today.projectedYes).toBeCloseTo(0.6, 3);
  });

  broken('ANA-03', 'a week of decay is never more than the whole Yes price', () => {
    const theta = analyzeTheta({ yesPrice: 0.5, daysLeft: 2, question: 'Q?', description: '' });
    const { container } = render(h(ThetaCard, { theta, market: { yesPrice: 0.5, daysLeft: 2 } }));
    const weekly = parseFloat(container.textContent.match(/Weekly Θ([+-]?[\d.]+)¢/)[1]);
    expect(weekly).toBeLessThanOrEqual(50);
  });

  broken('ANA-04', 'the badge and the figures agree on which way Yes moves', () => {
    const theta = analyzeTheta({ yesPrice: 0.5, daysLeft: 30, question: 'Ceasefire for consecutive days without any strike?', description: '' });
    given(theta.structureType === 'CUMULATIVE' && theta.dailyYesTheta < 0, 'the engine says Yes decays');
    const { container } = render(h(ThetaCard, { theta, market: { yesPrice: 0.5, daysLeft: 30 } }));
    expect(container.textContent).not.toContain('Yes Builds');
  });

  broken('ANA-05', 'the daily decay figure matches the first day of the projected curve', () => {
    const theta = calculateTheta(0.5, 10, 'STANDARD', 'DAILY_CLOSE');
    const [d0, d1] = projectDecayCurve(0.5, 10, 'STANDARD', [0, 1]);
    expect(theta.dailyYesTheta).toBeCloseTo(d1.projectedYes - d0.projectedYes, 3);
  });
});

describe('module 10: several conditions', () => {
  tested('ANA-06', '"all" is never likelier than its least likely part, "any" never less likely than its likeliest (20,000 random cases)', () => {
    const r = rng(10); let bad = 0;
    for (let i = 0; i < 20000; i++) {
      const ps = Array.from({ length: 2 + Math.floor(r() * 6) }, () => 0.01 + r() * 0.98); const rho = r();
      if (calculateCompoundProbability('ALL_OF', ps, rho) > Math.min(...ps) + 1e-12) bad++;
      if (calculateCompoundProbability('ANY_OF', ps, rho) < Math.max(...ps) - 1e-12) bad++;
    }
    expect(bad).toBe(0);
  });

  broken('ANA-07', 'needing more of the conditions is never more likely', () => {
    const ps = [0.1, 0.5, 0.9]; // the card allows any correlation from 0 to 1
    const [one, two, three] = [1, 2, 3].map((k) => calculateCompoundProbability('K_OF_N', ps, 1, k));
    expect(one >= two && two >= three).toBe(true);
  });

  broken('ANA-08', 'the "fair" chance per condition gives back the market price (within 3 points)', () => {
    const yesPrice = 0.5;
    const c = analyzeConjunction({ question: 'Will A happen followed by B?', description: '', yesPrice, resolutionAnalysis: null });
    given(c.type === 'SEQUENTIAL', 'the text is read as a sequence');
    const back = calculateCompoundProbability(c.type, Array(c.conditionCount).fill(c.impliedIndividualProb), 0.3, c.requiredCount);
    expect(Math.abs(back - yesPrice)).toBeLessThan(0.03);
  });

  broken('ANA-09', 'the sensitivity table uses the correlation it is labelled with', () => {
    const conjunction = analyzeConjunction({ question: 'Q?', description: 'Requires all of the following:\n1. Alpha happens\n2. Beta happens\n3. Gamma happens', yesPrice: 0.3 });
    given(conjunction.type === 'ALL_OF' && conjunction.conditionCount === 3, 'three conditions are found');
    const { container } = render(h(ConjunctionCard, { market: { yesPrice: 0.3 }, conjunction }));
    const sliders = container.querySelectorAll('input[type="range"]');
    fireEvent.change(sliders[sliders.length - 1], { target: { value: '100' } });
    given(container.textContent.includes('ρ=1.0'), 'the label shows the new correlation');
    // Fully correlated: each 50% condition gives 50% overall.
    expect(container.textContent).toMatch(/50%50(\.0)?%/);
  });

  broken('ANA-10', 'a market has few enough conditions to show a slider for each', () => {
    const c = analyzeConjunction({ question: 'House majority?', description: 'Resolves YES if the party wins at least 218 of 435 House seats.', yesPrice: 0.5 });
    expect(c.conditionCount).toBeLessThanOrEqual(20);
  });
});

describe('module 10: reading the rules', () => {
  const rules = (description, over = {}) => analyzeResolution({ question: 'Q?', description, yesPrice: 0.5, endDate: '2027-06-01T00:00:00Z', ...over });

  broken('ANA-11', '"24 consecutive hours" is one day', () => {
    const r = rules('Resolves YES if the ceasefire holds for 24 consecutive hours.');
    given(r.temporal.windowLength?.unit === 'hour', 'the window is read in hours');
    expect(r.temporal.metrics.effectiveTimeWindow).toBeLessThanOrEqual(1);
  });

  broken('ANA-12', 'the deadline shown is the end of the period, not its start', () => {
    const t = analyzeTemporalStructure({ question: 'Q?', description: 'Resolves YES if it happens between January 1, 2027 and December 31, 2027.', endDate: '2027-12-31T23:59:00Z', yesPrice: 0.5 });
    given(t.windowType === 'FIXED_DEADLINE', 'the text is read as a deadline');
    expect(t.deadlineDate.getMonth()).toBe(11);
  });

  broken('ANA-13', 'a length of time in the text is a period the event must last', () => {
    const r = rules('Official results are expected within 2 weeks of the vote.');
    expect(r.isContinuous).toBe(false);
  });

  tested('ANA-14', 'the strictness score stays between 0 and 100 (20,000 random rule sets)', () => {
    const r = rng(14);
    for (let i = 0; i < 20000; i++) {
      const cs = [];
      if (r() < 0.5) cs.push({ type: 'MULTI_CONDITION', conditionCount: Math.floor(r() * 50) });
      if (r() < 0.5) cs.push({ type: 'EXCLUSIONARY', exclusions: Array(Math.floor(r() * 20)) });
      if (r() < 0.5) cs.push({ type: 'CONTINUOUS', duration: r() < 0.5 ? null : { value: Math.floor(r() * 1000), unit: ['day', 'week', 'month', 'hour'][Math.floor(r() * 4)] } });
      for (const t of ['CONSENSUS_BASED', 'TOUCH', 'DATA_DRIVEN']) if (r() < 0.5) cs.push({ type: t });
      const { score } = calculateStrictnessScore(cs, r());
      expect(score >= 0 && score <= 100).toBe(true);
    }
  });
});

describe('module 10: base rates and volume', () => {
  const resolved = (i, over = {}) => ({ id: String(i), question: `Will Bitcoin do ${i}?`, resolutionSource: 'x', createdAt: '2026-01-01T00:00:00Z', endDate: '2026-02-15T00:00:00Z', outcomePrices: i % 4 ? '["0","1"]' : '["1","0"]', ...over });

  broken('ANA-15', 'a base rate built from an interrupted download is not kept for 24 hours', async () => {
    vi.useFakeTimers();
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => (++calls === 1
      ? new Response(JSON.stringify({ markets: Array.from({ length: 100 }, (_, i) => resolved(i)), next_cursor: 'c' }))
      : new Response('', { status: 429 }))));
    const p = getBaseRates(null);
    await vi.advanceTimersByTimeAsync(120_000);
    const rates = await p;
    given(rates.global.total === 100, '100 of 5,000 markets arrived before the rate limit');
    expect(localStorage.getItem('polymarket_base_rates_v2')).toBeNull();
  });

  broken('ANA-16', 'a closed market without a settled price is not counted as "No"', () => {
    expect(computeBaseRates([resolved(1, { outcomePrices: '["0","0"]' })]).global.total).toBe(0);
  });

  tested('ANA-17', 'a base rate stays between 0 and 1 and the gap equals price minus rate (2,000 random histories)', () => {
    const r = rng(17);
    for (let t = 0; t < 2000; t++) {
      const b = () => { const total = Math.floor(r() * 60); return { total, yesResolved: Math.floor(r() * (total + 1)) }; };
      const g = { total: 20 + Math.floor(r() * 100), yesResolved: 0 }; g.yesResolved = Math.floor(r() * (g.total + 1));
      const yesPrice = r();
      const a = analyzeBaseRate({ yesPrice, category: 'Crypto', durationDays: 45 }, { global: g, byCategory: { Crypto: b() }, byDuration: { '31-90d': b() }, byCategoryAndDuration: { 'Crypto|31-90d': b() } });
      expect(a.baseRate >= 0 && a.baseRate <= 1).toBe(true);
      expect(a.gap).toBeCloseTo(yesPrice - a.baseRate, 10);
    }
  });

  tested('ANA-18', 'more volume never means a larger expected edge ($1 to $1bn, every tick)', () => {
    let bad = 0; let prev = null;
    for (let e = 0; e <= 9; e += 0.005) {
      const now = interpolateEfficiency(10 ** e);
      if (prev && (now.maxExpectedEdge > prev.maxExpectedEdge + 1e-12 || now.fairZoneHalfWidth > prev.fairZoneHalfWidth + 1e-12)) bad++;
      prev = now;
      if (Math.round(e * 200) % 50 === 0) for (const p of TICKS) {
        const z = calculateMispricingZone(p, 10 ** e, 'Normal', 1, null);
        if (!(z.estimatedEdge >= 0 && z.estimatedEdge <= z.maxExpectedEdge && z.zoneDepth <= 1)) bad++;
      }
    }
    expect(bad).toBe(0);
  });

  proved('ANA-19', 'the base rate and FLB agreement label covers every combination of suggestion, side and confidence', async () => {
    const { getBaseRateEdgeConfidence } = await import('../../BaseRateEngine');
    for (const suggestion of [null, 'BUY_YES', 'BUY_NO']) for (const bestSide of ['YES', 'NO', null]) for (const confidence of ['HIGH', 'MEDIUM', 'LOW']) {
      const got = getBaseRateEdgeConfidence({ suggestion, confidence }, { bestSide });
      const agree = suggestion && bestSide && suggestion === `BUY_${bestSide}`;
      const clash = suggestion && bestSide && !agree;
      expect(got).toBe(agree ? (confidence === 'HIGH' ? 'VERY_HIGH' : 'HIGH') : clash ? 'CONFLICTED' : confidence);
    }
  });
});
