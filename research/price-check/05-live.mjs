// Runs the built app on the real website, reads its prices again and again, and
// has the checker judge them by what the website itself says at that moment.
//
//   NODE_USE_ENV_PROXY=1 node 05-live.mjs <folder with the built app> [minutes] [label]
//
// Offers come from this script's own requests for the order books, right before
// and right after it reads the screen. What the app can know about trades and
// earlier prices comes from listening to all that the website tells it. A price
// that does not fit is read again until it does, for 20 seconds. Every one is
// listed with the reason, if there is one, in data/live.<label>.json.gz.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { CLOB, DATA_API, GAMMA, chunks, getJson, loadGz, random, saveGz, sleep } from './lib.mjs';
import { openBrowser, readScreen } from './reader.mjs';
import { expected, judge } from './rules.mjs';
import { quoteOf, tokensOf } from './website.mjs';

const [dist, minutes = '30', label = 'fixed'] = process.argv.slice(2);
const MOVED = 3000; // the app shows live prices once a second, and the network takes time too (ms)
const SHOWN = 1000; // a price that is there for less than this may never be on screen (ms)
const rand = random(Number(process.env.SEED ?? 1));
const isOffer = (p) => Number(p) > 0 && Number(p) < 1;
const isClose = ({ bid, ask }) => isOffer(bid) && isOffer(ask) && Math.abs(ask - bid) <= 0.1 + 1e-9;
const key = (href, question) => `${decodeURIComponent(new URL(href).pathname.split('/').at(-1))}|${question}`;

// ── What the website tells the app ──
const known = new Map(); // id → { id, question, tokens, condition, quotes: [{ bid, ask, at, by }], reliable: [{ price, from, to }], listLast, listAt, trade, closedAt }
const byToken = new Map(); // token → { id, side }
const byKey = new Map(); // the link and the question, as on screen → id
const followed = new Set(); // the tokens that the app gets live prices of
const bookRequests = []; // { token, at, status }
const answers = {}; // status → how many

