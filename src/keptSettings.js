/**
 * Settings that are each kept as one text in this browser: the sizer's, Auto,
 * the wallet's address and the date of the last export. One that the browser
 * does not store counts until the app is closed, and components/NotSaved.jsx
 * says so beside its control.
 */
import { whyNotStored } from './storageFailure';

/** The sizer's settings, as JSON. */
export const SETTINGS_KEY = 'pm_kelly_settings';
/** Whether Auto is on, as text. */
export const AUTO_KEY = 'polymarket-scanner-auto-refresh';
export const WALLET_KEY = 'polymarket-portfolio-wallet';
export const LAST_EXPORT_KEY = 'polymarket-scanner-last-export';
const KEYS = [SETTINGS_KEY, AUTO_KEY, WALLET_KEY, LAST_EXPORT_KEY];

const notStored = new Map(); // key → { text, first, reason }
const listeners = new Set();

/** @returns {string|null} */
export function readSetting(key) {
  if (notStored.has(key)) return notStored.get(key).text;
  try { return localStorage.getItem(key); } catch { return null; }
}

/**
 * @param {string} key — of a setting. Estimates, the journal and positions are added to by their own modules
 * @param {string|null} text — null removes the address of the wallet
 * @param {function} [first] — called before; when it throws, nothing is overwritten
 * @returns {boolean} whether the browser did it
 */
export function keepSetting(key, text, first = () => {}) {
  if (!KEYS.includes(key)) throw new Error(`${key} is no setting`);
  if (text == null && key !== WALLET_KEY) throw new Error(`${key} cannot be emptied`);
  try {
    first();
    if (text == null) localStorage.removeItem(key);
    else localStorage.setItem(key, text);
    notStored.delete(key);
    return true;
  } catch (e) {
    notStored.set(key, { text, first, reason: whyNotStored(e) });
    return false;
  } finally {
    listeners.forEach((listener) => listener());
  }
}

/** Why the browser did not store the last change, a sentence for the user, or null when it did. */
export const whyNotKept = (key) => notStored.get(key)?.reason ?? null;
export const onSettingKept = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };

if (typeof window !== 'undefined') {
  window.addEventListener('storage', ({ key }) => {
    if (key === null) for (const [name, { text, first }] of [...notStored]) keepSetting(name, text, first); // an import: storing works again
    else if (notStored.delete(key)) listeners.forEach((listener) => listener()); // changed in another tab since
  });
}
