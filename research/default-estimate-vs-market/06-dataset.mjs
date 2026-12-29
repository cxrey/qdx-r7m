// Step 6: join prices, trades and outcomes into the analysis file, applying the filters
// in METHOD.md §2–§4. Output: data/observations.csv.gz, data/collection.json.
import { gzipSync } from 'node:zlib';
import { writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { RAW, DATA, readJsonl } from './lib.mjs';
import { SPLIT, TRAIN_FROM } from './constants.mjs';
import { marketPrice } from './analysis.mjs';

const MIN_VOLUME = 15_000;
const markets = new Map((await readJsonl(path.join(RAW, 'sample.jsonl'))).map((m) => [m.id, m]));
const trades = new Map((await readJsonl(path.join(RAW, 'trades.jsonl'))).map((r) => [r.id, r]));
const drops = {}, kept = {};
const drop = (o, why) => { const k = `${o.period}|${o.anchor}|${o.h}`; (drops[k] ??= {})[why] = ((drops[k] ??= {})[why] ?? 0) + 1; };

/** 1 = first outcome won, 0 = it lost, 0.5 = paid 50/50, null = anything else. */
function outcome(prices) {
  const [a, b] = prices ?? [];
  if (a >= 0.99 && b <= 0.01) return 1;
  if (a <= 0.01 && b >= 0.99) return 0;
  return Math.abs(a - 0.5) < 0.01 && Math.abs(b - 0.5) < 0.01 ? 0.5 : null;
}

const rows = [];
const prices = new Map((await readJsonl(path.join(RAW, 'prices.jsonl'))).map((r) => [r.id, r])); // last row per market
for (const r of prices.values()) {
  const m = markets.get(r.id), t = trades.get(r.id);
  const y = outcome(m.prices);
  for (const o of r.obs) {
    if (o.why) { drop(o, o.why); continue; }
    const period = o.t0 >= SPLIT ? 'test' : o.t0 >= TRAIN_FROM && m.closed < SPLIT ? 'train' : null;
    if (period !== o.period) { drop(o, 'snapshot falls outside the period'); continue; }
    const a = t?.at.find((x) => x.t0 === o.t0);
    if (!a) { drop(o, 'trades missing'); continue; }
    if (a.end === 'low volume' || (a.volTo != null && a.volTo < MIN_VOLUME)) { drop(o, 'under 15,000 shares by then'); continue; }
    if (!(o.p > 0 && o.p < 1)) { drop(o, 'price exactly 0 or 1'); continue; }
    if (y == null) { drop(o, 'not settled to 0, 1 or 50/50'); continue; }
    if (a.end === 'known' && !('last' in a)) throw new Error(`market ${m.id} has no last trade recorded: finish step 4 first`);
    const k = `${period}|${o.anchor}|${o.h}`; kept[k] = (kept[k] ?? 0) + 1;
    const f = m.feeSchedule;
    rows.push([m.id, period, o.anchor, o.h, o.t0, +((m[o.anchor] - o.t0) / 86400).toFixed(2), o.p, y, a.volTo == null ? '' : Math.round(a.volTo),
      a.hs == null ? '' : +a.hs.toFixed(5), a.n, a.last?.p ?? '', a.last ? +((o.t0 - a.last.t) / 3600).toFixed(1) : '', m.group, m.broad, m.cat, m.feesEnabled ? 1 : 0, f?.rate ?? '', f?.exponent ?? '', m.feeType ?? '', Math.round((m.end - m.closed) / 86400)]);
  }
}
// Every favourite at 80% or more that lost, with its question, so surprises can be read
const upsets = rows.map((r) => Object.assign([...r], { 6: marketPrice(r[6], r[11]).price })) // Deviation 3
  .filter((r) => r[7] !== 0.5 && (r[6] >= 0.8 ? r[7] === 0 : r[6] <= 0.2 && r[7] === 1))
  .map((r) => { const m = markets.get(r[0]); return { id: r[0], period: r[1], anchor: r[2], h: r[3], price: r[6], outcome: r[7], favouriteAt: +Math.max(r[6], 1 - r[6]).toFixed(4), volume: Math.round(m.vol), question: m.q, event: m.evTitle, slug: m.evSlug }; });
writeFileSync(path.join(DATA, 'surprises.json.gz'), gzipSync(JSON.stringify(upsets), { level: 9 }));
const head = 'id,period,anchor,h,t0,lead_days,price,outcome,volume_by_t0,half_spread,spread_pairs,last_trade,last_trade_age_h,group,broad_group,category,fees_enabled,fee_rate,fee_exponent,fee_type,closed_days_early';
const csv = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : v);
rows.sort((a, b) => a[4] - b[4] || String(a[0]).localeCompare(String(b[0])) || a[3] - b[3] || a[2].localeCompare(b[2]));
writeFileSync(path.join(DATA, 'observations.csv.gz'), gzipSync([head, ...rows.map((r) => r.map(csv).join(','))].join('\n') + '\n', { level: 9 }));
writeFileSync(path.join(DATA, 'collection.json'), JSON.stringify({ builtAt: new Date().toISOString(), population: JSON.parse(readFileSync(path.join(RAW, 'population.json'), 'utf8')), kept, drops }, null, 1));
console.log(rows.length, 'observations'); console.table(drops); console.log(kept);