function tell(id, bid, ask, by) {
  const k = known.get(id);
  const tidy = (p) => (isOffer(p) ? Number(Number(p).toFixed(6)) : null); // 1 − 0.99 is not quite 0.01
  const quote = { bid: tidy(bid), ask: tidy(ask), at: Date.now(), by };
  const last = k.quotes.at(-1);
  if (last && last.bid === quote.bid && last.ask === quote.ask) return;
  if (last && isClose(last)) k.reliable.at(-1).to = quote.at;
  if (isClose(quote)) k.reliable.push({ price: (quote.bid + quote.ask) / 2, from: quote.at, to: null }); // null: still so
  if (k.reliable.length > 1000) k.reliable.shift();
  k.quotes.push(quote);
  if (k.quotes.length > 400) k.quotes.shift();
}
function noteMarket(m, slug) {
  const id = String(m.id);
  if (!known.has(id)) {
    const tokens = tokensOf(m).map(String);
    known.set(id, { id, question: m.question, tokens, condition: m.conditionId, quotes: [], reliable: [], listLast: null, listAt: 0, trade: null, closedAt: null });
    tokens.forEach((t, side) => byToken.set(t, { id, side }));
  }
  const k = known.get(id);
  k.end = Date.parse(m.endDate);
  byKey.set(`${slug || m.slug}|${m.question}`, id);
  if (m.closed) { if (!k.closedAt) Object.assign(k, { closedAt: Date.now(), closedBy: 'list' }); return; }
  // The website's list can be minutes behind its live connection: it is no news for a market that is followed there
  if (!(k.quotes.at(-1)?.by === 'live' && k.tokens.some((t) => followed.has(t)))) tell(id, m.bestBid ?? 0, m.bestAsk ?? 1, 'list');
  k.listLast = Number(m.lastTradePrice ?? 0);
  k.listAt = Date.now();
}
/** Every market in an answer, whatever is around it. */
function noteLists(body, slug) {
  if (Array.isArray(body)) { for (const x of body) noteLists(x, slug); return; }
  if (!body || typeof body !== 'object') return;
  if (body.question && body.conditionId) { noteMarket(body, body.events?.[0]?.slug ?? slug); return; }
  if (body.events) noteLists(body.events);
  if (body.markets) noteLists(body.markets, body.slug);
}
function noteTrade(token, price, at) {
  const { id, side } = byToken.get(String(token)) ?? {};
  if (!id || !isOffer(price)) return;
  const k = known.get(id);
  if (!k.trade || at > k.trade.at) k.trade = { price: side === 0 ? Number(price) : 1 - price, at, told: Date.now(), before: k.trade && { ...k.trade, before: null } };
}
function noteQuote(token, bid, ask, by) {
  const { id, side } = byToken.get(String(token)) ?? {};
  if (id) tell(id, ...(side === 0 ? [bid, ask] : [1 - ask, 1 - bid]), by);
}
function noteFrame(payload) {
  let events;
  try { events = [JSON.parse(payload)].flat(); } catch { return; }
  for (const e of events) {
    if (e.event_type === 'best_bid_ask') noteQuote(e.asset_id, e.best_bid, e.best_ask, 'live');
    if (e.event_type === 'price_change') for (const c of e.price_changes ?? []) if (c.best_bid != null && c.best_ask != null) noteQuote(c.asset_id, c.best_bid, c.best_ask, 'live');
    if (e.event_type === 'book') { const { bid, ask } = quoteOf(e); noteQuote(e.asset_id, bid ?? 0, ask ?? 1, 'live'); }
    if (e.event_type === 'last_trade_price') noteTrade(e.asset_id, e.price, Number(e.timestamp));
    if (e.event_type === 'market_resolved') for (const t of e.assets_ids ?? []) { const k = known.get(byToken.get(String(t))?.id); if (k && !k.closedAt) Object.assign(k, { closedAt: Date.now(), closedBy: 'live' }); }
  }
}

// ── The app, with everything it asks for passed on to the website ──
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const SITES = { gamma: GAMMA, clob: CLOB, data: DATA_API };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const api = url.pathname.match(/^\/(gamma|clob|data)-api(\/.*)$/);
  if (!api) {
    const file = path.join(path.resolve(dist), url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
    try { const data = await readFile(file); res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(data); } catch { res.writeHead(404).end(); }
    return;
  }
  const asked = Date.now();
  const stop = new AbortController();
  res.on('close', () => stop.abort());
  try {
    const body = req.method === 'POST' ? Buffer.concat(await req.toArray()) : undefined;
    const answer = await fetch(`${SITES[api[1]]}${api[2]}${url.search}`, { method: req.method, body, headers: { accept: 'application/json', ...(body && { 'content-type': 'application/json' }) }, signal: stop.signal });
    const text = await answer.text();
    answers[`${api[1]} ${answer.status}`] = (answers[`${api[1]} ${answer.status}`] ?? 0) + 1;
    if (api[2] === '/book') bookRequests.push({ token: url.searchParams.get('token_id'), at: Date.now(), status: answer.status, closed: (known.get(byToken.get(url.searchParams.get('token_id'))?.id)?.closedAt ?? Infinity) < asked - 1500 });
    const headers = Object.fromEntries(['content-type', 'retry-after', 'cache-control'].filter((h) => answer.headers.has(h)).map((h) => [h, answer.headers.get(h)]));
    res.writeHead(answer.status, headers).end(text);
    if (!answer.ok) return;
    const data = JSON.parse(text);
    if (api[1] === 'gamma') noteLists(data);
    if (api[2] === '/book') { const { bid, ask } = quoteOf(data); noteQuote(data.asset_id, bid ?? 0, ask ?? 1, 'book'); }
    if (api[2] === '/v2/trades') for (const t of data.data ?? []) noteTrade(t.token_id, t.price, t.timestamp * 1000);
  } catch (e) {
    if (!res.headersSent && !stop.signal.aborted) { answers[`${api[1]} failed`] = (answers[`${api[1]} failed`] ?? 0) + 1; console.log('not passed on:', api[1], e.message); }
    if (!res.headersSent) res.writeHead(502);
    res.end();
  }
});
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });

