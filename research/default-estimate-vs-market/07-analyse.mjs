// Step 7: every number in the report (METHOD.md §5–§10). Run with tsx.
//   npx tsx research/default-estimate-vs-market/07-analyse.mjs
// Input: data/observations.csv.gz (committed). Output: data/results.json.
import { gunzipSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DATA } from './lib.mjs';
import { defaultBet, resolveFeeParams } from './app.mjs';
import { getFeeParams } from '../../src/feeCalculator.js';
import { accuracy, betting, bothAgree, byPrice, favouriteSide, marketPrice, verdict, weigh, BINS, FAV_BINS } from './analysis.mjs';

// ── Load ────────────────────────────────────────────────────────────
const [head, ...lines] = gunzipSync(readFileSync(path.join(DATA, 'observations.csv.gz'))).toString().trim().split('\n');
const names = head.split(',');
const num = (s) => (s === '' ? null : Number(s));
const all = lines.map((l) => {
  const r = Object.fromEntries((l.match(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)).slice(0, names.length).map((c, i) => [names[i], c.replace(/,$/, '').replace(/^"|"$/g, '').replaceAll('""', '"')]));
  return {
    id: r.id, period: r.period, anchor: r.anchor, h: +r.h, t0: +r.t0, lead: +r.lead_days, mid: +r.price, last: num(r.last_trade), lastAge: num(r.last_trade_age_h), y: +r.outcome, vol: num(r.volume_by_t0),
    hs: num(r.half_spread), pairs: +r.spread_pairs, group: r.group, broad: r.broad_group, cat: r.category,
    fees: r.fees_enabled === '1', rate: num(r.fee_rate), exp: num(r.fee_exponent), early: +r.closed_days_early,
  };
});

// The price the app would use (Deviation 3), and whether the market was trading both ways
for (const o of all) { const m = marketPrice(o.mid, o.last); o.p = m.price; o.wide = m.wide; o.traded = o.hs != null; }

// ── Half-spread table, fitted on the older period (§8.1) ────────────
const TAIL = [0.02, 0.05, 0.10, 0.20, 0.35, 0.51], VOL = [50_000, 250_000, Infinity];
const tailOf = (p) => TAIL.findIndex((t) => Math.min(p, 1 - p) < t);
const volOf = (v) => (v == null ? 2 : VOL.findIndex((t) => v < t)); // assumed volumes are the busiest markets
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const nested = (rows, val) => { // market average, then group average
  const g = new Map();
  for (const o of rows) { const m = g.get(o.group) ?? g.set(o.group, new Map()).get(o.group); (m.get(o.id) ?? m.set(o.id, []).get(o.id)).push(val(o)); }
  return { mean: mean([...g.values()].map((m) => mean([...m.values()].map(mean)))), groups: g.size };
};
function spreadTable(rows) {
  const uniq = [...new Map(rows.filter((o) => o.hs != null).map((o) => [`${o.id}|${o.t0}`, o])).values()];
  return TAIL.map((_, t) => {
    const band = uniq.filter((o) => tailOf(o.p) === t);
    const whole = band.length ? nested(band, (o) => o.hs) : null;
    return VOL.map((_, v) => {
      const cell = band.filter((o) => volOf(o.vol) === v);
      const c = cell.length ? nested(cell, (o) => o.hs) : null;
      const use = c && c.groups >= 10 ? c : whole;
      return { half: Math.max(0.0005, use?.mean ?? NaN), groups: c?.groups ?? 0, pooled: use !== c };
    });
  });
}
const table = spreadTable(all.filter((o) => o.period === 'train'));
const half = (o) => table[tailOf(o.p)][volOf(o.vol)].half;

// ── The app's estimate ──────────────────────────────────────────────
const estimate = (p) => defaultBet({ yesPrice: p, spread: 0, feeParams: null }).estYes;
for (const o of all) o.e = estimate(o.p);
const pick = (period, anchor, f = () => true) => all.filter((o) => o.period === period && o.anchor === anchor && o.y !== 0.5 && f(o));
const test = pick('test', 'end'), testClose = pick('test', 'closed'), train = pick('train', 'end');

// Each section below is independent; they are shared out among processes at the end.
const S = {};

// ── Accuracy ────────────────────────────────────────────────────────
const views = (rows) => ({
  pooled: accuracy(rows),
  h1: accuracy(rows.filter((o) => o.h === 1)), h7: accuracy(rows.filter((o) => o.h === 7)), h30: accuracy(rows.filter((o) => o.h === 30)),
});
S.primary = () => views(test);
S.actualClose = () => views(testClose);
const traded = (rows) => rows.filter((o) => o.traded);
S.primaryTraded = () => views(traded(test));
S.actualCloseTraded = () => views(traded(testClose));

