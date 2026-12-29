import { processMarket } from './processMarket';

/** A batch of raw markets. One that cannot be read is left out, not the whole batch. */
export function processMarkets(markets) {
  const processed = [];
  for (const market of markets) {
    try {
      processed.push(processMarket(market));
    } catch (err) {
      console.warn('[processMarket] Skipped', market?.id, err.message);
    }
  }
  return processed;
}
