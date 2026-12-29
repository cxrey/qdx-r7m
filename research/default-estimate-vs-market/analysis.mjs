// Statistics for METHOD.md §5–§9. Pure functions: no file access, no app code.

/** Seeded generator (mulberry32), so every run gives the same intervals. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Weight of each observation: at each horizon every group has the same total, split evenly
 * among its markets, and each horizon totals 1 (so pooled = average of the horizons).
 * perMarket: every market counts the same instead.
 */
export function weigh(obs, { group = 'group', perMarket = false } = {}) {
  const n = new Map(), groups = new Map(), size = new Map();
  for (const o of obs) {
    const k = `${o.h}|${o[group]}`;
    if (!n.has(k)) groups.set(o.h, (groups.get(o.h) ?? 0) + 1);
    n.set(k, (n.get(k) ?? 0) + 1);
    size.set(o.h, (size.get(o.h) ?? 0) + 1);
  }
  return obs.map((o) => (perMarket ? 1 / size.get(o.h) : 1 / (n.get(`${o.h}|${o[group]}`) * groups.get(o.h))));
}

/**
 * Bootstrap over whole groups. `parts` are per-observation columns; each draw sums them
 * over the drawn groups, and `stat` turns those sums into the statistic(s).
 * @returns {{ est: number[], lo: number[], hi: number[], groups: number }}
 */
export function groupBootstrap(groupKeys, parts, stat, { draws = 4000, seed = 20261229 } = {}) {
  const index = new Map();
  for (const g of groupKeys) if (!index.has(g)) index.set(g, index.size);
  const G = index.size, K = parts.length;
  const sums = new Float64Array(G * K); // one row per group, so a draw touches one place
  groupKeys.forEach((g, i) => { const j = index.get(g) * K; for (let k = 0; k < K; k++) sums[j + k] += parts[k][i]; });
  const total = parts.map((p) => p.reduce((a, b) => a + b, 0));
  const est = stat(total);
  const rand = rng(seed);
  const res = est.map(() => new Float64Array(draws));
  const acc = new Float64Array(K);
  for (let d = 0; d < draws; d++) {
    acc.fill(0);
    for (let i = 0; i < G; i++) { const j = ((rand() * G) | 0) * K; for (let k = 0; k < K; k++) acc[k] += sums[j + k]; }
    stat(acc).forEach((v, m) => { res[m][d] = v; });
  }
  const q = (a, p) => { const s = Float64Array.from(a.filter(Number.isFinite)).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };
  return { est, lo: res.map((r) => q(r, 0.025)), hi: res.map((r) => q(r, 0.975)), groups: G };
}

const CLIP = 0.001;
const logLoss = (p, y) => { const q = Math.min(1 - CLIP, Math.max(CLIP, p)); return -(y * Math.log(q) + (1 - y) * Math.log(1 - q)); };

/**
 * Accuracy of the app's estimate against the price.
 * Observations: { h, p: price, e: estimate, y: 0|1, group, broad }.
 * dBrier, dLog: market's error minus the app's (positive = app better).
 * k: share of the curve's correction that showed up.
 */
export function accuracy(obs, { group = 'group', weightBy = group, perMarket = false, ...opts } = {}) {
  if (!obs.length) return null;
  const w = weigh(obs, { group: weightBy, perMarket });
  const col = (f) => obs.map((o, i) => w[i] * f(o));
  const parts = [
    col(() => 1),
    col((o) => (o.p - o.y) ** 2 - (o.e - o.y) ** 2),
    col((o) => logLoss(o.p, o.y) - logLoss(o.e, o.y)),
    col((o) => (o.e - o.p) * (o.y - o.p)),
    col((o) => (o.e - o.p) ** 2),
    col((o) => (o.p - o.y) ** 2),
  ];
  const b = groupBootstrap(obs.map((o) => o[group]), parts,
    (s) => [s[1] / s[0], s[2] / s[0], s[3] / s[4], s[4] / s[0], s[5] / s[0]], opts);
  const pick = (i) => ({ est: b.est[i], lo: b.lo[i], hi: b.hi[i] });
  return { n: obs.length, groups: b.groups, dBrier: pick(0), dLog: pick(1), k: pick(2), claimedGain: b.est[3], marketBrier: b.est[4] };
}