// The test as first registered: archived midpoints taken at face value (Deviation 3)
const atMid = (rows) => rows.map((o) => ({ ...o, p: o.mid, e: estimate(o.mid) }));
S.registered = () => ({ primary: views(atMid(test)), actualClose: views(atMid(testClose)), favourite: byPrice(atMid(test).map(favouriteSide), FAV_BINS) });
S.registeredBetting = () => Object.fromEntries([['end', 'scheduledEnd'], ['closed', 'actualClose']].map(([a, name]) => [name, betting(placeBets(atMid(withVoids(a)).map((o) => ({ ...o, wide: false })), SCENARIOS.base))]));

// Where the registered gain came from
S.fault = () => Object.fromEntries([['end', test], ['closed', testClose]].map(([a, rows]) => {
  const wide = rows.filter((o) => o.wide), narrow = rows.filter((o) => !o.wide);
  const avg = (r, f) => { const w = weigh(r), W = w.reduce((x, y) => x + y, 0); return r.reduce((s, o, i) => s + w[i] * f(o), 0) / W; };
  const long = wide.map((o) => (o.mid <= 0.5 ? o : { ...o, mid: 1 - o.mid, p: 1 - o.p, y: 1 - o.y })); // the side the midpoint calls unlikely
  return [a, {
    tradedAtMid: accuracy(atMid(traded(rows))), notTradedAtMid: accuracy(atMid(rows.filter((o) => !o.traded))), notTraded: accuracy(rows.filter((o) => !o.traded)),
    wideAtMid: accuracy(atMid(wide)), wideAtLast: accuracy(wide), narrow: accuracy(narrow),
    wideShare: wide.length / rows.length, noLastTrade: rows.filter((o) => o.last == null).length, medianLastAgeHours: med(rows.filter((o) => o.last != null).map((o) => o.lastAge)),
    wideByLastTrade: [0, .02, .05, .10, .20, .35, .51].slice(0, -1).map((from, i, b) => { const to = [...b, .51][i + 1], s = rows.filter((o) => o.wide).map((o) => (o.p <= 0.5 ? o : { ...o, mid: 1 - o.mid, p: 1 - o.p, y: 1 - o.y })).filter((o) => o.p >= from && o.p < to); return { from, to, n: s.length, groups: new Set(s.map((o) => o.group)).size, midpoint: avg(s, (o) => o.mid), lastTrade: avg(s, (o) => o.p), happened: avg(s, (o) => o.y) }; }),
    unlikelySide: { n: long.length, midpoint: avg(long, (o) => o.mid), lastTrade: avg(long, (o) => o.p), happened: avg(long, (o) => o.y) },
  }];
}));
// Exploratory, added after the repaired result was seen: does the repair rule drive the answer?
const reprice = (rows, cut) => rows.map((o) => { const wide = o.last > 0 && o.last < 1 && Math.abs(o.mid - o.last) > cut + 1e-9, p = wide ? o.last : o.mid; return { ...o, wide, p, e: estimate(p) }; });
S.repairChecks = () => Object.fromEntries([['end', test], ['closed', testClose]].map(([a, rows]) => [a, {
  cut2: accuracy(reprice(rows, 0.02)), cut10: accuracy(reprice(rows, 0.10)), lastEverywhere: accuracy(reprice(rows, 0)), dropWide: accuracy(rows.filter((o) => !o.wide)),
}]));
const robust = (rows) => ({
  coarseGroups: accuracy(rows, { group: 'broad', weightBy: 'group' }),
  perMarket: accuracy(rows, { perMarket: true }),
  sports: accuracy(rows.filter((o) => o.cat === 'Sports')),
  nonSports: accuracy(rows.filter((o) => o.cat !== 'Sports')),
  prices1to99: accuracy(rows.filter((o) => o.p >= 0.01 && o.p <= 0.99)),
  knownVolumeOnly: accuracy(rows.filter((o) => o.vol != null)),
});
S.robustness = () => robust(test);
S.robustnessClose = () => robust(testClose);
S.byCategory = () => Object.fromEntries([...new Set(test.map((o) => o.cat))].sort().map((c) => [c, accuracy(test.filter((o) => o.cat === c))]));
S.older = () => ({ ...views(train), close: accuracy(pick('train', 'closed')) });