// ── Judging ──
/** The website's best offers now, in terms of Yes, by id. No order book: null. */
async function offers(ids) {
  const out = new Map(ids.map((id) => [id, null]));
  const books = (await Promise.all(chunks(ids, 100).map((part) => getJson(`${CLOB}/books`, { body: part.map((id) => ({ token_id: known.get(id).tokens[0] })) })))).flat();
  for (const b of books) out.set(byToken.get(String(b.asset_id)).id, { ...quoteOf(b), at: Date.now(), by: 'website' });
  return out;
}
/**
 * Judge a price as if these were the offers: strictly by the rules, or, with `lenient`, also by what was true a moment
 * ago. → { ok, errors, why }. Lenient allows two things, and `why` names them:
 *   - the trade before the newest one, if the app was told of the newest only a moment ago
 *   - as the earlier price, one before the last, if those since then were too short to be put on screen
 */
function verdict(p, quote, now, lenient = false) {
  const k = known.get(p.id);
  const justNow = lenient && k.trade?.told >= now - MOVED;
  const trades = [k.trade ? { last: k.trade.price, lastAt: k.trade.at } : null,
    // The list says no time. It counts if it came later and has another price
    !k.trade || k.listAt > k.trade.told ? { last: k.listLast, lastAt: null } : null,
    justNow && k.trade.before ? { last: k.trade.before.price, lastAt: k.trade.before.at, why: 'a newer trade a moment ago' } : null,
    justNow ? { last: k.listLast, lastAt: null, why: 'a newer trade a moment ago' } : null].filter(Boolean);
  const earlier = [];
  if (isClose(quote)) earlier.push({ seen: [] });
  else {
    const periods = k.reliable.map((x) => ({ ...x, to: x.to ?? now })).reverse(); // the newest first
    for (const [i, period] of periods.entries()) {
      const skipped = periods.slice(0, i); // they were too short, or they are over only since a moment ago
      if (skipped.some((x) => x.to < x.from)) { earlier.push({ seen: [period], why: 'a reliable price came right after it was read' }); continue; }
      const short = skipped.filter((x) => x.to - x.from < SHOWN).map((x) => x.to - x.from);
      earlier.push({ seen: [period], ...(i > 0 && { why: short.length ? `the reliable price after it was there for only ${Math.max(...short)} ms` : 'there was a reliable price until a moment ago' }) });
      if (!lenient || (period.to - period.from >= SHOWN && period.to < now - MOVED)) break;
    }
    if (earlier.length === 0) earlier.push({ seen: [] });
    else if (lenient && periods.every((x) => x.to - x.from < SHOWN || x.to >= now - MOVED)) earlier.push({ seen: [], why: 'the only reliable price until then was too short, or a moment ago' });
  }
  let first = null;
  for (const e of earlier) for (const { why, ...t } of trades) {
    const { errors } = judge({ ...p, truth: { ...quote, ...t, seen: e.seen }, now });
    if (errors.length === 0) return { ok: true, errors, why: [why, e.why].filter(Boolean) };
    first ??= errors;
  }
  return { ok: false, errors: first, why: [] };
}
const stats = { screens: 0, prices: 0, states: {}, right: 0, 'earlier price on hover': 0, 'last trades compared with the website': 0 };
const newestOf = new Map(); // id → { at: when it was asked, trade }
/** The newest trade that the website itself has, at most 20 seconds old. */
async function newestTrade(id) {
  if (!(newestOf.get(id)?.at > Date.now() - 20_000)) {
    const [t] = (await getJson(`${DATA_API}/v2/trades?condition=${known.get(id).condition}&limit=1`)).data ?? [];
    newestOf.set(id, { at: Date.now(), trade: t ? { price: byToken.get(String(t.token_id))?.side === 1 ? 1 - t.price : t.price, at: t.timestamp * 1000 } : null });
  }
  return newestOf.get(id).trade;
}
/** The last trade that is on screen, or appears for the pointer, in cents; null if there is none. */
const tradeShown = (p) => Number(`${p.text} ${p.hover}`.match(/([\d.]+)¢ last trade/)?.[1] ?? p.hover.match(/Last trade: ([\d.]+)¢/)?.[1] ?? NaN);
const differences = [];
const listOf = (screen, openId) => [
  ...screen.table.flatMap((r) => ['Yes', 'No'].map((side) => ({ id: byKey.get(key(r.href, r.question)), side, where: 'table', question: r.question, ...r[side] }))),
  ...(openId ? screen.panel.map((q) => ({ id: openId, question: known.get(openId).question, ...q })) : []),
].filter((p) => p.text.trim() !== '');

