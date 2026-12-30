/** The words for how old the market list and its prices are. Times in ms; each returns null when there is nothing to say. */
import { whenText } from '../formatters';
import { LIVE_MARKETS } from '../WebSocketPriceStream';

const MIN = 60_000;
const LIST_OLD_MS = 20 * MIN;
const PRICE_OLD_MS = 10 * MIN;

/**
 * Rows 22 and 23, beside the time of the last refresh.
 * @param {object} list — listAt: when it was loaded; failures: how many refreshes failed since; partial: whether only a part came;
 *   enabled: whether Auto is on; nextAt: when it is refreshed again, or null when that is not known
 */
export function listStatusText({ listAt, failures, partial, enabled, nextAt, now }) {
  if (listAt == null) return null;
  if (now - listAt >= LIST_OLD_MS && (enabled || failures > 0)) {
    const failed = failures === 1 ? ' The last refresh failed.' : failures > 1 ? ` The last ${failures} refreshes failed.` : '';
    return `The market list is from ${whenText(listAt, now)}.${failed}`;
  }
  if (!partial) return null;
  const next = !enabled ? ' Click Refresh to try again.' : nextAt == null ? '' : ` Next try at ${whenText(nextAt, now)}.`;
  return `Only part of the market list could be loaded.${next}`;
}

/** Row 25. booksUntil, listUntil: when the website may be asked again, 0 or past when it may be now. */
export function pauseText({ booksUntil, listUntil, nextAt, enabled, now }) {
  const parts = [];
  if (booksUntil > now) parts.push(`Order books load again at ${whenText(booksUntil, now)}.`);
  if (listUntil > now) {
    parts.push(enabled
      ? `The market list refreshes again at ${whenText(Math.max(listUntil, nextAt ?? 0), now)}.`
      : `You can refresh the market list again at ${whenText(listUntil, now)}.`);
  }
  return parts.length > 0 ? `Polymarket asked for fewer requests. ${parts.join(' ')}` : null;
}

const isLimited = ([min, max]) => min > 0 || max < 100;

/** Row 8. live: whether the top says "Live"; loaded: how many markets are. */
export function oldPricesText({ live, loaded, filters, listAt, now }) {
  const byPrice = ['yesPrice', 'noPrice', 'fee'].includes(filters.sortBy) || isLimited(filters.yesPriceRange) || isLimited(filters.noPriceRange);
  if (!live || !byPrice || loaded <= LIVE_MARKETS) return null;
  const minutes = Math.max(10, Math.floor((now - (listAt ?? now)) / MIN));
  return `Prices of markets not on screen can be up to ${minutes} minutes old, so some may be missing or in the wrong place.`;
}

/**
 * Row 27: a holding's price that is more than 10 minutes old.
 * @param {object} pos — from usePortfolio
 * @param {object} times — listAt; walletAt: when the wallet's list was loaded; liveAt: (marketId) => when its live price was last right, 0 when it had none
 */
export function positionPriceText(pos, { listAt, walletAt, liveAt, now }) {
  if (pos.priceUnavailable || pos.resolved || pos.market.closed) return null;
  const at = pos.inList ? Math.max(listAt ?? 0, liveAt(pos.market.id)) : pos.source === 'wallet' ? walletAt : pos.pricedAt;
  return at > 0 && now - at > PRICE_OLD_MS ? `Price from ${whenText(at, now)}.` : null;
}
