// Step 4: from the trade list, for each observation (METHOD.md §2, §8):
//   volTo  shares traded by t0 = final volume − shares traded after t0
//   hs     half-spread from taker buys paired with taker sells in the 24 h before t0
//   last   the last trade at or before t0: { p: YES price, t: time } (Deviation 3)
// Trades come newest first, so paging stops as soon as every observation is settled.
// Output: raw/trades.jsonl. Resumable.
import path from 'node:path';
import { RAW, DAY, DATA_API, trouble, getJson, pool, readJsonl, appendJsonl } from './lib.mjs';

const MIN_VOLUME = 15_000;
const MAX_TRADES_AFTER = 15_000; // more than this after t0: taken to qualify
const ENOUGH = 1000;             // trades before t0 that are plenty for a spread
const PAIR_S = 1800;
const OUT = path.join(RAW, 'trades.jsonl');

/** Mean of (buy − sell)/2 over trades paired with the nearest opposite one, in YES prices. */
export function halfSpread(trades) {
  const t = [...trades].sort((a, b) => a.t - b.t);
  let sum = 0, n = 0;
  for (let i = 0; i < t.length; i++) {
    let best = null;
    for (const step of [-1, 1]) {
      for (let j = i + step; j >= 0 && j < t.length; j += step) {
        const gap = Math.abs(t[j].t - t[i].t);
        if (gap > PAIR_S || (best && gap >= best.gap)) break;
        if (t[j].d !== t[i].d) { best = { gap, j }; break; }
      }
    }
    if (best) { sum += (t[i].d * (t[i].p - t[best.j].p)) / 2; n++; }
  }
  return n ? { hs: sum / n, n } : { hs: null, n: 0 };
}

async function measure(m, times) {
  const st = times.map((t0) => ({ t0, after: 0, nAfter: 0, win: [], last: null, end: null }));
  let cursor = null, pages = 0, total = 0, all = false;
  const open = () => st.filter((s) => !s.end);
  while (open().length) {
    const x = await getJson(`${DATA_API}/trades?condition=${m.cid}&limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    pages++;
    for (const r of x.data) {
      total += r.size;
      const yes = r.outcome_index === 0;
      for (const s of st) {
        if (r.timestamp > s.t0) { s.after += r.size; s.nAfter++; }
        else s.last ??= { p: +(yes ? r.price : 1 - r.price).toFixed(6), t: r.timestamp }; // newest first
        if (r.timestamp <= s.t0 && r.timestamp > s.t0 - DAY && s.win.length < ENOUGH) s.win.push({ t: r.timestamp, p: yes ? r.price : 1 - r.price, d: (r.side === 'BUY') === yes ? 1 : -1 });
      }
    }
    const oldest = x.data.at(-1)?.timestamp ?? -Infinity;
    cursor = x.pagination?.has_more && x.data.length ? x.pagination.next_cursor : null;
    all = !cursor;
    for (const s of open()) {
      if (m.vol - s.after < MIN_VOLUME) s.end = 'low volume';
      else if (all || oldest <= s.t0 - DAY || s.win.length >= ENOUGH) s.end = 'known';
      else if (s.nAfter > MAX_TRADES_AFTER) s.end = 'assumed';
    }
  }
  return {
    id: m.id, pages, total: all ? total : null,
    at: st.map((s) => ({ t0: s.t0, end: s.end, volTo: s.end === 'assumed' ? null : m.vol - s.after, last: s.last, ...(s.end === 'known' ? halfSpread(s.win) : { hs: null, n: 0 }) })),
  };
}

if (process.argv[1]?.endsWith('04-trades.mjs')) {
  const byId = new Map((await readJsonl(path.join(RAW, 'sample.jsonl'))).map((m) => [m.id, m]));
  // A stored time counts as done unless it qualifies on volume and was stored before `last` was recorded
  const done = (a) => a.end !== 'known' || a.volTo < MIN_VOLUME || 'last' in a;
  const have = new Map((await readJsonl(OUT)).map((r) => [r.id, new Set(r.at.filter(done).map((a) => a.t0))]));
  const latest = new Map((await readJsonl(path.join(RAW, 'prices.jsonl'))).map((r) => [r.id, r])); // last row per market
  const todo = [...latest.values()]
    .map((r) => ({ m: byId.get(r.id), times: [...new Set(r.obs.filter((o) => !o.why).map((o) => o.t0))] }))
    .filter((r) => r.m && r.times.length && !r.times.every((t) => have.get(r.m.id)?.has(t)))
    .slice(0, Number(process.env.LIMIT ?? Infinity));
  console.log(`${have.size} stored, ${todo.length} to do`);
  let n = 0, pages = 0;
  const t = Date.now();
  await pool(todo, 60, async ({ m, times }) => {
    const r = await measure(m, times);
    appendJsonl(OUT, [r]);
    pages += r.pages;
    if (++n % 5000 === 0) console.log(n, `${(pages / n).toFixed(1)} pages each, ${(pages / ((Date.now() - t) / 1000)).toFixed(0)} requests/s`, trouble);
  });
  console.log('done', n, 'markets', pages, 'requests', Math.round((Date.now() - t) / 1000), 's');
}
