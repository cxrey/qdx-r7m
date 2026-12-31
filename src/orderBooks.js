/**
 * Downloads the order books of markets, and remembers which do not exist.
 *
 * A market that has closed has no order book any more, so it is never asked
 * for one. When the website says that there is none for a market that is still
 * open, it is asked again only after the next refresh of the market list.
 */
import { useSyncExternalStore } from 'react';
import { fetchOrderBook } from './api';
import { reportBook } from './priceReports';

/** What there is to show for a market without an order book. */
export const MISSING_BOOK = { bids: [], asks: [], none: true };

const missing = new Set(); // market IDs
const listeners = new Set();
const tell = () => { for (const listener of listeners) listener(); };

/** Whether it is known that this market has no order book. */
export const hasNoBook = (market) => Boolean(market.closed) || missing.has(market.id);

/** The market list was refreshed: those that are open may have one now. */
export function forgetMissingBooks() {
  if (missing.size === 0) return;
  missing.clear();
  tell();
}

const running = new Map(); // token ID → the download of its book, which whoever asks meanwhile gets too

/**
 * The order book of a side of a market, or null if that failed or if it is
 * known that there is none. The price that it means is passed on.
 * @returns {Promise<{ bids, asks, none, askedAt }|null>} askedAt: when the download began (ms),
 *   also for whoever asked while it was running
 */
export function downloadBook(market, side = 'YES') {
  if (hasNoBook(market)) return Promise.resolve(null);
  const token = market.clobTokenIds[side === 'YES' ? 0 : 1];
  if (!running.has(token)) running.set(token, download(market, side, token).finally(() => running.delete(token)));
  return running.get(token);
}

async function download(market, side, token) {
  const askedAt = Date.now();
  const answer = await fetchOrderBook(token);
  const book = answer && { ...answer, askedAt };
  if (book?.none && !missing.has(market.id)) { missing.add(market.id); tell(); }
  reportBook(market, side, book);
  return book;
}

const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
/** hasNoBook() for a component, which is drawn again when it changes. */
export const useNoBook = (market) => useSyncExternalStore(subscribe, () => hasNoBook(market));
