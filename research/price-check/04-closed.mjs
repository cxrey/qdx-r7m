// Counts the requests for order books that do not exist, in a real browser.
//
//   node 04-closed.mjs <folder with the built app> [minutes]
//
// The app runs on the first saved sample. Of the markets on screen, ten close
// and three stay open while the website has no order book for them. From then
// on every request for the order book of one of them is useless.
import { loadGz, sleep } from './lib.mjs';
import { openBrowser, readScreen } from './reader.mjs';
import { Website, tokensOf } from './website.mjs';

const [dist, minutes = '3'] = process.argv.slice(2);
const sample = loadGz('first.json.gz').markets.filter(({ event }) => event);
const site = new Website(sample, loadGz('first.history.json.gz'), dist);
await site.start();
const { browser, context } = await openBrowser();
await site.connect(context, 'silent');
const page = await context.newPage();
await page.goto(site.address);
await page.waitForSelector('.market-row');
await sleep(5000);

const byQuestion = new Map(sample.map(({ market }) => [market.question, String(market.id)]));
const ids = [...new Set((await readScreen(page)).table.map((r) => byQuestion.get(r.question)))].filter(Boolean);
const [closing, without, open] = [ids.slice(0, 10), ids.slice(10, 13), ids.slice(13)];
const names = new Map(ids.map((id) => [id, site.byId.get(id).market.question]));
const tokens = new Map(ids.flatMap((id) => tokensOf(site.byId.get(id).market).map((t) => [String(t), id])));
const asked = (from) => {
  const count = new Map(ids.map((id) => [id, 0]));
  for (const url of site.requests.slice(from)) {
    const id = tokens.get(new URL(url, 'http://x').searchParams.get('token_id') ?? '');
    if (id && url.startsWith('/clob-api/book')) count.set(id, count.get(id) + 1);
  }
  return (list) => list.reduce((sum, id) => sum + count.get(id), 0);
};

for (const id of without) site.noBook.add(id);
closing.forEach((id, i) => site.close(id, i % 2 ? 'Yes' : 'No'));
await sleep(3000);
const from = site.requests.length;
for (let minute = 1; minute <= Number(minutes); minute++) {
  await sleep(60_000);
  const n = asked(from);
  console.log(`after ${minute} min: ${n(closing)} for ${closing.length} closed markets, ${n(without)} for ${without.length} open ones without an order book, ${n(open)} for ${open.length} other open ones on screen`);
}
const shown = new Set((await readScreen(page)).table.map((r) => r.question));
console.log(`closed markets still on screen: ${closing.filter((id) => shown.has(names.get(id))).length}`);

// Opening one, looking at No and pressing ↻ are requests of the user, for something that is not there
const before = site.requests.length;
await page.locator('.market-row').filter({ hasText: names.get(closing[0]) }).first().click({ position: { x: 300, y: 10 } });
await sleep(3000);
await page.getByRole('button', { name: 'No', exact: true }).first().click();
await sleep(2000);
const reload = page.getByRole('button', { name: '↻' });
if (await reload.isEnabled()) await reload.click();
await sleep(2000);
console.log(`after opening a closed market, choosing No and ${await reload.isEnabled() ? 'pressing ↻' : 'finding ↻ switched off'}: ${asked(before)(closing.slice(0, 1))}; it says: ${(await page.getByText(/has no order book/).count()) > 0 ? 'no order book' : 'nothing about it'}`);
await browser.close();
site.stop();
