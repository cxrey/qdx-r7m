/** DataStatus.jsx — how old the prices and the market list are: at the top of the app, and above the table. */
import { useEffect, useState } from 'react';
import { useNow } from '../hooks/useNow';
import { WAIT_MS, createPriceWatch } from '../priceStatus';
import { listStatusText, oldPricesText } from '../utils/dataStatus';

const LOOKS = {
  live: ['bg-emerald-400 animate-pulse', 'text-emerald-400'],
  busy: ['bg-blue-400 animate-pulse', 'text-blue-400'],
  old: ['bg-amber-400', 'text-amber-300'],
  off: ['bg-gray-500', 'text-gray-400'],
};
const MEANS = {
  connected: 'Prices on screen and of markets you hold update live. Beyond the first 5,000 markets, prices off screen are up to 10 minutes old, and those of markets that only a search shows are from when their list was downloaded.',
  polling: 'No live connection: the prices on screen, of markets you hold and of the 300 markets with the most volume are read every 30 seconds, the rest every 10 minutes, except markets that only a search shows.',
};

/**
 * How current the prices are, at the top.
 * @param {string} ws — the state of the live connection, from useAutoRefresh
 * @param {function} getLive — () => when it last sent something, see WebSocketPriceStream.live
 */
export function PriceStatus({ enabled, ws, listAt, getLive }) {
  const [look] = useState(createPriceWatch);
  const [said, setSaid] = useState({ text: '', kind: 'off' });
  useEffect(() => {
    const now = () => setSaid(look({ now: Date.now(), hidden: document.hidden, enabled, ws, online: navigator.onLine !== false, listAt, live: getLive?.() }));
    now();
    const timer = setInterval(now, 1000);
    document.addEventListener('visibilitychange', now);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', now); };
  }, [look, enabled, ws, listAt, getLive]);
  const [dot, color] = LOOKS[said.kind];
  return (
    <span aria-live="polite" title={enabled ? MEANS[ws] : undefined} className={`flex items-center gap-1.5 text-xs leading-tight ${color}`}>
      <span className={`shrink-0 w-2 h-2 rounded-full ${dot}`} />
      <span data-price-status>{said.text}</span>
    </span>
  );
}

/** How the last refresh of the market list went, in the place of "Last refresh". */
export function ListStatus({ listAt, failures = 0, partial = false, enabled, getNextAt }) {
  const now = useNow(5_000);
  if (listAt == null) return null;
  const problem = listStatusText({ listAt, failures, partial, enabled, nextAt: getNextAt?.() ?? null, now });
  return (
    <span aria-live="polite" data-list-status className={`text-xs leading-tight max-w-48 ${problem ? 'text-amber-300' : 'text-gray-500'}`}>
      {problem ?? `Last refresh: ${new Date(listAt).toLocaleTimeString()}`}
    </span>
  );
}

/**
 * That prices off screen are older, above the table. Like the text at the top, it goes only when the live
 * connection has been away for 10 seconds: the table must not jump at each reconnect.
 */
export function OldPrices({ enabled, connected, loaded, filters, listAt }) {
  const now = useNow(60_000);
  const [recent, setRecent] = useState(connected);
  useEffect(() => {
    const timer = setTimeout(() => setRecent(connected), connected ? 0 : WAIT_MS);
    return () => clearTimeout(timer);
  }, [connected]);
  const text = oldPricesText({ live: enabled && (connected || recent), loaded, filters, listAt, now: Math.max(now, listAt ?? 0) });
  return text && <div role="status" data-old-prices className="shrink-0 px-4 py-1.5 bg-gray-900 border-b border-gray-800 text-xs text-gray-300">{text}</div>;
}
