// Opens the address in a real browser, as the README tells the reader to, and
// says what is there. Fails unless there is a table of markets and "Live".
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const [address] = process.argv.slice(2);
const proxy = process.env.HTTPS_PROXY && { server: process.env.HTTPS_PROXY, bypass: 'localhost' };
const browser = await chromium.launch(proxy ? { proxy } : {});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const began = Date.now();
await page.goto(address);
const there = async (what) => { await what.first().waitFor({ timeout: 60_000 }); return ((Date.now() - began) / 1000).toFixed(0); };
try {
  const table = await there(page.locator('.market-row'));
  const live = await there(page.getByText('Live', { exact: true }));
  console.log(`“${await page.title()}”, a table of markets after ${table} s, Live after ${live} s, ${(await page.locator('body').innerText()).match(/[\d,]+ markets loaded/)?.[0] ?? 'no count'}`);
} catch {
  console.log('no table of markets, or not Live:', (await page.locator('body').innerText()).slice(0, 500));
  process.exitCode = 1;
}
await browser.close();
