/**
 * Settings that are each kept as one text in this browser: the sizer's, Auto,
 * the wallet's address and the date of the last export. One that the browser
 * does not store counts until the app is closed, and components/NotSaved.jsx
 * says so beside its control.
 */
import { whyNotStored } from './storageFailure';

/** Whether Auto is on, as text. */
export const AUTO_KEY = 'polymarket-scanner-auto-refresh';

const notStored = new Map(); // key → { text, first, reason }
const listeners = new Set();

/** @returns {string|null} */
export function readSetting(key) {
  if (notStored.has(key)) return notStored.get(key).text;
  try { return localStorage.getItem(key); } catch { return null; }
}

/**
 * @param {string|null} text — null removes it
 * @param {function} [first] — called before; when it throws, nothing is overwritten
 * @returns {boolean} whether the browser did it
 */
export function keepSetting(key, text, first = () => {}) {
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
