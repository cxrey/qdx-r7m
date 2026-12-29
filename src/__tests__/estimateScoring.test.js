/** Comparing the user's estimates with the market: groups, squared errors and the interval. */
import { describe, it, expect } from 'vitest';
import { groupOf, compareWithMarket, t975 } from '../estimateScoring';
import { groupOf as studyGroupOf } from '../../research/default-estimate-vs-market/grouping.mjs';
import { rng } from './helpers/invariant';

let n = 0;
/** A saved market: my estimate, the market's price, the result, and its event. */
const saved = (yes, yesPrice, result, event = `e${n}`, over = {}) => ({
  marketId: String(++n), question: 'Will A win?', slug: event,
  versions: [{ at: '2026-06-01T10:00:00.000Z', side: 'YES', yes, yesPrice, noPrice: 1 - yesPrice, priceStale: false, endDate: '2026-06-10T00:00:00.000Z', closed: false }],
  outcome: result && { result, closedAt: '2026-06-10T00:00:00.000Z', endDate: null, recordedAt: '2026-06-11T00:00:00.000Z', eventId: event, eventSlug: event, gameId: null, tags: [], ...over },
});

describe('groups of related markets', () => {
  const of = (over, question = 'Will A win?') => groupOf({ ...saved(0.5, 0.5, 'YES', 'ev', over), question });

  it('puts one match, one event, one week of Bitcoin prices and one month of the Fed in one group each', () => {
    const match = { eventSlug: 'nba-phi-sac-2026-06-09', gameId: 5 };
    expect(of(match)).toBe(of({ eventSlug: 'nba-phi-sac-2026-06-09-more-markets', gameId: 5, eventId: '2' }));
    expect(of({ ...match, eventSlug: 'nba-phi-sac-2026-06-11' })).not.toBe(of(match));
    expect(of({ eventId: '1' })).toBe(of({ eventId: '1' }));
    expect(of({ eventId: '1' })).not.toBe(of({ eventId: '2' }));
    const btc = (day, eventId) => of({ eventId, closedAt: `2026-06-${day}T00:00:00.000Z` }, 'Bitcoin above $100k?');
    expect(btc('08', '1')).toBe(btc('14', '2')); // Monday to Sunday
    expect(btc('14', '1')).not.toBe(btc('15', '1'));
    const fed = (closedAt, eventId) => of({ eventId, closedAt, tags: ['fed'] });
    expect(fed('2026-06-01T00:00:00.000Z', '1')).toBe(fed('2026-06-30T00:00:00.000Z', '2'));
  });

  it('are the ones used in the study of the app\'s old estimates (20,000 random markets)', () => {
    const r = rng(3); const pick = (list) => list[Math.floor(r() * list.length)];
    const TAGS = ['crypto-prices', 'stocks', 'oil', 'fed', 'inflation', 'tweets-markets', 'weather', 'iran', 'gaza', 'ukraine', 'russia', 'sports', 'politics', 'games'];
    const QUESTIONS = ['Will A win?', 'Bitcoin above $100k?', 'Ethereum up or down', 'Solana founder jailed?', 'BTC hit 5?', 'XRP close green?'];
    for (let i = 0; i < 20_000; i++) {
      const closed = Math.floor(Date.parse('2026-01-01') / 1000 + r() * 400 * 86400);
      const m = {
        evSlug: pick(['a-b', 'nba-x-y-2026-04-05', 'nba-x-y-2026-04-05-totals', 'x-2026-04-055', undefined]), ev: String(Math.floor(r() * 5)),
        gameId: pick([null, undefined, 7]), tags: Array.from({ length: Math.floor(r() * 4) }, () => pick(TAGS)), q: pick(QUESTIONS), closed,
      };
      const record = { marketId: '1', question: m.q, outcome: { eventSlug: m.evSlug, eventId: m.ev, gameId: m.gameId, tags: m.tags, closedAt: new Date(closed * 1000).toISOString() } };
      expect(groupOf(record)).toBe(studyGroupOf(m));
    }
  });
});