// A curve re-scaled on older markets (§8.2)
S.rescaled = () => {
  const k = accuracy(train).k.est;
  return { k, test: accuracy(test.map((o) => ({ ...o, e: o.p + k * (o.e - o.p) }))) };
};

// ── Price ranges ────────────────────────────────────────────────────
const ranges = (rows) => ({
  all: byPrice(rows, BINS), h1: byPrice(rows.filter((o) => o.h === 1), BINS), h7: byPrice(rows.filter((o) => o.h === 7), BINS), h30: byPrice(rows.filter((o) => o.h === 30), BINS),
  favourite: byPrice(rows.map(favouriteSide), FAV_BINS),
  favouriteByHorizon: Object.fromEntries([1, 7, 30].map((h) => [`h${h}`, byPrice(rows.filter((o) => o.h === h).map(favouriteSide), FAV_BINS)])),
});
S.ranges = () => ranges(test);
S.rangesClose = () => ranges(testClose);

// ── Surprises ───────────────────────────────────────────────────────
const upsets = (rows) => [0.8, 0.9, 0.95].map((c) => {
  const f = rows.map(favouriteSide).filter((o) => o.p >= c);
  const lost = f.filter((o) => o.y === 0);
  const w = weigh(f), W = w.reduce((a, b) => a + b, 0);
  return { favouriteAtLeast: c, observations: f.length, lost: lost.length, lostGroups: new Set(lost.map((o) => o.group)).size, lostShare: f.reduce((s, o, i) => s + (o.y === 0 ? w[i] : 0), 0) / W, priceImplied: f.reduce((s, o, i) => s + w[i] * (1 - o.p), 0) / W, appImplied: f.reduce((s, o, i) => s + w[i] * (1 - o.e), 0) / W };
});
S.surprises = () => ({ scheduledEnd: upsets(test), actualClose: upsets(testClose) });

// ── Betting (§9) ────────────────────────────────────────────────────
const SLUG = { Sports: 'sports', Crypto: 'crypto', 'Finance & economy': 'business', Politics: 'us-politics', Geopolitics: 'world-politics', Weather: 'weather', 'Tweets & mentions': 'mentions', 'Culture & tech': 'culture', Other: 'other' };
const ownFee = (o) => resolveFeeParams({ gammaCategory: SLUG[o.cat], feesEnabled: o.fees, feeSchedule: o.rate == null ? null : { rate: o.rate, exponent: o.exp ?? 1, rebateRate: 0 } });
const SCENARIOS = {
  base: { spread: (o) => 2 * half(o), fee: ownFee },
  noCosts: { spread: () => 0, fee: () => null },
  oneTick: { spread: () => 0.001, fee: ownFee },
  doubleSpread: { spread: (o) => 4 * half(o), fee: ownFee },
  currentFees: { spread: (o) => 2 * half(o), fee: (o) => ({ ...getFeeParams(SLUG[o.cat]), enabled: true }) },
};
function placeBets(rows, { spread, fee }) {
  const bets = [];
  for (const o of rows) {
    if (o.wide) continue; // the real offer is far above the price, so the app finds no edge
    const b = defaultBet({ yesPrice: o.p, spread: spread(o), feeParams: fee(o) });
    if (!(b.dollars > 0)) continue;
    const win = b.side === 'YES' ? o.y : 1 - o.y;
    const est = b.side === 'YES' ? b.estYes : 1 - b.estYes;
    bets.push({ h: o.h, group: o.group, id: o.id, side: b.side, stake: b.dollars, cost: b.cost, profit: (b.dollars / b.cost) * win - b.dollars, claimed: est / b.cost - 1, price: b.side === 'YES' ? o.p : 1 - o.p, win });
  }
  return bets;
}
const bettingViews = (rows) => Object.fromEntries(Object.entries(SCENARIOS).map(([name, s]) => {
  const bets = placeBets(rows, s);
  return [name, { observations: rows.length, pooled: betting(bets), ...Object.fromEntries([1, 7, 30].map((h) => [`h${h}`, betting(bets.filter((b) => b.h === h))])), voids: bets.filter((b) => b.win === 0.5).length, meanStake: bets.length ? mean(bets.map((b) => b.stake)) : null, meanPrice: bets.length ? mean(bets.map((b) => b.price)) : null }];
}));
const withVoids = (anchor) => all.filter((o) => o.period === 'test' && o.anchor === anchor);
S.betting = () => bettingViews(withVoids('end'));
S.bettingClose = () => bettingViews(withVoids('closed'));
S.bettingTraded = () => bettingViews(traded(withVoids('end')));
S.bettingTradedClose = () => bettingViews(traded(withVoids('closed')));
// Exploratory, added after the result was seen: the bets of reading A that reading B leaves out
S.bettingUntraded = () => bettingViews(withVoids('end').filter((o) => !o.traded));
S.bettingUntradedClose = () => bettingViews(withVoids('closed').filter((o) => !o.traded));