/** Verdict rule, METHOD.md §6. */
export function verdict(primary, closeAnchor) {
  const { dBrier: d, dLog } = primary;
  const c = closeAnchor?.dBrier;
  if (d.lo > 0 && dLog.est > 0 && !(c && c.hi < 0)) return 'BEAT THE MARKET';
  if (d.hi < 0 && !(c && c.lo > 0)) return 'DO NOT BEAT THE MARKET';
  return 'NOT ENOUGH DATA TO TELL';
}

/** Deviation 3: a verdict other than "not enough data" needs both readings to give it. */
export const bothAgree = (a, b) => (a === b ? a : 'NOT ENOUGH DATA TO TELL');

/**
 * Deviation 3: the price the app would use. It takes the last trade when bid and offer are more
 * than 10c apart (src/utils/quotePrice.js). Widths are not archived, so the quote is taken to be
 * wide when the midpoint is more than 5c from the last trade.
 */
export function marketPrice(mid, last) {
  const wide = last > 0 && last < 1 && Math.abs(mid - last) > 0.05 + 1e-9;
  return { price: wide ? last : mid, wide };
}

export const BINS = [0, .01, .03, .05, .10, .15, .20, .30, .40, .60, .70, .80, .85, .90, .95, .97, .99, 1.0000001];
export const FAV_BINS = [.5, .6, .7, .8, .85, .9, .95, .97, .99, 1.0000001];

function wilson(f, n, z = 1.959964) {
  const d = 1 + z * z / n, c = (f + z * z / (2 * n)) / d;
  const r = (z / d) * Math.sqrt(f * (1 - f) / n + z * z / (4 * n * n));
  return [Math.max(0, c - r), Math.min(1, c + r)];
}

/**
 * Per price range: price, estimate and how often it happened, with a Wilson interval at the
 * effective sample size implied by the group-robust variance (at most the group count).
 */
export function byPrice(obs, bins, { group = 'group' } = {}) {
  const w = weigh(obs, { group });
  const rows = [];
  for (let b = 0; b < bins.length - 1; b++) {
    const idx = [];
    obs.forEach((o, i) => { if (o.p >= bins[b] - 1e-9 && o.p < bins[b + 1] - 1e-9) idx.push(i); });
    if (!idx.length) continue;
    const W = idx.reduce((s, i) => s + w[i], 0);
    const mean = (f) => idx.reduce((s, i) => s + w[i] * f(obs[i]), 0) / W;
    const f = mean((o) => o.y);
    const g = new Map();
    for (const i of idx) g.set(obs[i][group], (g.get(obs[i][group]) ?? 0) + (w[i] * (obs[i].y - f)) / W);
    const G = g.size;
    const v = G > 1 ? [...g.values()].reduce((s, x) => s + x * x, 0) * G / (G - 1) : 0;
    const nEff = v > 0 ? Math.min(G, f * (1 - f) / v) : G;
    const [lo, hi] = wilson(f, nEff);
    rows.push({ from: bins[b], to: Math.min(1, bins[b + 1]), markets: new Set(idx.map((i) => obs[i].id)).size, n: idx.length, groups: G, nEff, price: mean((o) => o.p), est: mean((o) => o.e), happened: f, lo, hi });
  }
  return rows;
}

/** The same observation seen from the favourite's side (price ≥ 50%). */
export const favouriteSide = (o) => (o.p >= 0.5 ? o : { ...o, p: 1 - o.p, e: 1 - o.e, y: 1 - o.y });

/**
 * Betting result. Bets: { h, group, stake, profit, claimed, cost }. Return = profit ÷ stake.
 * Weighted like the accuracy scores: at each horizon, every group with bets counts once.
 */
export function betting(bets, opts = {}) {
  if (!bets.length) return null;
  const w = weigh(bets);
  const b = groupBootstrap(bets.map((x) => x.group), [bets.map((x, i) => w[i] * x.stake), bets.map((x, i) => w[i] * x.profit), bets.map((x, i) => w[i] * x.stake * x.claimed)],
    (s) => [s[1] / s[0], s[2] / s[0]], opts);
  const sum = (f) => bets.reduce((s, x) => s + f(x), 0);
  return {
    bets: bets.length, groups: b.groups, staked: sum((x) => x.stake), profit: sum((x) => x.profit),
    won: sum((x) => (x.profit > 0 ? 1 : 0)) / bets.length, avgCost: sum((x) => x.cost) / bets.length,
    roi: { est: b.est[0], lo: b.lo[0], hi: b.hi[0] }, claimedRoi: b.est[1], rawRoi: sum((x) => x.profit) / sum((x) => x.stake),
  };
}
