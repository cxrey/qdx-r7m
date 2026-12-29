/** The interval of My Estimates stays valid however often it is looked at. */
import { describe, it, expect } from 'vitest';
import { confidenceSequence } from '../confidenceSequence';
import { rng } from './helpers/invariant';

/** One market estimated at p while the price said q, as a group of its own. */
const group = (p, q, yes) => {
  const [ifYes, ifNo] = [(p - 1) ** 2 - (q - 1) ** 2, p * p - q * q];
  return { value: yes ? ifYes : ifNo, min: Math.min(ifYes, ifNo), max: Math.max(ifYes, ifNo) };
};
const expected = (p, q, chance) => (p - q) * (p + q - 2 * chance);
const add = (seq, { value, min, max }) => seq.add({ low: value, high: value, min, max });
const clamp = (p) => Math.min(0.99, Math.max(0.01, p));

describe('no real advantage, looked at after every new group up to 1,000', () => {
  // Each returns [my estimate, market price]. The truth lies exactly between them, so neither is better.
  const SETUPS = {
    'near 50¢, 5 points apart': () => [0.55, 0.5],
    'near 50¢, 10 points apart': (r) => (r() < 0.5 ? [0.6, 0.5] : [0.4, 0.5]),
    'longshots': (r) => { const q = 0.02 + 0.08 * r(); return [q * 0.4, q]; },
    'favourites': (r) => { const q = 0.85 + 0.12 * r(); return [0.99, q]; },
    'every price and distance': (r) => { const q = 0.03 + 0.94 * r(); return [clamp(q + (r() - 0.5) * 0.6), q]; },
    'bolder after every win': (r, last) => [last < 0 ? 0.85 : 0.52, 0.5],
  };
  it.each(Object.entries(SETUPS))('%s: a false verdict ever appears in fewer than 5%% of histories', (_, setup) => {
    const r = rng(2026); let wrong = 0; const histories = 600;
    for (let h = 0; h < histories; h++) {
      const seq = confidenceSequence(); let last = 0;
      for (let g = 0; g < 1000; g++) {
        const [p, q] = setup(r, last); const x = group(p, q, r() < (p + q) / 2);
        add(seq, x); last = x.value;
        if (seq.leavesOutZero()) { wrong++; break; }
      }
    }
    expect(wrong / histories).toBeLessThan(0.05);
  });

  it('holds when I am better at some times and worse at others, with no advantage overall', () => {
    const r = rng(7); let wrong = 0; const histories = 600;
    for (let h = 0; h < histories; h++) {
      const seq = confidenceSequence();
      for (let g = 0; g < 1000; g++) { const p = g % 2 ? 0.6 : 0.4; add(seq, group(p, 0.5, r() < (Math.floor(g / 2) % 2 ? p : 0.5))); if (seq.leavesOutZero() === 1) { wrong++; break; } }
    }
    expect(wrong / histories).toBeLessThan(0.05); // "the market was better" is never true here
  });
});

describe('the interval', () => {
  it('covers the true average at every one of 300 looks in at least 95% of histories, whoever is right', () => {
    const r = rng(5);
    for (const weight of [0, 0.5, 1, 2]) { // 0: the market is right, 1: I am, 2: I should have gone further
      let missed = 0; const histories = 150;
      for (let h = 0; h < histories; h++) {
        const seq = confidenceSequence(); let truth = 0; let bad = false;
        for (let g = 1; g <= 300; g++) {
          const q = 0.05 + 0.9 * r(); const p = clamp(q + (r() - 0.5) * 0.3); const chance = clamp(q + weight * (p - q));
          truth += expected(p, q, chance); add(seq, group(p, q, r() < chance));
          if (g % 3 === 0 && !bad) { const { low, high } = seq.interval(); bad = truth / g < low - 1e-12 || truth / g > high + 1e-12; }
        }
        if (bad) missed++;
      }
      expect(missed / histories).toBeLessThan(0.05);
    }
  });

  it('agrees with the verdict, holds the average so far, and stays within what was possible', () => {
    const r = rng(9);
    for (let h = 0; h < 60; h++) {
      const seq = confidenceSequence(); let [sum, min, max] = [0, 0, 0];
      for (let g = 1; g <= 60; g++) {
        const q = clamp(r()); const p = clamp(q + (r() - 0.5)); const x = group(p, q, r() < (h % 3 === 0 ? p : q));
        add(seq, x); sum += x.value; min += x.min; max += x.max;
        const { low, high } = seq.interval();
        expect(low).toBeLessThanOrEqual(sum / g + 1e-12); expect(high).toBeGreaterThanOrEqual(sum / g - 1e-12);
        expect(low).toBeGreaterThanOrEqual(min / g - 1e-12); expect(high).toBeLessThanOrEqual(max / g + 1e-12);
        expect(seq.leavesOutZero()).toBe(low > 0 ? 1 : high < 0 ? -1 : 0);
      }
    }
  });

  it('has nothing to say without groups, and is exactly zero without disagreement', () => {
    const seq = confidenceSequence(); expect(seq.interval()).toBeNull(); expect(seq.leavesOutZero()).toBe(0);
    for (let i = 0; i < 50; i++) add(seq, group(0.3, 0.3, i % 2));
    expect(seq.interval()).toEqual({ low: 0, high: 0 }); expect(seq.leavesOutZero()).toBe(0);
  });

  it('an unknown value widens the interval to every value it can still take', () => {
    const r = rng(4);
    for (let h = 0; h < 40; h++) {
      const [a, yes, no] = [confidenceSequence(), confidenceSequence(), confidenceSequence()];
      for (let g = 0; g < 80; g++) { const x = group(0.7, 0.5, r() < 0.7); for (const s of [a, yes, no]) add(s, x); }
      const x = group(0.8, 0.4, true); add(yes, x); add(no, group(0.8, 0.4, false)); a.add({ low: x.min, high: x.max, min: x.min, max: x.max });
      const [i, y, n] = [a, yes, no].map((s) => s.interval());
      expect(i.low).toBeCloseTo(Math.min(y.low, n.low), 10); expect(i.high).toBeCloseTo(Math.max(y.high, n.high), 10);
    }
  });

  it('detects a true advantage: 10 points near 50¢ within 2,000 groups nearly always', () => {
    const r = rng(12); let found = 0;
    for (let h = 0; h < 200; h++) {
      const seq = confidenceSequence();
      for (let g = 0; g < 2000 && seq.leavesOutZero() !== -1; g++) add(seq, group(0.6, 0.5, r() < 0.6));
      if (seq.leavesOutZero() === -1) found++;
    }
    expect(found).toBeGreaterThan(180);
  });
});
