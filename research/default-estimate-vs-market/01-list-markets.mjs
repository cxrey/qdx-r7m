// Step 1: metadata of every closed Polymarket market whose scheduled end date is
// in the study window and whose final volume is at least MIN_VOLUME.
// Output: raw/markets.jsonl (one slim row per market). Resumable by day.
import { existsSync, readFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { GAMMA, RAW, DAY, getJson, pool, appendJsonl, toUnix } from './lib.mjs';

const FROM = process.env.FROM ?? '2023-01-01';
const TO = process.env.TO ?? '2026-12-22';
const MIN_VOLUME = Number(process.env.MIN_VOLUME ?? 1000);
const OUT = path.join(RAW, 'markets.jsonl');
const DONE = path.join(RAW, 'markets.done');
const done = new Set(existsSync(DONE) ? readFileSync(DONE, 'utf8').split('\n') : []);
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

function slim(m) {
  const e = m.events?.[0] ?? {};
  return {
    id: m.id, cid: m.conditionId, q: m.question, slug: m.slug, git: m.groupItemTitle ?? null,
    created: toUnix(m.createdAt), start: toUnix(m.startDate), accepting: toUnix(m.acceptingOrdersTimestamp),
    end: toUnix(m.endDate), closed: toUnix(m.closedTime), gameStart: toUnix(m.gameStartTime),
    outcomes: parse(m.outcomes), prices: parse(m.outcomePrices)?.map(Number) ?? null,
    vol: m.volumeNum, tokens: parse(m.clobTokenIds), version: m.version ?? null, book: m.enableOrderBook ?? null,
    negRisk: m.negRisk ?? false, nrId: m.negRiskMarketID || null,
    feesEnabled: m.feesEnabled ?? null, feeType: m.feeType ?? null, feeSchedule: m.feeSchedule ?? null,
    category: m.category ?? null, tags: m.tags?.map((t) => t.slug) ?? null, uma: m.umaResolutionStatuses ?? null,
    ev: e.id ?? null, evSlug: e.slug ?? null, evTitle: e.title ?? null, evVol: e.volume ?? null,
    series: e.series?.[0]?.slug ?? e.seriesSlug ?? null, gameId: e.gameId ?? null, evStart: toUnix(e.startTime),
  };
}

const days = [];
for (let t = Date.parse(`${FROM}T00:00:00Z`) / 1000; t < Date.parse(`${TO}T00:00:00Z`) / 1000; t += DAY) days.push(t);
const iso = (t) => new Date(t * 1000).toISOString().slice(0, 19) + 'Z';
let total = 0, shortLived = 0, finished = 0;

await pool(days.filter((d) => !done.has(iso(d))), 8, async (d) => {
  const rows = [];
  let cursor = null;
  do {
    // end_date_max is inclusive, so stop one second short of the next day
    let url = `${GAMMA}/markets/keyset?limit=100&closed=true&include_tag=true&volume_num_min=${MIN_VOLUME}`
      + `&end_date_min=${iso(d)}&end_date_max=${iso(d + DAY - 1)}`;
    if (cursor) url += `&after_cursor=${encodeURIComponent(cursor)}`;
    const page = await getJson(url);
    for (const m of page.markets ?? []) {
      const s = slim(m);
      // A market that opened less than a day before both its scheduled end and its
      // close has no price at any horizon; count it, don't store it.
      const opened = s.accepting ?? s.start ?? s.created;
      if (opened != null && Math.max(s.end ?? 0, s.closed ?? 0) - opened < DAY) { shortLived++; continue; }
      rows.push(s);
    }
    cursor = page.markets?.length ? page.next_cursor : null;
  } while (cursor);
  appendJsonl(OUT, rows);
  appendFileSync(DONE, iso(d) + '\n');
  total += rows.length;
  if (++finished % 50 === 0) console.log(`${finished} days, ${total} markets kept, ${shortLived} short-lived skipped`);
});
console.log(`done: ${total} kept, ${shortLived} short-lived skipped`);
