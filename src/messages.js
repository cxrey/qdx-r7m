/**
 * The app's messages to the user: pop-ups, and the history they are kept in.
 *
 * What is a message, and in which form, is decided by the code that finds the
 * event. Here is what holds for all of them:
 *   - `later`: an event in the background waits 10 seconds. If it reverses in
 *     that time it is dropped. Those that come together become one pop-up.
 *   - `now`: what the user did is answered at once.
 *   - The history is in localStorage, so all tabs have the same one. A pop-up
 *     waits in it until a tab is visible, and the first visible tab shows it.
 */
import { popupText } from './messageText';

export const HISTORY_KEY = 'pm_history';

const WAIT_MS = 10_000;
const WAIT_AT_MOST_MS = 20_000;   // for others that keep coming
const HIDDEN_WAITS_MS = 3_000;    // longer, so that a visible tab is first
const MAX_ENTRIES = 200;
const MAX_AGE_MS = 90 * 86_400_000;

const isEntry = (e) => e !== null && typeof e === 'object' && typeof e.text === 'string' && Number.isFinite(e.at);

/** Only one tab at a time does `work`. Where the browser cannot arrange that, it is done at once. */
function alone(work) {
  if (!globalThis.navigator?.locks) { work(); return; }
  navigator.locks.request('pm_messages', work).catch((e) => console.error('[messages]', e));
}

/**
 * A message: { kind, text, pop, market?, why?, away?, stays?, reason? }
 *   kind: messages of one kind share a pop-up; see popupText
 *   pop: whether it is a pop-up too, or in the history only
 *   market: the Gamma ID or condition ID of the market it opens
 *   away: it happened while nobody could see the app
 *   stays: the pop-up stays until the user closes it
 */
export function createMessages({ hidden = () => document.hidden } = {}) {
  const listeners = new Set();
  const waiting = new Map();  // key → { at, make }
  let timer = null;
  let popups = [];            // { kind, items, stays }
  let unstored = null;        // the history, while the browser refuses to store it
  let state = null;

  const list = () => {
    if (unstored) return unstored;
    try {
      const stored = JSON.parse(localStorage.getItem(HISTORY_KEY));
      return Array.isArray(stored) ? stored.filter((e) => isEntry(e) && Date.now() - e.at < MAX_AGE_MS) : [];
    } catch { return []; }
  };
  const save = (entries) => {
    const kept = entries.slice(0, MAX_ENTRIES);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(kept));
      unstored = null;
    } catch (e) {
      console.warn('[messages] The history could not be stored:', e.message);
      unstored = kept;
    }
  };
  const publish = () => {
    const entries = list();
    state = { popups: popups.map((p) => ({ ...p, text: popupText(p) })), list: entries, unread: entries.filter((e) => !e.read).length };
    listeners.forEach((listener) => listener());
  };

  const add = (messages) => save([
    ...messages.map(({ pop, ...m }) => ({ ...m, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, at: Date.now(), ...(pop && { pop: 'waiting' }) })),
    ...list(),
  ]);

  /** Show the pop-ups that wait, if this tab can be seen. */
  const show = () => {
    if (hidden()) { publish(); return; }
    alone(() => {
      const entries = list();
      const items = entries.filter((e) => e.pop === 'waiting');
      if (items.length > 0) {
        save(entries.map((e) => (e.pop === 'waiting' ? { ...e, pop: 'shown' } : e)));
        for (const item of items) {
          const up = popups.find((p) => p.kind === item.kind);
          const joined = { kind: item.kind, items: [...(up?.items ?? []), item], stays: Boolean(item.stays) };
          popups = up ? popups.map((p) => (p === up ? joined : p)) : [...popups, joined];
        }
      }
      publish();
    });
  };

  const schedule = () => {
    clearTimeout(timer);
    if (waiting.size === 0) return;
    const wait = WAIT_MS + (hidden() ? HIDDEN_WAITS_MS : 0);
    const times = [...waiting.values()].map((w) => w.at);
    const at = Math.max(Math.min(...times) + wait, Math.min(Math.max(...times) + wait, Math.min(...times) + WAIT_AT_MOST_MS));
    timer = setTimeout(() => report(wait), Math.max(0, at - Date.now()));
  };

  const report = (wait) => {
    const due = [...waiting].filter(([, w]) => Date.now() - w.at >= wait);
    due.forEach(([key]) => waiting.delete(key));
    schedule();
    if (due.length === 0) return;
    alone(() => {
      const made = due.map(([key, { make }]) => {
        try { return make(); } catch (e) { console.error('[messages] Could not describe', key, e); return null; }
      }).flat().filter(Boolean);
      if (made.length > 0) add(made);
    });
    show();
  };

  publish();

  return {
    /** An event in the background. `make` returns the message when the wait is over, several in a list, or null if there is nothing to say any more. */
    later(key, make) {
      if (waiting.has(key)) return;
      waiting.set(key, { at: Date.now(), make });
      schedule();
    },
    /** The event reversed. */
    forget(key) { if (waiting.delete(key)) schedule(); },
    /** The answer to something the user did. */
    now(message) { alone(() => add([message])); show(); },
    close(kind) { popups = popups.filter((p) => p.kind !== kind); publish(); },
    readAll() {
      alone(() => {
        const entries = list();
        if (entries.some((e) => !e.read)) save(entries.map((e) => ({ ...e, read: true })));
        publish();
      });
    },
    getState: () => state,
    listen(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    /** Begin to show messages. Returns a function that ends it. */
    start() {
      const onStorage = (e) => { if (e.key === null || e.key === HISTORY_KEY) show(); };
      window.addEventListener('storage', onStorage);
      document.addEventListener('visibilitychange', show);
      show();
      return () => {
        waiting.clear(); // found again by the next start
        clearTimeout(timer);
        window.removeEventListener('storage', onStorage);
        document.removeEventListener('visibilitychange', show);
      };
    },
  };
}

/** The ones of this tab. */
export const messages = createMessages();
