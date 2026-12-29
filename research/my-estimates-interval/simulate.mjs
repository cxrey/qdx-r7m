// How often does My Estimates show a false verdict when looked at after every new group, and how
// many groups does it take to detect a real advantage? Uses the app's own code. About a minute:
//
//   npx tsx research/my-estimates-interval/simulate.mjs
//
// Writes results.json. REPORT.md explains it.
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { confidenceSequence } from '../../src/confidenceSequence.js';
import { compareWithMarket } from '../../src/estimateScoring.js';

const LOOKS = 1000;
const HISTORIES = 10_000;

/** Mulberry32: the same seed gives the same results. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (p) => Math.min(0.99, Math.max(0.01, p));
const near50 = (r) => 0.45 + 0.1 * r();
const eitherWay = (r, q, points) => q + (r() < 0.5 ? points : -points);

// ─── Histories: [my estimate, market price, true probability] of each group's market(s) ───

/** The truth lies midway, so neither is more accurate: both verdicts are false. */
const midway = (setup) => (r, last) => { const [p, q] = setup(r, last); return [p, q, (p + q) / 2]; };
/** The market is exactly right: "you were more accurate" is false. */
const marketRight = (setup) => (r, last) => { const [p, q] = setup(r, last); return [p, q, q]; };

const wide = (r) => { const q = 0.03 + 0.94 * r(); return [clamp(q + (r() - 0.5) * 0.6), q]; };
const NO_ADVANTAGE = {
  'near 50c, 5 points apart, truth midway': { draw: midway((r) => { const q = near50(r); return [eitherWay(r, q, 0.05), q]; }) },
  'near 50c, 10 points apart, truth midway': { draw: midway((r) => { const q = near50(r); return [eitherWay(r, q, 0.1), q]; }) },
  'near 50c, 10 points apart, market right': { draw: marketRight((r) => { const q = near50(r); return [eitherWay(r, q, 0.1), q]; }), only: 'mine' },
  'longshots at 2-10c, truth midway': { draw: midway((r) => { const q = 0.02 + 0.08 * r(); return [q * 0.4, q]; }) },
  'favourites at 85-97c, truth midway': { draw: midway((r) => { const q = 0.85 + 0.12 * r(); return [0.99, q]; }) },
  'any price, up to 30 points apart, truth midway': { draw: midway(wide) },
  'any price, up to 30 points apart, market right': { draw: marketRight(wide), only: 'mine' },
  'bolder after every win, truth midway': { draw: midway((r, last) => [last < 0 ? 0.85 : 0.52, 0.5]) },
  'groups of 1 to 5 markets with one outcome, truth midway': { draw: midway(wide), size: (r) => 1 + Math.floor(5 * r()) },
};
/** The estimate is exactly right and the price is off by this much. */
const ADVANTAGE = { 5: 0.05, 10: 0.1 };

/** One group: the average over its markets, which all follow the same luck. */
function group(r, draw, size, last) {
  const luck = r();
  const x = { value: 0, min: 0, max: 0 };
  for (let i = 0; i < size; i++) {
    const [p, q, truth] = draw(r, last);
    const [ifYes, ifNo] = [(p - 1) ** 2 - (q - 1) ** 2, p * p - q * q];
    x.value += (luck < truth ? ifYes : ifNo) / size;
    x.min += Math.min(ifYes, ifNo) / size;
    x.max += Math.max(ifYes, ifNo) / size;
  }
  return x;
}

/** The interval My Estimates used before: Student's t, never narrower than chance alone (here for p and q near 50c only). */
function oldInterval() {
  let [n, sum, squares, chance] = [0, 0, 0, 0];
  return (value, spread) => {
    n++; sum += value; squares += value * value; chance += spread * spread;
    if (n < 2) return 0;
    const z = 1.959964; const df = n - 1; const T = [NaN, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228];
    const t = T[df] ?? z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df * df);
    const mean = sum / n;
    const half = t * Math.max(Math.sqrt(Math.max(0, squares / n - mean * mean) / df), Math.sqrt(chance) / n);
    return mean - half > 0 ? 1 : mean + half < 0 ? -1 : 0;
  };
}

const share = (list, limit) => list.filter((g) => g <= limit).length / list.length;
const quantile = (list, p) => [...list].sort((a, b) => a - b)[Math.floor(list.length * p)];

