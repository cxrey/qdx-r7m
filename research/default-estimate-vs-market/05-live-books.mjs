// Step 5: a check on the cost model, not an input to it (METHOD.md §9). Takes a random
// sample of markets open today and measures, on the real order book, what a $50 and a $100
// buy of the favourite costs above the midpoint. Output: data/live-books.json.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { GAMMA, CLOB, DATA, getJson, pool } from './lib.mjs';

const N = 3000;
const u = (s) => createHash('sha256').update(`live:${s}`).digest().readUInt32BE(0);
const open = [];
let cursor = null;
do {
  const x = await getJson(`${GAMMA}/markets/keyset?limit=100&closed=false&volume_num_min=15000${cursor ? `&after_cursor=${encodeURIComponent(cursor)}` : ''}`);
  for (const m of x.markets) if (m.acceptingOrders && m.clobTokenIds) open.push({ id: m.id, vol: m.volumeNum, tok: JSON.parse(m.clobTokenIds)[0] });
  cursor = x.markets.length ? x.next_cursor : null;
} while (cursor);
open.sort((a, b) => u(a.id) - u(b.id));

/** Average price above `mid` paid for `dollars`, walking the offers; null if they run out. */
function slip(levels, mid, dollars) {
  let left = dollars, shares = 0;
  for (const l of levels) {
    const n = Math.min(l.size, left / l.price);
    shares += n; left -= n * l.price;
    if (left <= 1e-9) return dollars / shares - mid;
  }
  return null;
}

const r5 = (v) => (v == null ? null : +v.toFixed(5));
const rows = [];
let noBook = 0;
await pool(open.slice(0, N), 24, async (m) => {
  let b;
  try { b = await getJson(`${CLOB}/book?token_id=${m.tok}`); } catch { noBook++; return; }
  const bids = (b.bids ?? []).map((l) => ({ price: +l.price, size: +l.size })).sort((x, y) => y.price - x.price);
  const asks = (b.asks ?? []).map((l) => ({ price: +l.price, size: +l.size })).sort((x, y) => x.price - y.price);
  if (!bids.length || !asks.length) { noBook++; return; }
  const mid = (bids[0].price + asks[0].price) / 2;
  const yesFav = mid >= 0.5;
  const offers = yesFav ? asks : bids.map((l) => ({ price: 1 - l.price, size: l.size }));
  const favMid = yesFav ? mid : 1 - mid;
  rows.push({ vol: Math.round(m.vol), mid: +mid.toFixed(4), half: +((asks[0].price - bids[0].price) / 2).toFixed(5), s50: r5(slip(offers, favMid, 50)), s100: r5(slip(offers, favMid, 100)) });
});
writeFileSync(path.join(DATA, 'live-books.json'), JSON.stringify({ takenAt: new Date().toISOString(), openMarkets: open.length, sampled: Math.min(N, open.length), noTwoSidedBook: noBook, rows }));
console.log(open.length, 'open;', rows.length, 'books;', noBook, 'without a two-sided book');
