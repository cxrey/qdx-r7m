// Draws open markets at random from the website and writes what to type for each.
//
//   node 01-sample.mjs <name> <count> <seed> [name of a sample to stay away from]
//
// Every number between the lowest and the highest market ID is equally likely to
// be drawn, and those that are not an open market are thrown away. So every open
// market has the same chance, whatever its volume, and no list, order or volume
// limit of the app is involved.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA, GAMMA, EVENT_VOLUME_LIMIT, getJson, pool, random, requests, searchFor } from './lib.mjs';

const [name, countText, seedText, avoid] = process.argv.slice(2);
const count = Number(countText);
const seed = Number(seedText);
if (!name || !(count > 0) || !Number.isInteger(seed)) throw new Error('usage: node 01-sample.mjs <name> <count> <seed> [avoid]');
const rand = random(seed);
const used = new Set(avoid ? JSON.parse(readFileSync(path.join(DATA, `${avoid}.json`), 'utf8')).markets.map((m) => m.id) : []);

const edge = async (ascending) => Number((await getJson(`${GAMMA}/markets?closed=false&order=id&ascending=${ascending}&limit=1`))[0].id);
const [lowest, highest] = [await edge(true), await edge(false)];

const drawn = new Set();
const found = new Map();
const leftOut = { inactive: 0, archived: 0, 'event closed': 0, 'in the other sample': 0 };
while (found.size < count) {
  // 100 IDs is the most one request takes. Whole rounds only: stopping in the
  // middle of one would favour the requests that were answered first.
  const batches = Array.from({ length: 80 }, () => {
    const ids = [];
    while (ids.length < 100) {
      const id = lowest + Math.floor(rand() * (highest - lowest + 1));
      if (!drawn.has(id)) { drawn.add(id); ids.push(id); }
    }
    return ids;
  });
  const replies = await pool(batches, 8, (ids) => getJson(`${GAMMA}/markets?closed=false&limit=100&include_tag=true&${ids.map((id) => `id=${id}`).join('&')}`));
  for (const m of replies.flat()) {
    const event = m.events?.[0];
    if (m.active === false) leftOut.inactive++;
    else if (m.archived === true) leftOut.archived++;
    else if (event?.closed === true) leftOut['event closed']++;
    else if (used.has(String(m.id))) leftOut['in the other sample']++;
    else found.set(String(m.id), m);
  }
}

const chosen = [...found.values()].sort((a, b) => Number(a.id) - Number(b.id));
for (let i = chosen.length - 1; i > 0; i--) { // shuffle, then take the first `count`
  const j = Math.floor(rand() * (i + 1));
  [chosen[i], chosen[j]] = [chosen[j], chosen[i]];
}
const eventIds = [...new Set(chosen.slice(0, count).map((m) => m.events?.[0]?.id).filter(Boolean))];
const parts = Array.from({ length: Math.ceil(eventIds.length / 20) }, (_, i) => eventIds.slice(i * 20, i * 20 + 20));
const events = new Map((await pool(parts, 4, (ids) => getJson(`${GAMMA}/events?limit=100&${ids.map((id) => `id=${id}`).join('&')}`))).flat().map((e) => [e.id, e]));

const markets = chosen.slice(0, count).map((m) => {
  const event = events.get(m.events?.[0]?.id) ?? m.events?.[0] ?? {};
  const tags = (event.tags ?? m.tags ?? []).map((t) => t.slug);
  const market = {
    id: String(m.id), question: m.question, eventId: event.id ?? null, eventTitle: event.title ?? null,
    eventVolume: Number(event.volume ?? 0), volume: Number(m.volume ?? 0), sports: tags.includes('sports') || tags.includes('esports'), endDate: m.endDate ?? null,
    acceptingOrders: m.acceptingOrders ?? null,
  };
  return { ...market, search: searchFor(market, rand) };
});

const summary = {
  markets: markets.length,
  'in an event below the limit': markets.filter((m) => m.eventVolume < EVENT_VOLUME_LIMIT).length,
  sports: markets.filter((m) => m.sports).length,
  'words from the question': markets.filter((m) => m.search.from === 'question').length,
  'words from the event': markets.filter((m) => m.search.from === 'event').length,
};
const openMarkets = Math.round(((found.size + leftOut['in the other sample']) / drawn.size) * (highest - lowest + 1));
writeFileSync(path.join(DATA, `${name}.json`), `${JSON.stringify({ drawnAt: new Date().toISOString(), seed, idsDrawn: drawn.size, openMarketsEstimate: openMarkets, leftOut, summary, markets }, null, 1)}\n`);
console.log({ seed, idsDrawn: drawn.size, openMarkets, leftOut, ...summary, requests: requests.sent });