/** → the prices that do not fit, or fit only what was true a moment ago. */
async function look(page, view, openId, only) {
  const first = listOf(await readScreen(page), openId).filter((p) => p.id && (!only || only.has(`${p.id} ${p.side} ${p.where}`)));
  const ids = [...new Set(first.map((p) => p.id))].filter((id) => !known.get(id).closedAt);
  const before = await offers(ids);
  const screen = listOf(await readScreen(page), openId);
  const at = Date.now();
  const after = await offers(ids);
  const bad = [];
  for (const p of screen) {
    if (!before.has(p.id) || (only && !only.has(`${p.id} ${p.side} ${p.where}`))) continue;
    const k = known.get(p.id);
    if (k.closedAt) continue;
    const [a, b] = [before.get(p.id), after.get(p.id)].map((q) => q ?? { bid: null, ask: null });
    const results = [a, b].map((q) => verdict(p, q, at));
    if (!only) {
      stats.prices++;
      const { state } = expected(p.side, { ...a, last: k.trade?.price ?? k.listLast, seen: [] });
      stats.states[state] = (stats.states[state] ?? 0) + 1;
    }
    if (!only && /\bwas [\d.]+¢ at/.test(p.hover)) stats['earlier price on hover']++;
    const shown = tradeShown(p);
    if (results.some((r) => r.ok)) {
      const newest = shown >= 0 ? await newestTrade(p.id) : null;
      if (newest && !only) stats['last trades compared with the website']++;
      // Its list of trades can be behind its live connection, which the app follows too
      if (!newest || newest.at <= (k.trade?.at ?? 0) || Math.abs(shown - 100 * (p.side === 'No' ? 1 - newest.price : newest.price)) <= 0.0051) { if (!only) stats.right++; continue; }
      bad.push({ ...p, view, at, website: { trade: newest }, told: [], trade: k.trade, listLast: k.listLast, moved: newest.at > at - 60_000 ? 'the website had a new trade less than a minute ago' : null, errors: [`trade: the newest on the website is another one, ${new Date(newest.at).toISOString()}`] });
      continue;
    }
    // What the app was told in the last moments, and whether the price fits that
    const recent = k.quotes.filter((q, i) => (k.quotes[i + 1]?.at ?? Infinity) >= at - MOVED && q.at <= at + 500);
    const fits = [a, b].map((q) => verdict(p, q, at, true)).find((r) => r.ok); // the offers are right
    const then = !fits && recent.map((q) => verdict(p, q, at, true)).find((r) => r.ok);
    const moved = fits ? fits.why.join(', and ') : then ? ['the offers changed while it was read', ...then.why].join(', and ') : null;
    bad.push({ ...p, view, at, website: [a, b].map(({ bid, ask }) => [bid, ask]), told: k.quotes.slice(-6).map((q) => [q.bid, q.ask, q.at - at, q.by]), trade: k.trade && { price: k.trade.price, at: new Date(k.trade.at).toISOString(), told: k.trade.told - at }, listLast: k.listLast,
      reliable: k.reliable.slice(-5).map((x) => [x.price, x.from - at, x.to && x.to - at]), errors: results[0].errors.map((e) => `${e.code}: ${e.message}`), moved });
  }
  if (!only) stats.screens++;
  return bad;
}
/** Look at the screen; a price that does not fit is looked at again until it does. */
async function check(page, view, openId) {
  const found = await look(page, view, openId);
  let bad = found.filter((p) => !p.moved);
  const from = Date.now();
  while (bad.length > 0 && Date.now() - from < 20_000) {
    await sleep(700);
    const still = await look(page, view, openId, new Set(bad.map((p) => `${p.id} ${p.side} ${p.where}`)));
    const names = new Set(still.map((p) => `${p.id} ${p.side} ${p.where}`));
    for (const p of bad) if (!names.has(`${p.id} ${p.side} ${p.where}`)) p.rightAfter = Date.now() - p.at;
    bad = bad.filter((p) => names.has(`${p.id} ${p.side} ${p.where}`));
  }
  for (const p of found) {
    p.reason = p.moved ?? (p.rightAfter != null ? 'later than the website' : 'NOT EXPLAINED');
    differences.push(p);
    console.log(`${new Date(p.at).toISOString().slice(11, 19)} ${view}: ${p.id} ${p.side} ${p.where} “${p.text.replace(/\s+/g, ' ')}” website ${JSON.stringify(p.website)} → ${p.reason}${p.rightAfter != null ? ` (right after ${p.rightAfter} ms)` : ''}${p.moved ? '' : `\n     reliable ${JSON.stringify(p.reliable)} told ${JSON.stringify(p.told)} trade ${JSON.stringify(p.trade)} list ${p.listLast}\n     ${p.errors.join('\n     ')}`}`);
  }
}

