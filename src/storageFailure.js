/** What to tell the user when nothing better is known. The details go to the console. */
export const UNKNOWN_REASON = 'Reason unknown. This may be a bug in the app.';

/** Why the browser did not store something, from the error it gave: a full sentence for the user. */
export function whyNotStored(error) {
  if (error?.name === 'SecurityError') return 'The browser does not let this app store data.';
  // Old Safari calls it full although nothing may be stored at all. Firefox has a name of its own.
  if (error?.name === 'QuotaExceededError' || error?.name === 'NS_ERROR_DOM_QUOTA_REACHED') return 'The browser\'s storage is full.';
  try {
    if (!window.localStorage) return 'The browser does not let this app store data.';
  } catch {
    return 'The browser does not let this app store data.';
  }
  console.error('[storage] Not stored, for an unknown reason:', error);
  return UNKNOWN_REASON;
}

/** Whether something is stored under a name that begins like this. */
export const hasStored = (prefix) => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).some((key) => key.startsWith(prefix));
