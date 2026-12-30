// Shared by the scripts of this check: a paced JSON fetch, a seeded random
// generator, and the rule that turns a market into what a person would type.
// Nothing here is imported from the app.
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DATA = path.join(HERE, 'data');
mkdirSync(DATA, { recursive: true });

export const GAMMA = 'https://gamma-api.polymarket.com';
/** The app loads events with at least this total volume. */
export const EVENT_VOLUME_LIMIT = 15_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GAP = 1000 / Number(process.env.RATE ?? 20); // at most 20 requests a second
let slot = 0;
export const requests = { sent: 0 };

/** GET JSON. Retries what may pass (5xx, no connection); a 429 ends the run. */
export async function getJson(url, tries = 4) {
  for (let i = 0; ; i++) {
    slot = Math.max(slot + GAP, Date.now());
    await sleep(slot - Date.now());
    try {
      requests.sent++;
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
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

/** Words nobody types to find something. */
const STOP = new Set(('a an and are as at be been before by did do does for from had has have how if in into is it its of off on or '
  + 'than that the their there these this those to was were what when where which who whom whose will with would').split(' '));

/** The words of a title that a person could type: without the punctuation around them, and without STOP words. */
export function typableWords(title) {
  const words = String(title ?? '').split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}$+-]+|[^\p{L}\p{N}%+]+$/gu, ''))
    .filter((w) => /[\p{L}\p{N}]/u.test(w) && !STOP.has(w.toLowerCase()));
  return [...new Set(words)];
}

/**
 * What a person types for this market: 2, 3 or 4 different words, picked at
 * random from its question or from its event's title, in the order of the
 * title. The pick knows nothing about how common a word is or whether a
 * search finds it.
 */
export function searchFor(market, rand) {
  const sources = [['question', typableWords(market.question)], ['event', typableWords(market.eventTitle)]]
    .filter(([, words]) => words.length >= 2);
  if (sources.length === 0) return { from: 'question', text: String(market.question).trim() }; // a title of one word
  const [from, words] = sources[Math.floor(rand() * sources.length)];
  const count = Math.min(words.length, 2 + Math.floor(rand() * 3));
  const left = words.map((_, i) => i);
  const picked = Array.from({ length: count }, () => left.splice(Math.floor(rand() * left.length), 1)[0]);
  return { from, text: picked.sort((a, b) => a - b).map((i) => words[i]).join(' ') };
}