// ── A person using the app ──
const { browser, context } = await openBrowser({ height: 1100, proxy: process.env.HTTPS_PROXY });
await context.grantPermissions(['clipboard-read', 'clipboard-write']);
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('websocket', (ws) => {
  ws.on('framereceived', ({ payload }) => noteFrame(String(payload)));
  ws.on('framesent', ({ payload }) => {
    if (!String(payload).startsWith('{')) return;
    const { operation, assets_ids = [] } = JSON.parse(payload);
    for (const t of assets_ids) if (operation === 'unsubscribe') followed.delete(String(t)); else followed.add(String(t));
  });
  ws.on('close', () => followed.clear());
});
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForSelector('.market-row', { timeout: 60_000 });
await page.getByText('Live', { exact: true }).first().waitFor({ timeout: 60_000 });
await sleep(4000);
const box = page.getByPlaceholder(/Search markets/);
const scrollTo = (part) => page.evaluate((to) => {
  let el = document.querySelector('.market-row');
  while (el && !(el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY !== 'visible' && el.querySelectorAll('.market-row').length > 1)) el = el.parentElement;
  if (el) el.scrollTop = to * (el.scrollHeight - el.clientHeight);
}, part);
const lowest = page.locator('input[type=text]:not([placeholder])').first();
await lowest.click();
await page.keyboard.press('Control+A');
await page.keyboard.type('0');
await page.keyboard.press('Enter');

