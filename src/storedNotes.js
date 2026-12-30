/**
 * Something the app remembers for itself, as JSON under one key of localStorage.
 * While the browser refuses to store it, it is remembered until the app is closed.
 *
 * @param {string} key
 * @param {function} isValid — (value) => whether this is what was stored; anything else reads as null
 */
export function storedNotes(key, isValid) {
  let unstored = null;
  return {
    read() {
      if (unstored) return unstored;
      try {
        const stored = JSON.parse(localStorage.getItem(key));
        return isValid(stored) ? stored : null;
      } catch { return null; } // unreadable, or no storage: as at the first start
    },
    write(value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
        unstored = null;
      } catch (e) {
        console.warn(`[storedNotes] ${key} could not be stored:`, e.message);
        unstored = value;
      }
    },
  };
}
