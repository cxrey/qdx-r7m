// Types every search of a sample into the running app, in a real browser with
// live data, and writes down whether the market is in the table.
//
//   node 02-measure.mjs <sample> <address of the app> <label> [--volume-from-zero]
//
// A market counts as found when it is in the table after the search, or after
// clicking the button that shows the markets hidden by the filters (written down
// apart). --volume-from-zero first sets the lower end of the Volume filter to $0,
// which is the most that a version without that button can show.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DATA, GAMMA, getJson, pool } from './lib.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const [sample, address, label, ...options] = process.argv.slice(2);
if (!label) throw new Error('usage: node 02-measure.mjs <sample> <address> <label> [--volume-from-zero]');
const PAGES = Number(process.env.PAGES ?? 3);
const LIMIT = Number(process.env.LIMIT ?? Infinity);
const { markets: all } = JSON.parse(readFileSync(path.join(DATA, `${sample}.json`), 'utf8'));
const markets = all.slice(0, LIMIT);

/**
 * In the page: does the table show this search yet, and is the market in it?
 * Read from what React has put on screen, because the table draws only the rows
 * in view. The number of results written under the table is compared with it.
 */
function look({ id, text }) {
  const host = document.getElementById('root');
  const top = host[Object.keys(host).find((k) => k.startsWith('__reactContainer$'))].stateNode.current;
  let applied = 0; // the text is in the box, and in what the table is made from
  let list = null;
  const stack = [top];
  while (stack.length > 0 && !(list && applied >= 2)) {
    const fiber = stack.pop();
    if (typeof fiber.type === 'function' && typeof fiber.memoizedState === 'object') {
      for (let hook = fiber.memoizedState, n = 0; hook && 'next' in hook && n < 200; hook = hook.next, n++) if (hook.memoizedState === text) applied++;
    }
    const props = fiber.memoizedProps;
    if (Array.isArray(props?.markets) && 'onVisibleMarkets' in props) list = props.markets;
    if (fiber.sibling) stack.push(fiber.sibling);
    if (fiber.child) stack.push(fiber.child);
  }
  const written = [...document.querySelectorAll('span')].map((s) => s.textContent.trim()).find((t) => /^[\d,]+ results?$/.test(t));
  const count = written ? Number(written.replace(/\D/g, '')) : null;
  const ready = applied >= 2 && list != null && list.length === count;
  const button = document.querySelector('[data-search-show-hidden]');
  return {
    ready, count, at: ready ? list.findIndex((m) => String(m.id) === id) : -1,
    looking: Boolean(document.querySelector('[data-search-looking]')), hidden: button ? button.textContent.trim() : null,
  };
}

const browser = await chromium.launch();
const requests = { events: 0, search: 0 };
async function openApp() {
  const page = await (await browser.newContext({ viewport: { width: 1500, height: 900 } })).newPage();
  page.on('request', (r) => {
    if (/\/gamma-api\/events\/keyset/.test(r.url())) requests.events++;
    if (/\/gamma-api\/(public-search|search)/.test(r.url())) requests.search++;
  });
  await page.goto(address);
  // "Last refresh" appears when the app has loaded all it loads by itself
  await page.waitForFunction(() => /[1-9]\d* markets loaded/.test(document.body.innerText) && /Last refresh/.test(document.body.innerText), null, { timeout: 120_000 });
  if (options.includes('--volume-from-zero')) {
    const low = page.locator('label', { hasText: /^Volume$/ }).locator('xpath=..').locator('input').first();
    await low.click(); // the box replaces its text when it is entered: only then can it be filled
    await low.fill('0');
    await low.press('Enter');
    await page.waitForFunction((box) => box.value === '$0', await low.elementHandle());
  }
  return page;
}

const startedAt = Date.now();
const pages = await Promise.all(Array.from({ length: PAGES }, openApp));
const loaded = await pages[0].evaluate(() => document.body.innerText.match(/(\d+) markets loaded/)[1]);
const free = [...pages];

