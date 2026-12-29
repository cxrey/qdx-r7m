// The statistics must give the right answer on made-up markets where the truth is known.
import { describe, it, expect } from 'vitest';
import { accuracy, betting, byPrice, rng, verdict, weigh, BINS } from '../analysis.mjs';
import { getAdjustedProbability } from '../app.mjs';
import { halfSpread } from '../04-trades.mjs';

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
