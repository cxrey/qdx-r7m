// Runs the built app on a saved sample in a real browser, reads every price it
// shows and has the checker judge it.
//
//   node 03-replay.mjs <sample> <folder with the built app> <label>
//
// Each market is shown in every way the app has: the table, a search for words,
// a pasted link (then also the opened market), with the list alone, after a
// live update, and while the live connection does not work and the app polls.
// Writes data/<sample>.<label>.json. Every market has to have been read in every way
// that shows it: a price that was never read proves nothing.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA, loadGz, sleep } from './lib.mjs';
import { openBrowser, readScreen } from './reader.mjs';
import { isWrongPrice, judge } from './rules.mjs';
import { Website } from './website.mjs';

const [name, dist, label, only] = process.argv.slice(2);
const sample = loadGz(`${name}.json.gz`).markets.filter(({ event }) => event);
const extra = loadGz(`${name}.history.json.gz`);
const key = (href, question) => `${decodeURIComponent(new URL(href).pathname.split('/').at(-1))}|${question}`;
const idOf = new Map(sample.map(({ market, event }) => [key(`http://x/event/${event.slug || market.slug}`, market.question), String(market.id)]));
if (idOf.size !== sample.length) throw new Error('two markets of the sample look the same on screen');

const results = []; // { way, id, side, where, text, hover, state, errors }
/** Judge what is on screen now: → [{ id, side, where, text, hover, state, errors }] */
async function judgeScreen(page, site, openId) {
  const { table, panel } = await readScreen(page);
  const prices = table.flatMap((r) => ['Yes', 'No'].map((side) => ({ id: idOf.get(key(r.href, r.question)), side, where: 'table', ...r[side] })));
  if (openId) prices.push(...panel.map((p) => ({ id: openId, ...p })));
  // With an opened market, only that one: a market of the list is shown above all others
  return prices.filter((p) => !openId || p.id === openId).map((p) => {
    const truth = site.truth(p.id);
    const { state, errors } = judge({ ...p, truth, now: site.now() });
    if (p.cut) errors.push({ code: 'cut off', message: `“${p.text}” does not fit` });
    return { id: p.id, side: p.side, where: p.where, text: p.text.replace(/\s+/g, ' ').trim(), hover: p.hover, state, errors, truth };
  });
}
let slowest = 0; // the longest that a price was wrong before it was right (ms)
/** Until each price is right, or has been wrong and unchanged for `patience` ms: the app puts live prices on screen once a second. */
async function settle(page, site, patience, openId) {
  const since = new Map(); // a wrong price and what it is judged against → since when
  for (;;) {
    const judged = await judgeScreen(page, site, openId);
    const waiting = judged.filter((j) => {
      if (!j.errors.some((e) => e.code !== 'no explanation')) return false;
      const said = JSON.stringify([j.id, j.side, j.where, j.text, j.hover, j.truth.bid, j.truth.ask, j.truth.last, j.truth.lastAt]);
      if (!since.has(said)) since.set(said, Date.now());
      return Date.now() - since.get(said) < patience;
    });
    if (waiting.length === 0) return judged;
    slowest = Math.max(slowest, ...[...since.values()].map((from) => Date.now() - from));
    await sleep(250);
  }
}
/** How many markets the app says are in its table. */
const tableSize = (page) => page.evaluate(() => Number((document.body.innerText.match(/([\d,]+) results?\b/)?.[1] ?? '0').replace(/,/g, '')));
/** Scroll through the table until its end, and judge every market once. Again if a row was scrolled past before it was drawn. */
async function wholeTable(page, site, way, patience) {
  const done = new Set();
  const scroll = (top) => page.evaluate((to) => {
    let box = document.querySelector('.market-row');
    while (box && !(box.scrollHeight > box.clientHeight + 1 && getComputedStyle(box).overflowY !== 'visible' && box.querySelectorAll('.market-row').length > 1)) box = box.parentElement;
    if (!box) return null;
    if (to != null) box.scrollTop = to;
    return { top: box.scrollTop, height: box.clientHeight, end: box.scrollHeight };
  }, top);
  await scroll(0);
  for (let top = 0, pass = 1; ;) {
    await sleep(80);
    const visible = (await readScreen(page)).table.map((r) => idOf.get(key(r.href, r.question)));
    if (process.env.PROGRESS) console.log(way, new Date().toISOString().slice(14, 19), 'at', top, visible.length, 'rows,', done.size, 'done');
    if (visible.some((id) => !done.has(id))) {
      const judged = await settle(page, site, patience); // other rows can be there by now
      for (const j of judged) if (!done.has(j.id) && !results.some((r) => r.way === way && r.id === j.id && r.side === j.side)) results.push({ way, ...j });
      for (const { id } of judged) done.add(id);
    }
    const at = await scroll();
    const atEnd = !at || at.top + at.height >= at.end - 1;
    if (atEnd && (done.size >= await tableSize(page) || pass++ === 4)) break;
    top = atEnd ? 0 : top + at.height - 100;
    await scroll(top);
  }
  return done;
}

