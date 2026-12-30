/**
 * How long a search takes, in a real browser on its own.
 *
 *   node 03-time.mjs <sample> <address>
 *
 * Writes data/<sample>.time.json. Nothing else should run on the computer meanwhile.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DATA } from './lib.mjs';

const [sample, address] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)('playwright');
const words = [...new Set(JSON.parse(readFileSync(path.join(DATA, `${sample}.json`), 'utf8')).markets.map((m) => m.search.text))].slice(0, 41);

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1500, height: 900 } })).newPage();
const list = { requests: 0, bytes: 0 };
const sizes = [];
let counting = false;
page.on('requestfinished', (r) => {
  if (!counting || !r.url().includes('/events/keyset')) return;
  list.requests++;
  sizes.push(r.sizes().then((s) => { list.bytes += s.responseBodySize; }, () => {}));
});
const cdp = await page.context().newCDPSession(page);
const heapMB = async () => { await cdp.send('HeapProfiler.collectGarbage'); return Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize / 1e6); };

await page.goto(address);
await page.waitForFunction(() => /[1-9]\d* markets loaded/.test(document.body.innerText) && /Last refresh/.test(document.body.innerText), null, { timeout: 120_000 });
await page.waitForTimeout(4000); // the first prices and order books
const heapBefore = await heapMB();

// Measured in the page: from the moment the text is there to the frame that shows its results
await page.evaluate(() => {
  const box = document.querySelector('input[placeholder*="Search"]');
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  window.searchFor = (text) => new Promise((done) => {
    const strip = () => document.querySelector('[role=status]')?.textContent ?? '';
    const shown = () => document.body.innerText.match(/([\d,]+) results?/)?.[1] + strip();
    const before = shown();
    const from = performance.now();
    let longest = 0;
    let frame = from;
    setValue.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
    const look = () => {
      const now = performance.now();
      longest = Math.max(longest, now - frame);
      frame = now;
      if (shown() !== before) done({ text, ms: Math.round(now - from), longestFrame: Math.round(longest) });
      else if (now - from > 3000) done({ text, ms: null, longestFrame: Math.round(longest) }); // the same number of results as before
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
});

counting = true;
const from = Date.now();
const first = await page.evaluate((t) => window.searchFor(t), words[0]);
await page.waitForFunction(() => document.querySelector('[role=status]') && !document.querySelector('[data-search-looking]'), null, { timeout: 120_000, polling: 100 });
const listMs = Date.now() - from;
const status = await page.locator('[role=status]').innerText();
await Promise.all(sizes);
counting = false;
const heapAfter = await heapMB();

const later = [];
for (const text of words.slice(1)) {
  later.push(await page.evaluate((t) => window.searchFor(t), text));
  await page.waitForTimeout(300);
}
await browser.close();
const known = later.filter((r) => r.ms != null).map((r) => r.ms).sort((a, b) => a - b);
const at = (q) => known[Math.floor(q * (known.length - 1))];
const summary = {
  measuredAt: new Date(from).toISOString(), status,
  'first search: ms until its results among the loaded markets': first.ms,
  'first search: ms until all open markets were searched': listMs,
  'requests for the list': list.requests, 'MB received for the list (compressed)': Number((list.bytes / 1e6).toFixed(1)),
  'later searches': later.length, 'where the number of results changed': known.length,
  'later searches: ms, median': at(0.5), 'later searches: ms, 95th percentile': at(0.95), 'later searches: ms, longest': at(1),
  'of which waiting for the end of typing (ms)': 300,
  'memory of the page before the first search (MB)': heapBefore, 'and with the list (MB)': heapAfter,
};
writeFileSync(path.join(DATA, `${sample}.time.json`), `${JSON.stringify({ summary, first, later }, null, 1)}\n`);
console.log(summary);
