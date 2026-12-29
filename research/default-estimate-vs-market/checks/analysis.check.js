// The statistics must give the right answer on made-up markets where the truth is known.
import { describe, it, expect } from 'vitest';
import { accuracy, betting, bothAgree, byPrice, marketPrice, rng, verdict, weigh, BINS } from '../analysis.mjs';
import { getAdjustedProbability } from '../app.mjs';
import { halfSpread } from '../04-trades.mjs';
import { isWideQuote } from '../../../src/utils/quotePrice.js';

/** Markets whose true chance is price + k × curve. `perGroup` of them share one outcome. */
function world(k, { groups = 6000, perGroup = 1, seed = 1 } = {}) {
  const r = rng(seed), obs = [];
  for (let g = 0; g < groups; g++) {
    const h = [1, 7, 30][g % 3], p = 0.02 + 0.96 * r();
    const e = getAdjustedProbability(p), y = r() < p + k * (e - p) ? 1 : 0;
    for (let j = 0; j < perGroup; j++) obs.push({ id: `${g}-${j}`, h, p, e, y, group: `g${g}`, broad: `b${g % 50}` });
  }
  return obs;
}

describe('the repaired price (Deviation 3)', () => {
  it('leaves every quote alone that the app accepts, when the last trade was at the bid or the offer', () => {
    for (let b = 1; b < 99; b++) for (let a = b + 1; a < 100; a++) {
      if (isWideQuote(b / 100, a / 100)) continue;
      for (const last of [b / 100, a / 100]) expect(marketPrice((a + b) / 200, last).wide).toBe(false);
    }
  });
  it('replaces the midpoint of every quote the app rejects', () => {
    for (let b = 1; b < 99; b++) for (let a = b + 1; a < 100; a++) {
      if (!isWideQuote(b / 100, a / 100)) continue;
      expect(marketPrice((a + b) / 200, b / 100)).toEqual({ price: b / 100, wide: true });
    }
  });
  it('keeps the midpoint when no usable trade is known', () => {
    for (const last of [null, 0, 1, NaN]) expect(marketPrice(0.25, last)).toEqual({ price: 0.25, wide: false });
  });
  it('gives a verdict only when both readings agree', () => {
    expect(bothAgree('BEAT THE MARKET', 'BEAT THE MARKET')).toBe('BEAT THE MARKET');
    expect(bothAgree('BEAT THE MARKET', 'NOT ENOUGH DATA TO TELL')).toBe('NOT ENOUGH DATA TO TELL');
    expect(bothAgree('BEAT THE MARKET', 'DO NOT BEAT THE MARKET')).toBe('NOT ENOUGH DATA TO TELL');
  });
});

describe('verdict on made-up markets', () => {
  it('curve exactly right → beats the market', () => {
    const a = accuracy(world(1, { groups: 60000 }), { draws: 1000 });
    expect(a.k.est).toBeGreaterThan(0.75);
    expect(verdict(a, null)).toBe('BEAT THE MARKET');
  });
  it('price exactly right → does not beat the market', () => {
    const a = accuracy(world(0, { groups: 60000 }), { draws: 1000 });
    expect(Math.abs(a.k.est)).toBeLessThan(0.25);
    expect(verdict(a, null)).toBe('DO NOT BEAT THE MARKET');
  });
  it('few markets → not enough data', () => {
    expect(verdict(accuracy(world(0, { groups: 300 })), null)).toBe('NOT ENOUGH DATA TO TELL');
  });
  it('copies of the same bet do not count as extra evidence', () => {
    const one = accuracy(world(0, { groups: 2000 })), ten = accuracy(world(0, { groups: 2000, perGroup: 10 }));
    expect(ten.groups).toBe(one.groups);
    expect(ten.dBrier.hi - ten.dBrier.lo).toBeCloseTo(one.dBrier.hi - one.dBrier.lo, 8);
  });
  it('95% intervals contain the truth about 95% of the time', () => {
    let hit = 0;
    for (let s = 1; s <= 200; s++) { const a = accuracy(world(0.4, { groups: 1500, seed: s }), { draws: 400, seed: s }); if (a.k.lo <= 0.4 && a.k.hi >= 0.4) hit++; }
    expect(hit / 200).toBeGreaterThan(0.89);
    expect(hit / 200).toBeLessThan(0.99);
  });
});

describe('weights and price ranges', () => {
  it('each horizon totals 1 and each group in it is equal', () => {
    const o = [{ h: 1, group: 'a' }, { h: 1, group: 'a' }, { h: 1, group: 'b' }, { h: 7, group: 'a' }];
    expect(weigh(o)).toEqual([0.25, 0.25, 0.5, 1]);
  });
  it('an empty range of surprises still gets a real interval', () => {
    const obs = Array.from({ length: 50 }, (_, i) => ({ id: i, h: 1, p: 0.02, e: 0.01, y: 0, group: `g${i}` }));
    const [row] = byPrice(obs, BINS);
    expect(row.happened).toBe(0);
    expect(row.hi).toBeGreaterThan(0.05);
  });
});

describe('costs', () => {
  it('half-spread: buys at 52c, sells at 50c → 1c', () => {
    const t = [{ t: 0, p: 0.52, d: 1 }, { t: 60, p: 0.50, d: -1 }, { t: 120, p: 0.52, d: 1 }];
    expect(halfSpread(t).hs).toBeCloseTo(0.01, 9);
  });
  it('half-spread: no pair within 30 minutes → unknown', () => {
    expect(halfSpread([{ t: 0, p: 0.52, d: 1 }, { t: 4000, p: 0.5, d: -1 }]).hs).toBeNull();
  });
  it('return: two groups, one win and one loss', () => {
    const b = betting([{ group: 'a', h: 1, stake: 90, profit: 10, claimed: 0.02, cost: 0.9 }, { group: 'b', h: 1, stake: 90, profit: -90, claimed: 0.02, cost: 0.9 }]);
    expect(b.roi.est).toBeCloseTo(-80 / 180, 9);
  });
});