const sample = loadGz('first.json.gz').markets.filter(({ event }) => event);
const views = {
  async table() {
    await box.fill('');
    await scrollTo(rand());
    await sleep(3500);
    for (let i = 0; i < 4; i++) { await check(page, 'table'); await sleep(6000); }
  },
  async search() {
    const words = sample[Math.floor(rand() * sample.length)].market.question.match(/[A-Za-z]{4,}/g) ?? ['will'];
    await box.fill(words[Math.floor(rand() * words.length)]);
    await sleep(4500);
    for (let i = 0; i < 3; i++) { await check(page, 'search'); await sleep(5000); }
  },
  async link() {
    const { market, event } = sample[Math.floor(rand() * sample.length)];
    await page.evaluate((t) => navigator.clipboard.writeText(t), `https://polymarket.com/event/${event.slug}/${market.slug}`);
    await box.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Control+V');
    const open = await page.waitForFunction((question) => document.querySelector('h2.truncate')?.closest('.market-row')?.querySelector('a')?.textContent === question, market.question, { timeout: 12_000 }).catch(() => null);
    if (!open || known.get(String(market.id))?.closedAt) { stats.notOpened = (stats.notOpened ?? 0) + 1; return; } // closed since the sample was drawn
    stats.opened = (stats.opened ?? 0) + 1;
    await sleep(3500);
    for (let i = 0; i < 2; i++) { await check(page, 'link', String(market.id)); await sleep(3000); }
  },
};
/** Markets that end within minutes: their offers go far apart or away, and then they close, on screen. */
async function closing() {
  const time = /\d+:\d+[AP]M-\d+:\d+[AP]M/;
  const next = () => [...known.values()].filter((k) => !k.closedAt && k.end > Date.now() + 90_000 && k.end < Date.now() + 8 * 60_000 && time.test(k.question)).sort((a, b) => a.end - b.end)[0];
  await box.fill('up or down'); // a search downloads the list of all open markets
  for (let i = 0; i < 40 && !next(); i++) await sleep(1000);
  const soon = next();
  if (!soon) { console.log('no market ends soon'); return; }
  await box.fill(soon.question.match(time)[0]);
  await sleep(4000);
  const watched = new Set((await readScreen(page)).table.map((r) => byKey.get(key(r.href, r.question))));
  console.log(`closing: ${watched.size} markets such as “${soon.question}”, which ends in ${Math.round((soon.end - Date.now()) / 1000)} s`);
  while (Date.now() < soon.end + 150_000) { await check(page, 'closing'); await sleep(6000); }
  stats['closed while on screen'] = (stats['closed while on screen'] ?? 0) + [...watched].filter((id) => known.get(id)?.closedAt).length;
}
const from = Date.now();
const until = from + Number(minutes) * 60_000;
for (const part of [0, 0.5]) {
  await closing();
  for (let i = 0; Date.now() < from + (until - from) * (part + 0.5); i++) await views[['table', 'link', 'search', 'link'][i % 4]]();
}

// ── What came out ──
const asked = Map.groupBy(bookRequests, (r) => r.token);
const useless = { 'requests for order books': bookRequests.length, 'answered that there is none': bookRequests.filter((r) => r.status === 404).length,
  'for a closed market': bookRequests.filter((r) => r.closed).length,
  // Which ones, and how the website had said that the market was closed
  which: bookRequests.filter((r) => r.closed || r.status === 404).map((r) => { const k = known.get(byToken.get(r.token)?.id); return { id: k?.id, question: k?.question, status: r.status, at: new Date(r.at).toISOString(), 'closed before (ms)': k?.closedAt && r.at - k.closedAt, by: k?.closedBy, 'got live prices': k?.quotes.some((q) => q.by === 'live') }; }),
  'again after that answer': [...asked.values()].reduce((n, list) => { const i = list.findIndex((r) => r.status === 404); return n + (i < 0 ? 0 : list.length - i - 1); }, 0) };
for (const d of differences) d.reason = d.reason.replace(/\d+ ms$/, 'a moment');
const reasons = Object.fromEntries(Object.entries(Object.groupBy(differences, (d) => d.reason)).map(([r, list]) => [r, list.length]));
const summary = { from: new Date(from).toISOString(), minutes: Number(((Date.now() - from) / 60_000).toFixed(1)), ...stats, 'markets known': known.size, reasons, 'latest to be right (ms)': Math.max(0, ...differences.map((d) => d.rightAfter ?? 0)), useless, answers, pageErrors };
saveGz(`live.${label}.json.gz`, { ...summary, differences });
console.log(JSON.stringify(summary, null, 1));
await browser.close();
server.closeAllConnections();
server.close();
