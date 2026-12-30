// Shared by the scripts of this check: a paced JSON fetch and a seeded random
// generator. Nothing in this folder is imported from the app.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import path from 'node:path';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DATA = process.env.PRICE_CHECK_DATA ?? path.join(HERE, 'data');
mkdirSync(DATA, { recursive: true });

export const GAMMA = 'https://gamma-api.polymarket.com';
export const CLOB = 'https://clob.polymarket.com';
export const DATA_API = 'https://data-api.polymarket.com';

export const saveGz = (name, value) => writeFileSync(path.join(DATA, name), gzipSync(JSON.stringify(value), { level: 9 }));
export const loadGz = (name) => JSON.parse(gunzipSync(readFileSync(path.join(DATA, name))));

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GAP = 1000 / Number(process.env.RATE ?? 15); // at most 15 requests a second
let slot = 0;
export const requests = { sent: 0 };

/** GET (or, with a `body`, POST) JSON. Retries what may pass (5xx, no connection); a 429 ends the run. */
export async function getJson(url, { body, tries = 4 } = {}) {
  for (let i = 0; ; i++) {
    slot = Math.max(slot + GAP, Date.now());
    await sleep(slot - Date.now());
    try {
      requests.sent++;
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000), ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
      if (res.status === 429) throw Object.assign(new Error('The website says to slow down (429). Run this later.'), { fatal: true });
      if (res.ok) return await res.json();
      const error = new Error(`HTTP ${res.status} ${url.slice(0, 120)} ${(await res.text()).slice(0, 200)}`);
      if (res.status < 500) error.fatal = true;
      throw error;
    } catch (e) {
      if (e.fatal || i + 1 >= tries) throw e;
      await sleep(500 * 2 ** i);
    }
  }
}

/** Run `fn` over `items`, `n` at a time, results in order. */
export async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

export const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

/** mulberry32: the same seed gives the same numbers. */
export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