const errorsOnPage = [];
const notOpened = []; // markets whose pasted link did not open them: nothing was read, which is a failure of this test
async function session(mode, run, { height = 3000 } = {}) {
  const site = new Website(sample, extra, dist);
  await site.start();
  const { browser, context } = await openBrowser({ height });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort()); // nothing from the real website
  await site.connect(context, mode);
  const page = await context.newPage();
  page.on('pageerror', (e) => errorsOnPage.push(e.message));
  const started = Date.now();
  try { await run(page, site); } finally { await browser.close(); site.stop(); }
  console.log(`${run.name} (${mode}): ${Math.round((Date.now() - started) / 1000)} s`);
}
const box = (page) => page.getByPlaceholder(/Search markets/);
const ready = (page) => page.waitForSelector('.market-row', { timeout: 30_000 });
/** Show markets of any volume, as somebody would: by typing 0 into the box for the lowest. */
async function noVolumeLimit(page) {
  const lowest = page.locator('input[type=text]:not([placeholder])').first();
  await lowest.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('0');
  await page.keyboard.press('Enter');
  await sleep(400);
}
/** Texts that together find every market; no text a person could not type. */
function searches() {
  const left = new Map(sample.map(({ market, event }) => [String(market.id), `${market.question}\n${event.title}`.toLowerCase()]));
  const out = [];
  while (left.size > 0) {
    const counts = new Map();
    for (const text of left.values()) for (const w of new Set(text.match(/[a-z0-9]{2,}/g) ?? [text.trim()])) counts.set(w, (counts.get(w) ?? 0) + 1);
    const [word] = [...counts].sort((a, b) => b[1] - a[1])[0];
    out.push(word);
    for (const [id, text] of left) if (text.includes(word)) left.delete(id);
  }
  return out;
}

/** `texts`: what to search for; '' is the table as it is without a search. */
const table = (way, texts) => async function tableAndSearch(page, site) {
  const patience = 1800;
  await page.goto(site.address);
  await ready(page);
  await noVolumeLimit(page);
  for (const [i, text] of texts.entries()) {
    if (!text) { await wholeTable(page, site, `table, ${way}`, patience); continue; }
    await box(page).fill(text);
    await sleep(450);
    await page.waitForFunction(() => !document.querySelector('[data-search-looking]'), null, { timeout: 30_000 });
    const showHidden = page.locator('[data-search-show-hidden]');
    if (await showHidden.count()) await showHidden.click();
    await page.waitForFunction((t) => document.querySelector('.market-row') && document.body.innerText.toLowerCase().includes(t), text);
    if (i === 0) await sleep(1500);
    await wholeTable(page, site, `search, ${way}`, patience);
  }
};

const links = (part, of) => async function pastedLinks(page, site) {
  await page.goto(site.address);
  await ready(page);
  for (const { market, event } of sample.filter((_, i) => i % of === part)) {
    const id = String(market.id);
    await page.evaluate((t) => navigator.clipboard.writeText(t), `https://polymarket.com/event/${event.slug}/${market.slug}`);
    await box(page).click();
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Control+V');
    try {
      // The opened panel is in the row of the market
      await page.waitForFunction(([question, slug]) => {
        const link = document.querySelector('h2.truncate')?.closest('.market-row')?.querySelector('a');
        return link?.textContent === question && decodeURIComponent(link.pathname) === `/event/${slug}`;
      }, [market.question, event.slug || market.slug], { timeout: 10_000 });
    } catch { notOpened.push(id); continue; }
    for (const j of await settle(page, site, 2500, id)) if (j.id === id) results.push({ way: 'link', ...j });
    site.sendBook(site.byId.get(id).books[0]?.asset_id);
    for (const j of await settle(page, site, 2500, id)) if (j.id === id) results.push({ way: 'link, then live', ...j });
  }
};

