/**
 * The download of the list of all open markets, which the text search needs:
 * the app itself loads only events above CATALOG_MIN_VOLUME.
 *
 * The website's own search is not used. For 500 open markets picked at random
 * it had the right event on its first page for 56%, and in its complete answer
 * for at most 65% (research/search-coverage). The list cannot be taken in order of volume
 * either: an event that was never traded has no volume at all, and any limit
 * or order by volume leaves it out. That was 8,022 of 13,776 open events
 * (December 2026). Every event has a start date.
 *
 * Runs in a Worker (openMarketsWorker.js), or in the page if there is none.
 */
import { fetchEventPage, flattenEventsToMarkets } from './api';
import { pauseSeconds } from './gammaPause';
import { processMarkets } from './processMarkets';
import { plainTitle } from './utils/marketSearch';

const HOUR_MS = 3_600_000;

/**
 * How many requests at once. Browsers allow 6 connections to one address; the
 * order books and prices on screen need one.
 */
const CONNECTIONS = 5;

/** Against a list without end: 500 pages are 50,000 events. */
const MAX_PAGES = 500;

/**
 * Where the list is cut, in hours since an event started. Pages of one part
 * can only be read one after the other, so that parts of about the same size
 * make the download shorter. They change nothing about what is in the list.
 */
const CUTS = [4, 9, 15, 24, 60, 130, 400, 1400, 3000];

const part = (from, to) => ({ from, to, cursor: null, done: false });

/** The parts of the whole list, by when an event started. Both ends are included. */
export function openMarketParts() {
  const now = Date.now();
  const cuts = CUTS.map((hours) => new Date(now - hours * HOUR_MS).toISOString());
  return [null, ...cuts].map((to, i) => part(cuts[i] ?? null, to));
}

/** The one part with the events that started after `since` (ms), and some from just before. */
export const newMarketParts = (since) => [part(new Date(since - HOUR_MS / 6).toISOString(), null)];

function queryFor({ from, to }, cursor) {
  return (from ? `&start_date_min=${encodeURIComponent(from)}` : '') + (to ? `&start_date_max=${encodeURIComponent(to)}` : '')
    + (cursor ? `&after_cursor=${encodeURIComponent(cursor)}` : '');
}

/**
 * Download the parts that are not done, each from its cursor on.
 *
 * @param {{ from: string|null, to: string|null, cursor: string|null, done: boolean }[]} parts
 * @param {function} onPage — ({ part, cursor, done, markets, texts }) for every page: its markets,
 *   the plainTitle of each, and how far part number `part` is now
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ outcome: 'complete'|'failed'|'stopped' } | { outcome: 'limited', status: number, seconds: number }>}
 *   limited: the website said to slow down, and for how long nothing should be asked
 */
export async function downloadOpenMarkets(parts, onPage, signal) {
  const controller = new AbortController(); // one failure stops every chain
  const giveUp = () => controller.abort();
  if (signal?.aborted) giveUp();
  signal?.addEventListener('abort', giveUp);
  const waiting = parts.map((p, i) => ({ ...p, i })).filter((p) => !p.done);
  let pages = 0;
  let end = null;
  const stop = (outcome) => { end ??= outcome; giveUp(); };

  const chain = async () => {
    for (let p = waiting.shift(); p && !end; p = waiting.shift()) {
      for (let { cursor } = p, done = false; !done;) {
        if (pages++ >= MAX_PAGES) return stop({ outcome: 'failed' });
        const page = await fetchEventPage(queryFor(p, cursor), controller.signal);
        if (page?.status === 429 || page?.status === 403) return stop({ outcome: 'limited', status: page.status, seconds: pauseSeconds(page.status, page.retryAfter) });
        if (!page?.events || (page.next && page.next === cursor)) return stop({ outcome: 'failed' });
        cursor = page.next;
        done = !cursor || page.events.length === 0;
        if (controller.signal.aborted) return;
        // The description is left out: it is most of the memory, and shown only
        // for the market you open. null = not downloaded.
        const markets = processMarkets(flattenEventsToMarkets(page.events.filter((e) => e.active !== false))).map((m) => ({ ...m, description: null }));
        onPage({ part: p.i, cursor, done, markets, texts: markets.map(plainTitle) });
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: CONNECTIONS }, () => chain().catch((err) => {
      if (controller.signal.aborted) return;
      console.warn('[openMarkets] Download failed:', err.message);
      stop({ outcome: 'failed' });
    })));
  } finally {
    signal?.removeEventListener('abort', giveUp);
  }
  return signal?.aborted ? { outcome: 'stopped' } : end ?? { outcome: 'complete' };
}
