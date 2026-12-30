/**
 * The open markets that the app has not loaded, for the text search: when their
 * list is downloaded, and what is in it. See openMarkets.js for the download.
 *
 * It costs about 140 requests, so it is downloaded when you first search for
 * words and then kept. A stopped download goes on where it was.
 */
import { downloadOpenMarkets, newMarketParts, openMarketParts } from './openMarkets';
import { gammaPauseEnds, pauseGamma } from './gammaPause';
import { applyPrices, buildIndexMap, closeMarket } from './utils/priceSnapshot';
import { notePlainTitle } from './utils/marketSearch';

const MAX_AGE = 30 * 60_000;     // then the next search downloads the list again
const NEW_AFTER = 2 * 60_000;    // then the next search asks what has opened since (1 request)
const RETRY_AFTER = 30_000;      // a search does not try again sooner after a failure; the button does
const FLUSH_MS = 250;            // pages arrive several times a second; show them together

/** Download in a Worker, or in the page if there is none. → a function that stops it. */
function startDownload(parts, onPage, onEnd) {
  let stopped = false;
  const inPage = () => {
    const controller = new AbortController();
    downloadOpenMarkets(parts, onPage, controller.signal).then((end) => { if (!stopped) onEnd(end); });
    return () => controller.abort();
  };
  let halt;
  try {
    const worker = new Worker(new URL('./openMarketsWorker.js', import.meta.url), { type: 'module' });
    halt = () => worker.terminate();
    worker.onmessage = ({ data }) => {
      if (stopped) return;
      if (data.page) onPage(data.page);
      else { halt(); onEnd(data.end); }
    };
    worker.onerror = (err) => {
      if (stopped) return;
      console.warn('[OpenMarketList] Worker failed:', err.message);
      halt();
      onEnd({ outcome: 'failed' });
    };
    worker.postMessage({ parts });
  } catch (err) {
    console.warn('[OpenMarketList] No Worker, downloading in the page:', err.message);
    halt = inPage();
  }
  return () => { stopped = true; halt(); };
}

export class OpenMarketList {
  /**
   * What there is to show. Replaced, never changed.
   *   state: 'none' | 'downloading' | 'paused' | 'complete' | 'failed' | 'limited'
   *   markets: open markets that the app had not loaded
   *   listedAt: when the download of the complete list began (ms), null before there is one
   *   until: with 'limited', when the website may be asked again (ms)
   */
  current = { state: 'none', markets: [], listedAt: null, until: null };

  constructor({ start = startDownload } = {}) {
    this._start = start;
    this._onChange = null;
    this._onReplaced = null;
    this._stop = null;      // ends the download that is under way
    this._run = null;       // { parts, whole, startedAt, seen }: the download, also while it is stopped
    this._index = new Map();  // marketId → place in current.markets
    this._loaded = new Set(); // ids of the markets the app has loaded itself
    this._checkedAt = null; // up to when newly opened markets were asked for
    this._failedAt = null;
    this._pages = [];       // arrived but not shown yet
    this._flushTimer = null;
  }

  /** `onChange` gets `current` after it was replaced. → a function that ends this, and the download. */
  listen(onChange) {
    this._onChange = onChange;
    return () => { this._onChange = null; this.pause(); };
  }

  /** `onReplaced` is called when other downloaded copies of markets came in, with prices older than live ones. */
  whenReplaced(onReplaced) { this._onReplaced = onReplaced; }

  /** Somebody searches for words: make sure that the list is there and not too old. */
  search() {
    if (this._failedAt != null && Date.now() - this._failedAt < RETRY_AFTER) return;
    this._continue();
  }

  /** Somebody asked to try again. */
  retry() { this._continue(); }

  /** Stop downloading, as nobody is searching any more. The next search goes on from here. */
  pause() {
    if (!this._stop) return;
    this._halt();
    this._set({ state: 'paused' });
  }

  /** The next search downloads the list again, whatever its age. */
  expire() {
    this.pause();
    this._run = null;
    if (this.current.listedAt != null) this._expired = true;
  }

