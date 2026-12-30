// Clicks Refresh in the running app, with live data and a slowed CPU, and
// writes down how much memory the browser tab takes, and how long the page freezes.
//
//   node measure.mjs <address of the app> <label>
//
// REFRESHES=8  how often to click
// CPU=5        how many times slower the CPU is made
// EVERY=0      seconds from one click to the next; at least until the refresh is done
// LIMIT=6      GB at which the tab is closed, before the computer runs out of memory
//
// MOVE=1       every refresh gives each market another 24-hour volume, so that all
//              rows move: the worst case, which live data brings only now and then.
//              The list is downloaded once and served again, with new volumes
//
// Linux only: it reads the memory of the tab's process from /proc.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const [address, label] = process.argv.slice(2);
if (!label) throw new Error('usage: node measure.mjs <address> <label>');
const { REFRESHES = 8, CPU = 5, EVERY = 0, LIMIT = 6, MOVE = 0 } = Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k, Number(v)]));
const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gb = (bytes) => Math.round(bytes / 1e7) / 100;

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1500, height: 900 } })).newPage();
if (MOVE) {
  const pages = new Map();
  await page.route('**/gamma-api/events/keyset*', async (route) => {
    const url = route.request().url();
    if (!pages.has(url)) {
      const answer = await route.fetch();
      if (!answer.ok()) return route.fulfill({ response: answer });
      pages.set(url, await answer.json());
    }
    const list = pages.get(url);
    for (const event of list.events) for (const market of event.markets ?? []) market.volume24hr = Math.random() * 1e6;
    return route.fulfill({ json: list });
  });
}
// The longest time in which the page did nothing else: a click or a key waits that long
await page.addInitScript(() => {
  let last = performance.now();
  window.longestFreeze = 0;
  setInterval(() => {
    const now = performance.now();
    window.longestFreeze = Math.max(window.longestFreeze, now - last - 50);
    last = now;
  }, 50);
});
const freeze = async () => Math.round(await page.evaluate(() => { const ms = window.longestFreeze; window.longestFreeze = 0; return ms; }) / 100) / 10;
const system = await browser.newBrowserCDPSession();
const { processInfo } = await system.send('SystemInfo.getProcessInfo');
const tabs = processInfo.filter((p) => p.type === 'renderer').map((p) => p.id);

let memory = 0, highest = 0, end = null;
const startedAt = Date.now();
const samples = [];
const read = () => {
  const kb = tabs.map((id) => { try { return Number(readFileSync(`/proc/${id}/status`, 'utf8').match(/VmRSS:\s+(\d+)/)?.[1] ?? 0); } catch { return 0; } });
  memory = Math.max(...kb) * 1024;
  highest = Math.max(highest, memory);
  samples.push([Math.round((Date.now() - startedAt) / 100) / 10, gb(memory)]);
  if (memory > LIMIT * 1e9) stop(`closed at ${gb(memory)} GB, the limit of this script`);
};
let stop;
const stopped = new Promise((r) => { stop = (why) => { end ??= why; r(); }; });
page.on('crash', () => stop(`the tab crashed; the last memory read was ${gb(memory)} GB`));
const timer = setInterval(read, 250);

/** Until "Last refresh" has another time and the button can be clicked again. */
const refreshed = async (before) => {
  await page.waitForFunction((was) => {
    const time = document.body.innerText.match(/Last refresh: (.*)/)?.[1];
    return time && time !== was && [...document.querySelectorAll('button')].some((b) => b.textContent === 'Refresh' && !b.disabled);
  }, before, { timeout: 180_000, polling: 250 });
  return page.evaluate(() => ({ time: document.body.innerText.match(/Last refresh: (.*)/)[1], markets: Number(document.body.innerText.match(/(\d+) markets loaded/)[1]) }));
};

const refreshes = [];
async function run() {
  await page.goto(address);
  let last = await refreshed(null);
  await sleep(3000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  highest = memory;
  console.log(`${label}: ${last.markets} markets, ${gb(memory)} GB before the first click`);
  refreshes.push({ click: 0, markets: last.markets, highestGB: gb(highest), afterGB: gb(memory) });
  for (let click = 1; click <= REFRESHES; click++) {
    highest = memory;
    await freeze();
    const clickedAt = Date.now();
    await page.getByRole('button', { name: 'Refresh', exact: true }).click({ timeout: 120_000 });
    last = await refreshed(last.time);
    const seconds = (Date.now() - clickedAt) / 1000;
    await sleep(Math.max(5000, EVERY * 1000 - seconds * 1000)); // the comparison of the props comes after the list is on screen
    const frozen = await freeze();
    refreshes.push({ click, markets: last.markets, seconds, frozenSeconds: frozen, highestGB: gb(highest), afterGB: gb(memory) });
    console.log(`${label}: refresh ${click}: ${last.markets} markets, ${seconds.toFixed(1)} s, frozen for up to ${frozen} s, highest ${gb(highest)} GB, then ${gb(memory)} GB`);
  }
}
await Promise.race([run().catch((e) => stop(`stopped: ${e.message.split('\n')[0]}`)), stopped]);
clearInterval(timer);
end ??= 'finished';
const result = { label, address: new URL(address).pathname, startedAt: new Date(startedAt).toISOString(), cpuSlowedBy: CPU, everyRowMoves: Boolean(MOVE), end, done: refreshes.length - 1, highestGB: Math.max(...samples.map((s) => s[1])), refreshes, samples };
mkdirSync(DATA, { recursive: true });
writeFileSync(path.join(DATA, `${label}.json`), `${JSON.stringify(result)}\n`);
console.log(`${label}: ${end}. ${result.done} refreshes, highest ${result.highestGB} GB, ${((Date.now() - startedAt) / 1000).toFixed(0)} s`);
await Promise.race([browser.close(), sleep(5000)]);
process.exit(0);
