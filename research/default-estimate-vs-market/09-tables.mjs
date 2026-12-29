// Step 9: fill the tables in REPORT.md from data/results.json and data/collection.json, so
// that no table is typed by hand. A table sits between <!-- table:name --> and <!-- /table -->.
//   node 09-tables.mjs [report file]
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA, HERE } from './lib.mjs';

const R = JSON.parse(readFileSync(path.join(DATA, 'results.json'), 'utf8'));
const col = JSON.parse(readFileSync(path.join(DATA, 'collection.json'), 'utf8'));
const file = process.argv[2] ?? path.join(HERE, 'REPORT.md');

const sign = (v, d) => { const s = Math.abs(v).toFixed(d); return `${+s === 0 ? '' : v > 0 ? '+' : '−'}${s}`; };
const int = (n) => n.toLocaleString('en-US');
const pc = (v, d = 1) => `${(100 * v).toFixed(d)}%`;
const table = (head, rows, right = 1) => [`| ${head.join(' | ')} |`, `|${head.map((_, i) => (i >= right ? '---:' : '---')).join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const ci = (x, f) => `${f(x.est)} (${f(x.lo)} to ${f(x.hi)})`;
const H = [['1 day', 'h1'], ['7 days', 'h7'], ['30 days', 'h30']];

// Squared errors are shown ×10,000 ("points"): the price's score is around 1,000–2,000
const e4 = (v) => sign(1e4 * v, 2);
const share = (v) => sign(v, 2).replace(/^\+/, '');
const acc = (name, a) => (a ? [name, int(a.n), int(a.groups), (1e4 * a.marketBrier).toFixed(1), (1e4 * (a.marketBrier - a.dBrier.est)).toFixed(1), ci(a.dBrier, e4), ci(a.k, share)] : [name, '0', '0', '–', '–', '–', '–']);
const ACC = ['', 'Prices', 'Groups', "Price's error", "App's error", "App's gain (95% interval)", 'Share of correction seen (95% interval)'];

const rangeName = (r) => `${Math.round(100 * r.from)}–${Math.round(100 * r.to)}%`;
function ranges(rows, title = 'Price range') {
  return table([title, 'Markets', 'Groups', 'Market price', "App's estimate", 'Happened', '95% interval', 'Closer'], rows.map((r) => {
    const a = Math.abs(r.happened - r.price), b = Math.abs(r.happened - r.est);
    const inP = r.price >= r.lo && r.price <= r.hi, inE = r.est >= r.lo && r.est <= r.hi;
    const closer = Math.abs(r.est - r.price) < 5e-5 ? 'same' : `${a < b ? 'price' : 'app'}${inP && inE ? '' : inP ? ' *' : inE ? ' *' : ' †'}`;
    return [rangeName(r), int(r.markets), int(r.groups), pc(r.price), pc(r.est), pc(r.happened), `${pc(r.lo)} to ${pc(r.hi)}`, closer];
  }));
}

const SC = { base: 'Base: estimated spread, real fee', noCosts: 'No spread, no fee', oneTick: '0.1c spread, real fee', doubleSpread: 'Double spread, real fee', currentFees: "Estimated spread, app's current fee table" };
const roi = (b) => (b ? ci(b.roi, (v) => `${sign(100 * v, 2)}%`) : 'no bets');
const bets = (B) => table(['Scenario', 'Prices checked', 'Bets', 'Groups', 'Won', 'App expects', 'Return on stake (95% interval)', 'Total profit ÷ total staked'],
  Object.entries(SC).map(([k, n]) => { const b = B[k], p = b.pooled; return p ? [n, int(b.observations), int(p.bets), int(p.groups), pc(p.won), `${sign(100 * p.claimedRoi, 2)}%`, roi(p), `${sign(100 * p.rawRoi, 2)}%`] : [n, int(b.observations), '0', '0', '–', '–', 'no bets', '–']; }));

const REASONS = [...new Set(Object.values(col.drops).flatMap(Object.keys))].map((w) => [w, Object.values(col.drops).reduce((s, d) => s + (d[w] ?? 0), 0)]).sort((a, b) => b[1] - a[1]);
const robust = (r) => [['Much coarser groups', r.coarseGroups], ['Equal weight per market', r.perMarket], ['Sports only', r.sports], ['Everything but sports', r.nonSports], ['Prices from 1% to 99%', r.prices1to99], ['Volume by t0 known exactly', r.knownVolumeOnly]].map(([n, a]) => acc(n, a));

const T = {
  headline: () => table(ACC, [acc('**A. All prices**', R.primary.pooled), ...H.map(([n, k]) => acc(`${n} before`, R.primary[k])), acc('**B. Only markets trading both ways**', R.primaryTraded.pooled), ...H.map(([n, k]) => acc(`${n} before`, R.primaryTraded[k]))]),
  headlineClose: () => table(ACC, [acc('**A. All prices**', R.actualClose.pooled), ...H.map(([n, k]) => acc(`${n} before`, R.actualClose[k])), acc('**B. Only markets trading both ways**', R.actualCloseTraded.pooled), ...H.map(([n, k]) => acc(`${n} before`, R.actualCloseTraded[k]))]),
  registered: () => table(ACC, [acc('As registered: archived midpoints', R.registered.primary.pooled), acc('… of which trading both ways', R.fault.end.tradedAtMid), acc('… of which not', R.fault.end.notTradedAtMid), acc('Midpoint over 5c from the last trade', R.fault.end.wideAtMid), acc('… the same markets at the last trade', R.fault.end.wideAtLast), acc('All other markets', R.fault.end.narrow), acc('**A. Repaired: all prices**', R.primary.pooled)]),
  wide: () => table(['Last trade, cheaper side', 'Prices', 'Groups', 'Archived midpoint', 'Last trade', 'Happened'], R.fault.end.wideByLastTrade.map((r) => [`${Math.round(100 * r.from)}–${Math.min(50, Math.round(100 * r.to))}c`, int(r.n), int(r.groups), pc(r.midpoint), pc(r.lastTrade), pc(r.happened)])),
  repairChecks: () => table(ACC, [['Scheduled end', R.repairChecks.end, R.primary], ['Actual close', R.repairChecks.closed, R.actualClose]].flatMap(([n, c, a]) => [acc(`**${n}: rule used, 5c cut-off**`, a.pooled), acc('2c cut-off', c.cut2), acc('10c cut-off', c.cut10), acc('Last trade for every market', c.lastEverywhere), acc('Wide quotes left out', c.dropWide)])),
  registeredFavourite: () => ranges(R.registered.favourite, "Favourite's archived midpoint"),
  sample: () => table(['Period', 'Closes at', 'Horizon', 'Markets', 'Groups', 'Paid 50/50', 'Median real lead, days'], ['train', 'test'].flatMap((p) => ['end', 'closed'].flatMap((a) => [1, 7, 30].map((h) => { const s = R.sample[`${p}|${a}|${h}`]; return [p === 'train' ? 'Older (fitting)' : 'Newer (test)', a === 'end' ? 'scheduled end' : 'actual close', `${h} day${h > 1 ? 's' : ''}`, int(s.markets), int(s.groups), int(s.voids), s.medianLead.toFixed(1)]; }))), 3),
  drops: () => table(['Reason', 'Market-horizons left out'], REASONS.map(([w, n]) => [w, int(n)])),
  ranges: () => ranges(R.ranges.all),
  rangesH1: () => ranges(R.ranges.h1), rangesH7: () => ranges(R.ranges.h7), rangesH30: () => ranges(R.ranges.h30),
  rangesClose: () => ranges(R.rangesClose.all),
  rangesCloseH1: () => ranges(R.rangesClose.h1), rangesCloseH7: () => ranges(R.rangesClose.h7), rangesCloseH30: () => ranges(R.rangesClose.h30),
  favourite: () => ranges(R.ranges.favourite, "Favourite's price"),
  favouriteClose: () => ranges(R.rangesClose.favourite, "Favourite's price"),
  surprises: () => table(['', 'Favourite priced at', 'Prices', 'Lost', 'Different groups', 'Share lost', 'Price implied', 'App implied'], [['Scheduled end', R.surprises.scheduledEnd], ['Actual close', R.surprises.actualClose]].flatMap(([n, s]) => s.map((u) => [n, `${Math.round(100 * u.favouriteAtLeast)}% or more`, int(u.observations), int(u.lost), int(u.lostGroups), pc(u.lostShare, 2), pc(u.priceImplied, 2), pc(u.appImplied, 2)])), 2),
  robustness: () => table(ACC, robust(R.robustness)),
  robustnessClose: () => table(ACC, robust(R.robustnessClose)),
  category: () => table(ACC, Object.entries(R.byCategory).sort((a, b) => b[1].groups - a[1].groups).map(([n, a]) => acc(n, a))),
  older: () => table(ACC, [acc('Scheduled end, all horizons', R.older.pooled), ...H.map(([n, k]) => acc(`${n} before`, R.older[k])), acc('Actual close, all horizons', R.older.close), acc(`Newer markets, curve multiplied by ${share(R.rescaled.k)}`, R.rescaled.test)]),
  betting: () => bets(R.betting),
  bettingTraded: () => bets(R.bettingTraded),
  bettingClose: () => bets(R.bettingClose),
  bettingTradedClose: () => bets(R.bettingTradedClose),
  bettingSplit: () => table(['', 'Bets', 'Groups', 'Won', 'App expects', 'Return on stake (95% interval)'], [['Scheduled end, trading both ways', R.bettingTraded.base], ['Scheduled end, not', R.bettingUntraded.base], ['… not, at double the spread', R.bettingUntraded.doubleSpread], ['Actual close, trading both ways', R.bettingTradedClose.base], ['Actual close, not', R.bettingUntradedClose.base], ['… not, at double the spread', R.bettingUntradedClose.doubleSpread]].map(([n, b]) => { const p = b.pooled; return [n, int(p.bets), int(p.groups), pc(p.won), `${sign(100 * p.claimedRoi, 2)}%`, roi(p)]; })),
  bettingHorizon: () => table(['Base scenario', 'Bets', 'Groups', 'App expects', 'Return on stake (95% interval)'], [['Scheduled end', R.betting.base], ['… trading both ways', R.bettingTraded.base], ['Actual close', R.bettingClose.base], ['… trading both ways', R.bettingTradedClose.base]].flatMap(([n, b]) => H.map(([t, k]) => { const p = b[k]; return p ? [`${n}, ${t}`, int(p.bets), int(p.groups), `${sign(100 * p.claimedRoi, 2)}%`, roi(p)] : [`${n}, ${t}`, '0', '0', '–', 'no bets']; }))),
  spread: () => table(['Price distance from 0% or 100%, points', 'Volume by t0, shares', 'Used: older markets', 'Same method, newer markets', 'Order books today, $50 buy, median', 'Books today'], R.costModel.flat().map((c) => [c.pointsFrom0or100.replace('-', '–'), c.volume.replace('-', '–'), `${(100 * c.fitted.half).toFixed(2)}c${c.fitted.pooled ? ' ‡' : ''}`, `${(100 * c.newerPeriod.half).toFixed(2)}c`, c.live50.median == null ? '–' : `${(100 * c.live50.median).toFixed(2)}c`, int(c.live50.n)]), 2),
};

const seen = new Set();
const out = readFileSync(file, 'utf8').replace(/(<!-- table:(\w+) -->\n)[\s\S]*?(<!-- \/table -->)/g, (_, a, name, z) => {
  if (!T[name]) throw new Error(`no table called ${name}`);
  seen.add(name);
  return `${a}${T[name]()}\n${z}`;
});
writeFileSync(file, out);
console.log('filled', seen.size, 'tables; not used:', Object.keys(T).filter((k) => !seen.has(k)).join(', ') || 'none');