const JOBS = {};
Object.entries(NO_ADVANTAGE).forEach(([name, { draw, only, size = () => 1 }], k) => {
  JOBS[`false: ${name}`] = () => {
    const r = rng(100 + k); const first = [];
    for (let h = 0; h < HISTORIES; h++) {
      const seq = confidenceSequence(); let last = 0; let at = Infinity;
      for (let g = 1; g <= LOOKS && at === Infinity; g++) {
        const { value, min, max } = group(r, draw, size(r), last); last = value;
        seq.add({ low: value, high: value, min, max });
        const verdict = seq.leavesOutZero();
        if (verdict === -1 || (verdict === 1 && only !== 'mine')) at = g;
      }
      first.push(at);
    }
    return { histories: HISTORIES, by100: share(first, 100), by200: share(first, 200), by1000: share(first, 1000) };
  };
});
JOBS['old interval: near 50c, 10 points apart, truth midway'] = () => {
  const r = rng(500); const { draw } = NO_ADVANTAGE['near 50c, 10 points apart, truth midway']; const first = [];
  for (let h = 0; h < HISTORIES; h++) {
    const look = oldInterval(); let at = Infinity;
    for (let g = 1; g <= LOOKS && at === Infinity; g++) { const x = group(r, draw, 1, 0); if (look(x.value, 0.2 * 0.5)) at = g; }
    first.push(at);
  }
  return { histories: HISTORIES, by100: share(first, 100), by200: share(first, 200), by1000: share(first, 1000) };
};
Object.entries(ADVANTAGE).forEach(([points, distance], k) => {
  JOBS[`needed: ${points} points`] = () => {
    const r = rng(200 + k); const histories = 2000; const max = 40_000; const first = []; let wrong = 0;
    for (let h = 0; h < histories; h++) {
      const seq = confidenceSequence(); let at = Infinity;
      for (let g = 1; g <= max && at === Infinity; g++) {
        const { value, min, max: most } = group(r, () => { const q = near50(r); const p = eitherWay(r, q, distance); return [p, q, p]; }, 1, 0);
        seq.add({ low: value, high: value, min, max: most });
        const verdict = seq.leavesOutZero();
        if (verdict) { at = g; if (verdict === 1) wrong++; }
      }
      first.push(at);
    }
    return { histories, half: quantile(first, 0.5), eightyPercent: quantile(first, 0.8), ninetyFivePercent: quantile(first, 0.95), by1000: share(first, 1000), wrongVerdicts: wrong };
  };
});
// The whole page: 300 markets "will it happen by …" that settle on Yes the day it happens and on No
// only at the end. My estimate is 50%, the price 30c, the truth 40%. Looked at every five days.
JOBS['timeline: settles early only on Yes'] = () => {
  const r = rng(300); const histories = 400; const day = 86_400_000; const iso = (d) => new Date(Date.UTC(2025, 0, 1) + d * day).toISOString();
  let [wrong, countedAtOnce] = [0, 0];
  for (let h = 0; h < histories; h++) {
    const all = Array.from({ length: 300 }, (_, i) => {
      const end = 100 + 200 * r(); const yes = r() < 0.4; const closed = yes ? end * r() : end; const id = String(i);
      return { closed, record: {
        marketId: id, question: 'Will it happen?', slug: id,
        versions: [{ at: iso(0), side: 'YES', yes: 0.5, yesPrice: 0.3, noPrice: 0.7, priceStale: false, endDate: iso(end), closed: false }],
        outcome: { result: yes ? 'YES' : 'NO', closedAt: iso(closed), endDate: iso(end), recordedAt: iso(closed), eventId: id, eventSlug: id, gameId: null, tags: [] },
      } };
    });
    let [a, b] = [false, false];
    for (let d = 5; d <= 300; d += 5) {
      const now = Date.parse(iso(d));
      const known = all.map(({ closed, record }) => (closed <= d ? record : { ...record, outcome: null }));
      if (!a) a = Boolean(compareWithMarket(known, now).summary.verdict);
      if (!b) { // the same without waiting for the scheduled end
        const seq = confidenceSequence();
        for (const { outcome } of known) if (outcome) { const [y, n] = [0.25 - 0.49, 0.25 - 0.09]; const v = outcome.result === 'YES' ? y : n; seq.add({ low: v, high: v, min: y, max: n }); }
        b = seq.leavesOutZero() !== 0;
      }
    }
    wrong += a; countedAtOnce += b;
  }
  return { histories, falseVerdictEver: wrong / histories, ifCountedAsSoonAsSettled: countedAtOnce / histories };
};

const self = fileURLToPath(import.meta.url);
if (process.argv[2]) {
  console.log(JSON.stringify(JOBS[process.argv[2]]()));
} else {
  const results = {}; const queue = Object.keys(JOBS);
  const worker = async () => {
    for (let name = queue.shift(); name; name = queue.shift()) {
      const out = await new Promise((done, fail) => execFile(process.execPath, [...process.execArgv, self, name], (e, stdout) => (e ? fail(e) : done(stdout))));
      results[name] = JSON.parse(out);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, worker));
  const ordered = Object.fromEntries(Object.keys(JOBS).map((name) => [name, results[name]]));
  writeFileSync(new URL('./results.json', import.meta.url), `${JSON.stringify(ordered, null, 2)}\n`);
  for (const [name, result] of Object.entries(ordered)) console.log(name.padEnd(66), JSON.stringify(result));
}
