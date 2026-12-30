// Would the website's own search do? Asks it for every search of a sample.
// It answers "too many requests" soon: ask for one page, and not twice.
//
//   node 04-website-search.mjs <sample> [pages]
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA, GAMMA, getJson, pool, requests } from './lib.mjs';

const [sample, pagesText = '1'] = process.argv.slice(2);
const { markets } = JSON.parse(readFileSync(path.join(DATA, `${sample}.json`), 'utf8'));
const rows = await pool(markets, 8, async (m) => {
  let events = 0;
  for (let page = 1; page <= Number(pagesText); page++) {
    const reply = await getJson(`${GAMMA}/public-search?q=${encodeURIComponent(m.search.text)}&limit_per_type=50&events_status=active&page=${page}`);
    const found = reply.events ?? [];
    events += found.length;
    if (found.some((e) => String(e.id) === String(m.eventId))) return { id: m.id, search: m.search.text, page, events };
    if (!reply.pagination?.hasMore || found.length === 0) return { id: m.id, search: m.search.text, page: null, events, end: true };
  }
  return { id: m.id, search: m.search.text, page: null, events, end: false };
});
const share = (test) => `${rows.filter(test).length} of ${rows.length} (${(100 * rows.filter(test).length / rows.length).toFixed(1)}%)`;
const summary = {
  sample, askedAt: new Date().toISOString(),
  pages: Number(pagesText), 'event found': share((r) => r.page != null),
  'event not in the complete answer': share((r) => r.page == null && r.end), 'further pages were not read': share((r) => r.page == null && !r.end),
  requests: requests.sent,
};
writeFileSync(path.join(DATA, `${sample}.website-search.json`), `${JSON.stringify({ summary, rows }, null, 1)}\n`);
console.log(summary);