async function polling(page, site) {
  await page.clock.install();
  const forward = async (ms) => { site.shift += ms; await page.clock.fastForward(ms); await sleep(60); };
  await page.goto(site.address);
  await ready(page);
  for (let i = 0; i < 14; i++) await forward(31_000); // until it gives up on the live connection
  await noVolumeLimit(page);
  site.pollFromBooks = true;
  for (const text of ['', ...searches()]) {
    await box(page).fill(text);
    await forward(500);
    await sleep(300);
    await page.waitForFunction(() => !document.querySelector('[data-search-looking]'), null, { timeout: 30_000 });
    const showHidden = page.locator('[data-search-show-hidden]');
    if (text && await showHidden.count()) await showHidden.click();
    await page.waitForFunction((t) => document.querySelector('.market-row') && document.body.innerText.toLowerCase().includes(t), text);
    const done = new Set(results.filter((r) => r.way === 'polling').map((r) => r.id));
    const seen = new Set();
    for (let top = 0, pass = 1; ;) {
      const visible = (await readScreen(page)).table.map((r) => idOf.get(key(r.href, r.question)));
      if (visible.some((id) => !done.has(id))) {
        await forward(1100);
        await forward(30_500); // it asks again
        await sleep(300);
        await forward(1100);
        const judged = await settle(page, site, 1500);
        for (const j of judged) if (!done.has(j.id)) results.push({ way: 'polling', ...j });
        for (const { id } of judged) done.add(id);
      }
      for (const id of visible) if (done.has(id)) seen.add(id);
      top += 2500;
      const end = await page.evaluate((to) => {
        let b = document.querySelector('.market-row');
        while (b && !(b.scrollHeight > b.clientHeight + 1 && getComputedStyle(b).overflowY !== 'visible' && b.querySelectorAll('.market-row').length > 1)) b = b.parentElement;
        if (!b || to >= b.scrollHeight - 1) return true;
        b.scrollTop = to;
        return false;
      }, top);
      if (end && (seen.size >= await tableSize(page) || pass++ === 4)) break;
      if (end) top = -2500;
      await sleep(150);
    }
  }
}

const LINK_PARTS = 10;
const all = {
  // Several at once, because each price that is wrong is waited for
  ...Object.fromEntries([['list only', 'silent'], ['live', 'books']].flatMap(([way, mode]) => {
    const [first, second, ...others] = searches();
    return [[''], [first], [second], others].map((texts, i) => [`${way}${i}`, () => session(mode, table(way, texts))]);
  })),
  polling: () => session('broken', polling),
  ...Object.fromEntries(Array.from({ length: LINK_PARTS }, (_, i) => [`links${i}`, () => session('silent', links(i, LINK_PARTS), { height: 1400 })])),
};
// The links after the others: all browsers starting at once overload the computer, and then a price that is right comes too late
for (const later of [false, true]) {
  await Promise.all(Object.entries(all).filter(([k]) => k.startsWith('links') === later && (!only || k.startsWith(only))).map(([, run]) => run()));
  console.log(`a price was on screen after ${slowest} ms at most`);
}

// ── What came out ──
const wrong = results.filter(isWrongPrice);
const idsOf = (rows) => new Set(rows.map((r) => r.id)).size;
const ways = [...new Set(results.map((r) => r.way))];
const summary = Object.fromEntries(ways.map((way) => {
  const rows = results.filter((r) => r.way === way);
  const states = {};
  for (const [state] of Object.entries(Object.groupBy(rows, (r) => r.state))) states[state] = `${idsOf(rows.filter((r) => r.state === state && isWrongPrice(r)))} of ${idsOf(rows.filter((r) => r.state === state))} wrong`;
  return [way, { markets: idsOf(rows), wrong: idsOf(rows.filter(isWrongPrice)), 'without an explanation': idsOf(rows.filter((r) => r.errors.some((e) => e.code === 'no explanation'))), 'cut off': idsOf(rows.filter((r) => r.errors.some((e) => e.code === 'cut off'))), states }];
}));
const codes = {};
for (const r of results) for (const e of r.errors) codes[e.code] = (codes[e.code] ?? 0) + 1;
const shown = new Set(results.map((r) => r.id));
// Every market is found by a search and while polling; the table has those that all ways to see it have
const notRead = Object.fromEntries(ways.filter((way) => !/^table/.test(way)).map((way) => {
  const read = new Set(results.filter((r) => r.way === way).map((r) => r.id));
  return [way, sample.map((s) => String(s.market.id)).filter((id) => !read.has(id))];
}));
const total = { sample: sample.length, 'shown at least once': shown.size, 'not opened by their link': notOpened.length, 'wrong when loaded': idsOf(wrong.filter((r) => /list only|^link$/.test(r.way))), 'wrong in any way': idsOf(wrong) };
writeFileSync(path.join(DATA, `${name}.${label}.json`), `${JSON.stringify({ at: new Date().toISOString(), total, 'slowest price (ms)': slowest, ways: summary, codes, pageErrors: errorsOnPage,
  notOpened, notRead, wrongIds: [...new Set(wrong.map((r) => r.id))],
  // A wrong midpoint is rare enough to list them all, first
  wrong: wrong.sort((a, b) => (b.state === 'close') - (a.state === 'close')).map(({ hover, errors, ...r }) => ({ ...r, errors: errors.map((e) => `${e.code}: ${e.message}`) })).slice(0, 400) }, null, 1)}\n`);
console.log(JSON.stringify({ total, ways: summary, codes, pageErrors: errorsOnPage.slice(0, 5) }, null, 1));
for (const r of wrong.slice(0, Number(process.env.SHOW ?? 8))) console.log(r.way, r.id, r.side, r.where, JSON.stringify(r.text), r.errors.map((e) => `${e.code}: ${e.message}`).join(' | '));