const rows = await pool(markets, PAGES, async (m) => {
  const page = free.pop();
  try {
    const box = page.locator('input[placeholder*="Search"]');
    // Every search starts from the app as it opens: without what the last one switched on
    await box.fill('');
    await page.waitForFunction(() => !document.querySelector('[data-search-looking], [data-search-show-hidden]') && !/Hide them/.test(document.body.innerText), null, { timeout: 10_000 });
    await page.waitForTimeout(350);
    const from = Date.now();
    await box.fill(m.search.text);
    let seen;
    let shown = null;
    let quietSince = null;
    for (;;) { // until found, or until the table has shown this search for 0.4 seconds with nothing left to do
      seen = await page.evaluate(look, { id: m.id, text: m.search.text });
      if (seen.at >= 0) { shown = 'at once'; break; }
      if (!seen.ready || seen.looking) quietSince = null;
      else quietSince ??= Date.now();
      if (quietSince && Date.now() - quietSince > 400) break;
      if (Date.now() - from > 120_000) throw new Error(`the table never showed "${m.search.text}"`);
      await page.waitForTimeout(40);
    }
    const ms = Date.now() - from;
    const button = page.locator('[data-search-show-hidden]');
    const hidden = seen.hidden;
    if (!shown && hidden) {
      await button.click();
      for (let i = 0; i < 25 && !shown; i++) {
        seen = await page.evaluate(look, { id: m.id, text: m.search.text });
        if (seen.at >= 0) shown = 'after the button';
        else await page.waitForTimeout(40);
      }
    }
    return { id: m.id, search: m.search.text, found: shown, ms, results: seen.count, position: seen.at < 0 ? null : seen.at + 1, ...(hidden && { hidden }) };
  } finally {
    free.push(page);
  }
});
await browser.close();

// Every miss is asked about once more: is the market still open?
const missed = rows.filter((r) => !r.found);
const state = new Map();
for (let i = 0; i < missed.length; i += 100) {
  const ids = missed.slice(i, i + 100).map((r) => `id=${r.id}`).join('&');
  for (const closed of [false, true]) {
    for (const m of await getJson(`${GAMMA}/markets?limit=100&closed=${closed}&${ids}`)) state.set(String(m.id), m.closed ? `closed at ${m.closedTime ?? 'an unknown time'}` : m.active === false ? 'no longer active' : 'open');
  }
}
for (const r of missed) r.now = state.get(r.id) ?? 'the website no longer has it';

const byId = new Map(markets.map((m) => [m.id, m]));
const share = (list, test = (r) => r.found) => `${list.filter(test).length} of ${list.length} (${(100 * list.filter(test).length / (list.length || 1)).toFixed(1)}%)`;
const middle = (list, q) => list.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(q * (list.length - 1))] ?? null;
const below = (r) => byId.get(r.id).eventVolume < 15_000;
const summary = {
  label, sample, measuredAt: new Date(startedAt).toISOString(), options, marketsLoaded: Number(loaded),
  found: share(rows), 'found at once': share(rows, (r) => r.found === 'at once'),
  'found, event below the limit': share(rows.filter(below)), 'found, event at or above it': share(rows.filter((r) => !below(r))),
  'found, sports': share(rows.filter((r) => byId.get(r.id).sports)), 'found, other': share(rows.filter((r) => !byId.get(r.id).sports)),
  'missed and still open': missed.filter((r) => r.now === 'open').length, 'missed, closed since the draw': missed.filter((r) => r.now !== 'open').length,
  'ms until found, median': middle(rows.filter((r) => r.found === 'at once'), 0.5), 'ms until found, 95th percentile': middle(rows.filter((r) => r.found === 'at once'), 0.95),
  requests, seconds: Math.round((Date.now() - startedAt) / 1000),
};
writeFileSync(path.join(DATA, `${sample}.${label}.json`), `${JSON.stringify({ summary, rows }, null, 1)}\n`);
console.log(summary);
