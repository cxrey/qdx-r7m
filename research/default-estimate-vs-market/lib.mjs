// Shared helpers for the collection scripts: throttled JSON fetch, JSONL, paths.
import { createReadStream, existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
/** Raw downloads (large, git-ignored). Override with RAW_DIR. */
export const RAW = process.env.RAW_DIR ?? path.join(HERE, 'raw');
/** Compact derived data (committed). Override with DATA_DIR. */
export const DATA = process.env.DATA_DIR ?? path.join(HERE, 'data');
mkdirSync(RAW, { recursive: true });
mkdirSync(DATA, { recursive: true });

export const GAMMA = 'https://gamma-api.polymarket.com';
export const DATA_API = 'https://data-api.polymarket.com/v2';
export const CLOB = 'https://clob.polymarket.com';
export const DAY = 86_400;

/** How often an API asked to slow down (429) or failed, for the logs. */
export const trouble = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// At most RATE requests a second (default 20): faster runs were refused for an hour
const GAP = 1000 / Number(process.env.RATE ?? 20);
let slot = 0;
const turn = () => { slot = Math.max(slot + GAP, Date.now()); return sleep(slot - Date.now()); };

/** GET JSON, retrying 429, 5xx and network errors with backoff. A 4xx throws, and so does a 429 that asks for over a minute: stop, and run again later. */
export async function getJson(url, { tries = 7 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    await turn();
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (res.ok) return await res.json();
      trouble[res.status] = (trouble[res.status] ?? 0) + 1;
      last = new Error(`HTTP ${res.status} ${url} ${(await res.text()).slice(0, 200)}`);
      if (res.status < 500 && res.status !== 429 && res.status !== 408) { last.fatal = true; throw last; }
      const after = Number(res.headers.get('retry-after'));
      if (after > 60 || /refused for up to/.test(last.message)) { last.fatal = true; throw last; }
      if (after > 0) { await sleep(after * 1000); continue; }
    } catch (e) {
      if (e.fatal) throw e;
      last = e;
    }
    await sleep(500 * 2 ** i);
  }
  throw last;
}

/** Run `fn` over `items`, `n` at a time. */
export async function pool(items, n, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) { const i = next++; await fn(items[i], i); }
  }));
}

export async function readJsonl(file) {
  const rows = [];
  if (!existsSync(file)) return rows;
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    if (line) rows.push(JSON.parse(line));
  }
  return rows;
}

export const appendJsonl = (file, rows) => { if (rows.length) appendFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); };

/** Gamma writes closedTime as "2026-09-16 20:02:43+00". → unix seconds or null */
export function toUnix(s) {
  if (!s) return null;
  const t = Date.parse(String(s).replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
}
