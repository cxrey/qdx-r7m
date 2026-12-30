// Draws open markets at random from the website and saves everything the app
// can ask for about their prices.
//
//   node 01-sample.mjs <name> <count> <seed> [names of samples to stay away from]
//
// Every number between the lowest and the highest market ID is equally likely
// to be drawn, and those that are not an open market are thrown away. So every
// open market has the same chance, whatever its volume, and no list, order or
// volume limit of the app is involved.
//
// Saves data/<name>.json.gz: { drawnAt, seed, markets: [{ market, event, books }] }
//   market: as the website sends it, with its event's tags; event: its event without markets
//   books: the order book of each of its tokens, read a few seconds later
import { CLOB, GAMMA, chunks, getJson, loadGz, pool, random, requests, saveGz } from './lib.mjs';

const [name, countText, seedText, ...avoid] = process.argv.slice(2);
const count = Number(countText);
const seed = Number(seedText);
if (!name || !(count > 0) || !Number.isInteger(seed)) throw new Error('usage: node 01-sample.mjs <name> <count> <seed> [avoid...]');
const rand = random(seed);
const used = new Set(avoid.flatMap((other) => loadGz(`${other}.json.gz`).markets.map(({ market }) => String(market.id))));

const edge = async (ascending) => Number((await getJson(`${GAMMA}/markets?closed=false&order=id&ascending=${ascending}&limit=1`))[0].id);
const [lowest, highest] = [await edge(true), await edge(false)];

const drawn = new Set();
const found = new Map();
const leftOut = { inactive: 0, archived: 0, 'event closed': 0, 'in another sample': 0 };
while (found.size < count) {
  // Whole rounds only: stopping in the middle of one would favour the requests that were answered first
  const batches = Array.from({ length: 80 }, () => {
    const ids = [];
    while (ids.length < 100) {
      const id = lowest + Math.floor(rand() * (highest - lowest + 1));
      if (!drawn.has(id)) { drawn.add(id); ids.push(id); }
    }
    return ids;
  });
  const replies = await pool(batches, 6, (ids) => getJson(`${GAMMA}/markets?closed=false&limit=100&include_tag=true&${ids.map((id) => `id=${id}`).join('&')}`));
  for (const m of replies.flat()) {
    if (m.active === false) leftOut.inactive++;
    else if (m.archived === true) leftOut.archived++;
    else if (m.events?.[0]?.closed === true) leftOut['event closed']++;
    else if (used.has(String(m.id))) leftOut['in another sample']++;
    else found.set(String(m.id), m);
  }
  console.log(`${found.size} open markets among ${drawn.size} IDs`);
}

const chosen = [...found.values()].sort((a, b) => Number(a.id) - Number(b.id));
for (let i = chosen.length - 1; i > 0; i--) { // shuffle, then take the first `count`
  const j = Math.floor(rand() * (i + 1));
  [chosen[i], chosen[j]] = [chosen[j], chosen[i]];
}
const ids = chosen.slice(0, count).map((m) => String(m.id));

// Again, all within a few seconds: their events, the markets and the books
const eventIds = [...new Set(chosen.slice(0, count).map((m) => m.events?.[0]?.id).filter(Boolean))];
const events = new Map((await pool(chunks(eventIds, 20), 4, (part) => getJson(`${GAMMA}/events?limit=100&${part.map((id) => `id=${id}`).join('&')}`))).flat()
  .map(({ markets: _markets, ...event }) => [event.id, event]));
const drawnAt = new Date().toISOString();
const now = new Map((await pool(chunks(ids, 100), 4, (part) => getJson(`${GAMMA}/markets?closed=false&limit=100&include_tag=true&${part.map((id) => `id=${id}`).join('&')}&_=${Date.now()}`))).flat().map((m) => [String(m.id), m]));
const tokensOf = (m) => (m.version === 'v2' ? m.positionIds : JSON.parse(m.clobTokenIds ?? '[]')) ?? [];
const kept = ids.filter((id) => now.has(id)); // a few may have closed since they were drawn
const books = new Map((await pool(chunks(kept.flatMap((id) => tokensOf(now.get(id))), 100), 4,
  (part) => getJson(`${CLOB}/books`, { body: part.map((token_id) => ({ token_id })) }))).flat().map((b) => [b.asset_id, b]));

const markets = kept.map((id) => {
  const { events: own, ...market } = now.get(id);
  return { market, event: events.get(own?.[0]?.id) ?? own?.[0] ?? null, books: tokensOf(market).map((t) => books.get(t) ?? null) };
});
const openMarketsEstimate = Math.round(((found.size + leftOut['in another sample']) / drawn.size) * (highest - lowest + 1));
saveGz(`${name}.json.gz`, { drawnAt, seed, idsDrawn: drawn.size, openMarketsEstimate, leftOut, markets });
console.log({ markets: markets.length, 'closed since': ids.length - kept.length, openMarketsEstimate, leftOut,
  'never traded': markets.filter(({ market }) => !(Number(market.volume) > 0)).length,
  'without a book': markets.filter(({ books: b }) => b.some((x) => !x)).length, requests: requests.sent });
