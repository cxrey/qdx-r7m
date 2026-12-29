// Step 2: choose the sample. Whole events (or matches) are drawn by a hash of their
// ID, at a fixed rate per horizon and period (METHOD.md §3), so every event has the
// same chance and markets of one event stay together. Prices and outcomes are not
// looked at. Output: raw/sample.jsonl.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { RAW, DAY, readJsonl } from './lib.mjs';
import { sampleUnit, groupOf, broadGroupOf, categoryOf } from './grouping.mjs';

export const SPLIT = Date.parse('2026-04-01T00:00:00Z') / 1000;
export const TRAIN_FROM = Date.parse('2024-01-01T00:00:00Z') / 1000;
export const LAST = Date.parse('2026-12-22T00:00:00Z') / 1000;
export const HORIZONS = [1, 7, 30];
export const RATES = { train: { 1: 0.05, 7: 0.15, 30: 0.6 }, test: { 1: 0.15, 7: 0.3, 30: 1 } };
const MIN_VOLUME = 15_000;

const u = (s) => createHash('sha256').update(`flb-test-1:${s}`).digest().readUInt32BE(0) / 2 ** 32;
const files = process.argv.slice(2).length ? process.argv.slice(2) : [path.join(RAW, 'markets.jsonl')];
const seen = new Set();
const out = [], pop = {};
let noTokens = 0, badDates = 0;

for (const f of files) for (const m of await readJsonl(f)) {
  if (m.vol < MIN_VOLUME || seen.has(m.id)) continue;
  seen.add(m.id);
  if (!m.end || !m.closed) { badDates++; continue; }
  if (m.tokens?.length !== 2) { noTokens++; continue; }
  const opened = m.accepting ?? m.start ?? m.created;
  const unit = sampleUnit(m), h01 = u(unit);
  const want = [];
  for (const anchor of ['end', 'closed']) for (const h of HORIZONS) {
    const T = m[anchor] - h * DAY;
    if (m[anchor] >= LAST || T < opened || T >= m.closed) continue;
    const period = T >= SPLIT ? 'test' : (T >= TRAIN_FROM && m.closed < SPLIT) ? 'train' : null;
    if (!period) continue;
    const p = pop[`${period}|${anchor}|${h}`] ??= { markets: 0, events: new Set(), sampledMarkets: 0, sampledEvents: new Set() };
    p.markets++; p.events.add(unit);
    if (h01 >= RATES[period][h]) continue;
    p.sampledMarkets++; p.sampledEvents.add(unit);
    want.push({ anchor, h, T, period });
  }
  if (want.length) out.push({ ...m, opened, unit, group: groupOf(m), broad: broadGroupOf(m), cat: categoryOf(m), want });
}
writeFileSync(path.join(RAW, 'sample.jsonl'), out.map((r) => JSON.stringify(r)).join('\n') + '\n');
const table = Object.fromEntries(Object.entries(pop).map(([k, p]) => [k, { markets: p.markets, events: p.events.size, sampledMarkets: p.sampledMarkets, sampledEvents: p.sampledEvents.size }]));
console.table(table);
writeFileSync(path.join(RAW, 'population.json'), JSON.stringify(table, null, 1));
console.log({ listedMarkets: seen.size, sampledMarkets: out.length, noTokens, badDates, groups: new Set(out.map((r) => r.group)).size });
