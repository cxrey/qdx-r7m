/**
 * Order books and trades that some part of the app downloads for itself also
 * say what the price is now. They are passed on here to whoever keeps the
 * prices (useAutoRefresh), so that a row, its Spread column and its opened
 * panel can't contradict each other.
 */
import { sideOf } from './utils/outcomes';
import { otherSide, tradedPrice } from './utils/quotePrice';

let keeper = null; // { noteBook, noteTrade }, see RefreshManager

/** → a function that ends it. */
export function keepPrices(manager) {
  keeper = manager;
  return () => { if (keeper === manager) keeper = null; };
}

/** The order book of a side ('YES' or 'NO') was just downloaded. One without any offers counts too. */
export function reportBook(market, side, book) {
  if (book) keeper?.noteBook(market.id, side, book);
}

/** The trades of a market were just downloaded. */
export function reportTrades(market, trades) {
  const known = (trades ?? []).map((trade) => ({ side: sideOf(trade, market), price: tradedPrice(trade.price), at: trade.timestamp * 1000 }))
    .filter(({ side, price, at }) => side && price != null && at > 0);
  if (known.length === 0) return;
  const newest = (list) => list.reduce((a, b) => (b.at > a.at ? b : a), list[0]);
  const { side, price, at } = newest(known);
  const lastOfYes = newest(known.filter((trade) => trade.side === 'YES'))?.price ?? null;
  keeper?.noteTrade(market.id, side === 'YES' ? price : otherSide(price), at, { lastOfYes });
}
