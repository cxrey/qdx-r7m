/** What the top of the app says about its prices. The words are for all three tabs. */
import { whenText } from './formatters';

export const WAIT_MS = 10_000;          // what is over before is not said
const SLEPT_MS = 2 * 60_000;     // hidden tabs look once a minute
const OFFLINE_SLACK_MS = 5_000;  // what was on its way when the network went

const NEVER = { at: null, quoteAt: null, connection: 0 };

/**
 * → a function to call every second, with the state of things now:
 *   now (ms), hidden: whether the tab is, enabled: whether Auto is on,
 *   ws: the live connection ('connected', 'polling', or anything else for none), online: what the browser says,
 *   listAt: when the market list was loaded (ms or null),
 *   live: { at: when the last message of the live connection came in, by this computer's clock,
 *           quoteAt: the newest price by the website's clock, connection: the number of the connection that brought it }
 * It returns { text, kind }, kind: 'live', 'busy', 'old' or 'off'.
 */
export function createPriceWatch() {
  let last = null;       // the last look
  let wasHidden = false;
  let seen = NEVER;      // `live` at the last look
  let woke = null;       // { quoteAt, connection } from before the sleep, and how long it was
  let lostAt = null;     // since when there has been no connection, or no network, that somebody could see
  let offlineAt = null;
  let said = { text: '', kind: 'off' };

  return function look({ now, hidden, enabled, ws, online, listAt, live = NEVER }) {
    const connected = ws === 'connected';
    const gap = last == null ? 0 : now - last;
    last = now;
    if (gap > SLEPT_MS) woke = { ...seen, gap };
    if (hidden) { wasHidden = true; return said; }
    if (wasHidden && !connected) woke ??= { ...seen, gap: 0 };
    if (wasHidden || gap > SLEPT_MS) { lostAt = null; offlineAt = null; }
    wasHidden = false;
    if (!enabled || (woke && (live.connection > woke.connection || live.quoteAt > woke.quoteAt + woke.gap / 2))) woke = null;
    seen = { ...live };
    lostAt = connected || !enabled ? null : lostAt ?? now;
    offlineAt = online ? null : offlineAt ?? now;

    const newest = Math.max(live.at ?? 0, listAt ?? 0);
    const from = newest > 0 ? ` Prices are from ${whenText(newest, now)}.` : '';
    const since = live.at == null ? '' : ` since ${whenText(live.at, now)}`;
    const say = (kind, text) => { if (text !== said.text) said = { kind, text }; return said; };

    if (!enabled) return say('off', `Auto is off.${from}`);
    if (offlineAt != null && now - offlineAt >= WAIT_MS && !(live.at > offlineAt + OFFLINE_SLACK_MS)) return say('old', `This computer is offline.${from}`);
    if (ws === 'polling') return say('old', `No live prices${since}. Prices on screen are checked every 30 seconds.`);
    if (!connected && now - lostAt >= WAIT_MS) return say('old', `No live prices${since}. Trying again.`);
    if (woke) return say('busy', 'Updating prices…');
    return connected ? say('live', 'Live') : say('busy', 'Connecting…');
  };
}