  /** The markets that the app has loaded. They are left out here. */
  setLoaded(markets) {
    if (markets.length === this._loaded.size && markets.every((m) => this._loaded.has(m.id))) return; // only prices are new
    this._loaded = new Set(markets.map((m) => m.id));
    const rest = this.current.markets.filter((m) => !this._loaded.has(m.id));
    if (rest.length < this.current.markets.length) this._setMarkets(rest);
  }

  /** @param {Map<string, object>} snapshot — pending live prices and offers by market id */
  applyPrices(snapshot) {
    const markets = applyPrices(this.current.markets, snapshot, this._index);
    if (markets !== this.current.markets) this._set({ markets });
  }

  /** marketId → place in current.markets */
  get index() { return this._index; }

  /** A market closed, with a result ('YES', 'NO', 'VOID') or null: it stays, marked as closed, until the list is downloaded again. */
  close(marketId, result = null) {
    const markets = closeMarket(this.current.markets, marketId, result, this._index.get(marketId) ?? -1);
    if (markets !== this.current.markets) this._set({ markets });
  }

  _set(changes) {
    this.current = { ...this.current, ...changes };
    this._onChange?.(this.current);
  }

  _setMarkets(markets, changes) {
    this._index = buildIndexMap(markets);
    this._set({ ...changes, markets });
  }

  _halt() {
    this._stop?.();
    this._stop = null;
    this._flush();
  }

  _continue() {
    if (this._stop) return;
    const now = Date.now();
    if (now < gammaPauseEnds()) {
      if (this.current.until !== gammaPauseEnds()) this._set({ state: 'limited', until: gammaPauseEnds() });
      return;
    }
    if (!this._run || now - this._run.startedAt > MAX_AGE) this._run = this._nextRun(now);
    if (!this._run) return;
    this._failedAt = null;
    this._set({ state: 'downloading', until: null });
    this._stop = this._start(this._run.parts, (page) => this._onPage(page), (end) => this._onEnd(end));
  }

  /** What to download now: the whole list, what is new, or null for nothing. */
  _nextRun(now) {
    const { listedAt } = this.current;
    const whole = listedAt == null || this._expired || now - listedAt > MAX_AGE;
    if (!whole && now - this._checkedAt < NEW_AFTER) return null;
    return { whole, startedAt: now, seen: new Set(), parts: whole ? openMarketParts() : newMarketParts(this._checkedAt) };
  }

  _onPage(page) {
    Object.assign(this._run.parts[page.part], { cursor: page.cursor, done: page.done });
    this._pages.push(page);
    this._flushTimer ??= setTimeout(() => this._flush(), FLUSH_MS);
  }

  /** Take the pages that have arrived into the list. */
  _flush() {
    clearTimeout(this._flushTimer);
    this._flushTimer = null;
    if (this._pages.length === 0) return;
    const markets = this.current.markets.slice();
    let replaced = false;
    for (const { markets: found, texts } of this._pages.splice(0)) {
      found.forEach((m, i) => {
        this._run.seen.add(m.id);
        if (this._loaded.has(m.id)) return;
        notePlainTitle(m, texts[i]);
        const at = this._index.get(m.id);
        if (at == null) this._index.set(m.id, markets.push(m) - 1);
        else { markets[at] = m; replaced = true; }
      });
    }
    this._set({ markets });
    if (replaced) this._onReplaced?.();
  }

  _onEnd({ outcome, status, seconds }) {
    this._halt();
    if (outcome === 'complete') {
      const { whole, startedAt, seen } = this._run;
      this._run = null;
      this._checkedAt = startedAt;
      if (!whole) { this._set({ state: 'complete' }); return; }
      this._expired = false;
      // What the new list does not have is no longer open
      this._setMarkets(this.current.markets.filter((m) => seen.has(m.id)), { state: 'complete', listedAt: startedAt });
    } else if (outcome === 'limited') {
      pauseGamma(status, seconds);
      this._set({ state: 'limited', until: gammaPauseEnds() });
    } else {
      this._failedAt = Date.now();
      this._set({ state: 'failed' });
    }
  }
}