describe('the comparison', () => {
  it('works out squared errors by hand-checked arithmetic, counting each group once', () => {
    const { summary, scored } = compareWithMarket([
      saved(0.8, 0.6, 'YES', 'a'), // mine 0.04, market 0.16
      saved(0.3, 0.4, 'NO', 'b'), //  mine 0.09, market 0.16
      saved(0.5, 0.2, 'NO', 'b'), //  mine 0.25, market 0.04
      saved(0.5, 0.2, null, 'c'), // still open
    ]);
    expect(scored.map((s) => s.difference.toFixed(4))).toEqual(['-0.1200', '-0.0700', '0.2100']);
    expect(summary).toMatchObject({ markets: 3, groups: 2 });
    expect(summary.mine).toBeCloseTo((0.04 + (0.09 + 0.25) / 2) / 2, 12);
    expect(summary.market).toBeCloseTo((0.16 + (0.16 + 0.04) / 2) / 2, 12);
    expect(summary.difference).toBeCloseTo(summary.mine - summary.market, 12);
  });

  it('scores a No estimate as the probability of Yes', () => {
    const viaNo = saved(0.25, 0.4, 'NO', 'a'); viaNo.versions[0].side = 'NO';
    const viaYes = saved(0.25, 0.4, 'NO', 'a');
    expect(compareWithMarket([viaNo]).summary).toEqual(compareWithMarket([viaYes]).summary);
    expect(compareWithMarket([viaNo]).summary.mine).toBeCloseTo(0.0625, 12);
  });

  it('sorts markets into scored, waiting and left out', () => {
    const res = compareWithMarket([saved(0.5, 0.4, 'YES'), saved(0.5, 0.4, null), saved(0.5, 0.4, 'VOID')]);
    expect([res.scored.length, res.waiting.length, res.leftOut.length]).toEqual([1, 1, 1]);
    expect(res.leftOut[0].reason).toMatch(/50\/50/);
  });

  it('has no verdict without estimates, and no interval from fewer than two groups', () => {
    for (const records of [[], [saved(0.5, 0.4, null)]]) {
      expect(compareWithMarket(records).summary).toEqual({ markets: 0, groups: 0, mine: null, market: null, difference: null, low: null, high: null, verdict: null });
    }
    const one = compareWithMarket(Array.from({ length: 300 }, () => saved(0.9, 0.5, 'YES', 'same'))).summary;
    expect(one).toMatchObject({ markets: 300, groups: 1, low: null, high: null, verdict: null });
  });

  it('gives a verdict only once the interval leaves out zero', () => {
    const many = (yes, price, count, wins) => compareWithMarket(Array.from({ length: count }, (_, i) => saved(yes, price, i < wins ? 'YES' : 'NO', `g${i}`))).summary;
    const better = many(0.7, 0.5, 400, 280);
    expect(better.high).toBeLessThan(0);
    expect(better.verdict).toBe('mine');
    const worse = many(0.3, 0.5, 400, 200);
    expect(worse.low).toBeGreaterThan(0);
    expect(worse.verdict).toBe('market');
    const unsure = many(0.55, 0.5, 40, 22);
    expect(unsure.low).toBeLessThan(0); expect(unsure.high).toBeGreaterThan(0);
    expect(unsure.verdict).toBeNull();
    expect(many(0.5, 0.5, 400, 200)).toMatchObject({ difference: 0, low: 0, high: 0, verdict: null }); // no disagreement: nothing to learn
  });

  it('gets no more certain when related markets are added', () => {
    const one = Array.from({ length: 30 }, (_, i) => saved(0.7, 0.5, i % 3 ? 'YES' : 'NO', `g${i}`));
    const tenEach = one.flatMap((r) => Array.from({ length: 10 }, () => ({ ...r, marketId: String(++n) })));
    const [a, b] = [compareWithMarket(one).summary, compareWithMarket(tenEach).summary];
    expect(b).toMatchObject({ markets: 300, groups: 30 });
    expect(b.low).toBeCloseTo(a.low, 12); expect(b.high).toBeCloseTo(a.high, 12);
  });

  it('is not fooled by longshots that have not come in yet', () => {
    // 20 markets at 5%, estimated at 1%, none of which happened: expected 36% of the time if the market is right
    const { low, high, verdict } = compareWithMarket(Array.from({ length: 20 }, (_, i) => saved(0.01, 0.05, 'NO', `g${i}`))).summary;
    expect(low).toBeLessThan(0); expect(high).toBeGreaterThan(0);
    expect(verdict).toBeNull();
  });

  it('uses the right table values for the interval width', () => {
    const table = { 1: 12.706, 2: 4.303, 5: 2.571, 10: 2.228, 11: 2.201, 15: 2.131, 30: 2.042, 60: 2.0, 120: 1.98, 10_000: 1.96 };
    for (const [df, t] of Object.entries(table)) expect(t975(Number(df))).toBeCloseTo(t, 2.5);
  });

  it('misses the truth at most 5% of the time, whoever is right, from 2 to 100 groups (simulated)', () => {
    const r = rng(11);
    const SETUPS = [
      () => { const q = 0.02 + 0.1 * r(); return [q / 2, q]; }, // longshots
      () => { const q = 0.85 + 0.13 * r(); return [0.99, q]; }, // favourites
      () => { const q = 0.15 + 0.7 * r(); return [Math.min(0.99, Math.max(0.01, q + (r() - 0.5) * 0.4)), q]; }, // a real contest
    ];
    for (const weight of [0, 0.5, 1]) for (const setup of SETUPS) for (const groups of [2, 5, 20, 100]) {
      let missed = 0; const runs = 400;
      for (let k = 0; k < runs; k++) {
        let truth = 0; const records = [];
        for (let g = 0; g < groups; g++) {
          const size = r() < 0.7 ? 1 : 3; const shared = r();
          for (let i = 0; i < size; i++) {
            const [p, q] = setup(); const chance = weight * p + (1 - weight) * q; // 0: the market is right, 1: I am
            truth += (p * p - q * q - 2 * chance * (p - q)) / size / groups;
            records.push(saved(p, q, (r() < 0.6 ? shared : r()) < chance ? 'YES' : 'NO', `g${g}`));
          }
        }
        const { low, high } = compareWithMarket(records).summary;
        if (truth < low - 1e-12 || truth > high + 1e-12) missed++;
      }
      expect(missed / runs).toBeLessThanOrEqual(0.075); // 5%, plus room for chance in 400 runs
    }
  }, 60_000);
});
