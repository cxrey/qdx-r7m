/**
 * What leaves the list of markets without the user having changed anything.
 *
 * Followed are the markets of a list of 50 or fewer, and the open market, which
 * stays in the list when it stops passing. One that is back within 10 seconds
 * never left. Why each left is for the caller to find out.
 */
const WAIT_MS = 10_000;
export const NARROW = 50;

export class ListWatch {
  constructor() { this._begin(null); }

  _begin(key) {
    this._key = key;
    this._members = null;  // id → market: the list as it last was, if that was narrow
    this._left = new Map(); // id → { id, at, market }
    this._last = null;     // the one that left last, also when the user was told already
    this._open = null;     // { id, at, market }: the open market, since it stopped passing
    this._narrow = false;
  }

  /**
   * The list as it is now.
   * @param {object} list
   * @param {string|null} list.key — the same as long as the user changes nothing; null: nothing to follow
   * @param {object[]} list.markets — those that pass
   * @param {object|null} list.open — the open market, if it is listed although it does not pass
   */
  see({ key, markets, open = null }, now = Date.now()) {
    if (key !== this._key) this._begin(key);
    if (key === null) return;
    const wasOpen = this._open;
    this._open = open && { id: open.id, at: wasOpen?.id === open.id ? wasOpen.at : now, market: open };

    if (this._members || this._left.size > 0) {
      const ids = new Set(markets.map((m) => m.id));
      for (const id of this._left.keys()) if (ids.has(id)) this._left.delete(id);
      for (const [id, market] of this._members ?? []) {
        if (ids.has(id) || open?.id === id) continue;
        // The panel said that it does not pass, and that it would go when closed
        const told = wasOpen?.id === id && now - wasOpen.at >= WAIT_MS;
        this._last = { id, at: wasOpen?.id === id ? wasOpen.at : now, market };
        if (!told) this._left.set(id, this._last);
      }
    }
    const narrow = markets.length + (open ? 1 : 0) <= NARROW;
    if (narrow) this._narrow = true;
    this._members = narrow ? new Map([...markets, ...(open ? [open] : [])].map((m) => [m.id, m])) : null;
  }

  /** The user has read it: what left so far is not shown again. */
  dismiss(now = Date.now()) {
    for (const [id, { at }] of this._left) if (now - at >= WAIT_MS) this._left.delete(id);
  }

  /**
   * What there is to say.
   * @returns {{ narrow, left, last, open, next }}
   *   narrow: whether the list was of 50 or fewer since the user last changed it
   *   left: those that left, the newest first; last: the one that left last; open: the open market, if it does not pass
   *   next: when there may be more to say (ms), or null
   */
  state(now = Date.now()) {
    const due = (item) => (item && now - item.at >= WAIT_MS ? item : null);
    const waiting = [...this._left.values(), this._last, this._open].filter((item) => item && !due(item)).map((item) => item.at + WAIT_MS);
    return {
      narrow: this._narrow,
      left: [...this._left.values()].filter(due).sort((a, b) => a.at - b.at).reverse(),
      last: due(this._last),
      open: due(this._open),
      next: waiting.length > 0 ? Math.min(...waiting) : null,
    };
  }

  /** The IDs of all that are not in the list, those that left just now included. */
  ids() { return [...new Set([...this._left.keys(), this._last?.id, this._open?.id])].filter((id) => id != null); }
}