// ── Cost model and its checks ───────────────────────────────────────
const newerTable = () => spreadTable(all.filter((o) => o.period === 'test'));
const live = JSON.parse(readFileSync(path.join(DATA, 'live-books.json'), 'utf8'));
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
S.costModel = () => { const newer = newerTable(); return TAIL.map((t, i) => VOL.map((v, j) => {
  const c = live.rows.filter((r) => tailOf(r.mid) === i && volOf(r.vol) === j);
  const s = c.filter((r) => r.s50 != null).map((r) => r.s50);
  return { pointsFrom0or100: `${i ? TAIL[i - 1] * 100 : 0}-${Math.min(50, t * 100)}`, volume: ['15-50K', '50-250K', 'over 250K'][j], fitted: table[i][j], newerPeriod: newer[i][j], live50: { n: c.length, median: med(s), mean: s.length ? mean(s) : null, bookTooThin: c.length - s.length } };
})); };
S.live = () => ({ takenAt: live.takenAt, openMarkets: live.openMarkets, sampled: live.sampled, noTwoSidedBook: live.noTwoSidedBook });

// ── Sample description ──────────────────────────────────────────────
const desc = (rows) => ({ observations: rows.length, markets: new Set(rows.map((o) => o.id)).size, groups: new Set(rows.map((o) => o.group)).size, voids: rows.filter((o) => o.y === 0.5).length, assumedVolume: rows.filter((o) => o.vol == null).length, medianLead: med(rows.map((o) => o.lead)), byCategory: rows.reduce((c, o) => { c[o.cat] = (c[o.cat] ?? 0) + 1; return c; }, {}) });
S.sample = () => { const out = {}; for (const period of ['train', 'test']) for (const anchor of ['end', 'closed']) for (const h of [1, 7, 30]) out[`${period}|${anchor}|${h}`] = desc(all.filter((o) => o.period === period && o.anchor === anchor && o.h === h)); return out; };
S.sampleTotals = () => ({ train: desc(all.filter((o) => o.period === 'train')), test: desc(all.filter((o) => o.period === 'test')), testPrimary: desc(all.filter((o) => o.period === 'test' && o.anchor === 'end')), testClose: desc(all.filter((o) => o.period === 'test' && o.anchor === 'closed')) });

// ── Run: this process hands out sections, its children compute them ──
if (process.send) {
  process.on('message', (name) => process.send({ name, value: S[name]() }));
  process.send({ ready: true });
} else {
  const queue = Object.keys(S), done = {}; // longest sections come first in S, near enough
  await Promise.all(Array.from({ length: Math.min(os.cpus().length, queue.length) }, () => new Promise((ok, fail) => {
    const c = fork(fileURLToPath(import.meta.url), { serialization: 'advanced' });
    c.on('message', (m) => { if (m.name) done[m.name] = m.value; if (queue.length) c.send(queue.shift()); else { c.disconnect(); ok(); } });
    c.on('error', fail).on('exit', (code) => (code ? fail(new Error(`a section failed (exit ${code})`)) : ok()));
  })));
  const R = { generatedFrom: 'data/observations.csv.gz', observations: all.length };
  for (const name of Object.keys(S)) {
    if (!(name in done)) throw new Error(`section ${name} is missing`);
    R[name] = done[name];
  }
  // Deviation 3: (A) every observation, (B) only markets trading both ways; both must agree
  const v = (h) => { const a = verdict(R.primary[h], R.actualClose[h]), b = verdict(R.primaryTraded[h], R.actualCloseTraded[h]); return { all: a, traded: b, final: bothAgree(a, b), registered: verdict(R.registered.primary[h], R.registered.actualClose[h]) }; };
  R.verdict = v('pooled');
  R.verdictByHorizon = Object.fromEntries(['h1', 'h7', 'h30'].map((h) => [h, v(h)]));
  writeFileSync(path.join(DATA, 'results.json'), JSON.stringify(R, (_, v) => (typeof v === 'number' ? +v.toPrecision(7) : v), 1));
  console.log('VERDICT:', R.verdict);
}
