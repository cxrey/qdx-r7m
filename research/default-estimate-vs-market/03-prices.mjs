// Step 3: the market price at each decision time. For every sampled market, takes the
// last midpoint snapshot at or before "anchor − h days" (METHOD.md §2). Later snapshots
// are never stored. Output: raw/prices.jsonl. Resumable.
import path from 'node:path';
import { RAW, DAY, DATA_API, getJson, pool, readJsonl, appendJsonl } from './lib.mjs';

const OUT = path.join(RAW, 'prices.jsonl');
// Done = every wanted time is stored. If the sample grew, a market is fetched again; readers use its last row.
const key = (o) => `${o.anchor}|${o.h}`;
const have = new Map((await readJsonl(OUT)).map((r) => [r.id, new Set(r.obs.map(key))]));
const todo = (await readJsonl(path.join(RAW, 'sample.jsonl'))).filter((m) => !m.want.every((w) => have.get(m.id)?.has(key(w))));
console.log(`${have.size} stored, ${todo.length} to fetch`);
const STALE = DAY;
let n = 0, buf = [];

await pool(todo, 40, async (m) => {
  let rows = [], cursor = null;
  do {
    const x = await getJson(`${DATA_API}/prices-history?token_id=${m.tokens[0]}&interval=all&bucket_seconds=21600`
      + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''));
    rows.push(...x.data);
    cursor = x.pagination?.has_more ? x.pagination.next_cursor : null;
  } while (cursor);
  // resolution_seconds = 0 marks the settlement price, not a snapshot
  rows = rows.filter((r) => r.resolution_seconds > 0).sort((a, b) => a.timestamp - b.timestamp);
  const obs = m.want.map((w) => {
    let hit = null;
    for (const r of rows) { if (r.timestamp > w.T) break; hit = r; }
    const why = !hit ? 'no snapshot' : w.T - hit.timestamp > STALE ? 'stale'
      : hit.timestamp < m.opened ? 'before open' : hit.timestamp >= m.closed ? 'after close' : null;
    return { ...w, t0: hit?.timestamp ?? null, p: hit?.price ?? null, why };
  });
  buf.push({ id: m.id, obs });
  if (buf.length >= 200) { appendJsonl(OUT, buf); buf = []; }
  if (++n % 10000 === 0) console.log(n);
});
appendJsonl(OUT, buf);
console.log('done', n);
