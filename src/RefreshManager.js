/**
 * RefreshManager — orchestrates all three refresh tiers:
 *   Tier 1: WebSocket price streaming (real-time)
 *   Tier 2: New market discovery (every minute via Worker)
 *   Tier 3: Full catalog refresh (every 10min via Worker)
 *
 * Also handles: tab visibility, rate limit budget, polling fallback,
 * and resolution detection.
 */

import { WebSocketPriceStream } from './WebSocketPriceStream';
import { PriceUpdateBatcher } from './PriceUpdateBatcher';
import { fetchCatalog, fetchClosedMarkets, flattenEventsToMarkets } from './api';
import { gammaPauseEnds, onGammaPause, pauseGamma } from './gammaPause';
import { CATALOG_MIN_VOLUME } from './engineConfig';
import { processMarkets } from './processMarkets';
import { processAllInWorker } from './workerManager';
import { handleRateLimit, getBackoffMultiplier, onBackoffChange, isClobRateLimited } from './ApiHealthManager';
import { withTimeout, TIMEOUT_GAMMA_PAGE } from './fetchUtils';
import { GAMMA_API } from './apiConfig';
import { bestOf } from './SpreadFrictionEngine';
import { notePrice } from './priceMemory';
import { applyPrices } from './utils/priceSnapshot';
import { otherSide, quoteFields, settledFields, tradedPrice } from './utils/quotePrice';

const TIER2_INTERVAL = 60 * 1000;            // 60 sec (3 requests per cycle)
const TIER2_COOLDOWN = 30 * 1000;            // min gap between Tier 2 runs (must be < TIER2_INTERVAL)
const TIER3_INTERVAL = 10 * 60 * 1000;      // 10 min (parallel fetch burst)
const POLLING_FALLBACK_INTERVAL = 30_000;    // 30s polling if WS fails
const NEW_MARKET_PAGES = 3;                  // check first 3 pages for new markets
const PAGE_SIZE = 100;
const CLOSED_KEPT_MS = 60 * 60 * 1000;       // answers are kept on the way for 5 min
/** The list rounds the price of a trade; prices are at least 0.01¢ apart. */
const isSamePrice = (a, b) => Math.abs(a - b) < 5e-5;

export class RefreshManager {
  /**
   * @param {object} opts
   * @param {function} opts.onPriceUpdate     — (Map<marketId, update>) => void; what is in an update: see mergePendingPrice
   * @param {function} opts.onNewMarkets      — (processedMarkets[]) => void
   * @param {function} opts.onFullRefresh     — (processedMarkets[], complete) => void; complete: whether all of the catalog came
   * @param {function} [opts.onRefreshFailed] — () => void: a full refresh brought nothing
   * @param {function} opts.onResolution      — (marketId, result) => void: 'YES', 'NO', or 'VOID' without a winner.
   *   Called again after each downloaded list, which can still have the market as open
   * @param {function} opts.onStatusChange    — ({ws, tier, message}) => void
   * @param {function} opts.getCurrentMarkets — () => processedMarket[]
   */
  constructor(opts) {
    this._opts = opts;
    this._enabled = false;
    this._destroyed = false;

    // Build asset→market index for WS price mapping
    this._assetToMarket = new Map(); // assetId → { marketId, side: 'yes'|'no' }
    // Assets of markets settled via market_resolved — later quotes are ignored
    this._resolvedAssets = new Set();
    this._settled = new Map(); // marketId → its settled prices, or {} when none won

    // The newest trade of a market that the website gave a time for, see noteTrade()
    this._lastTrades = new Map(); // marketId → { yesPrice, at, nr: its place among those noted, live, lastOfYes, listed: the prices the list can have without a newer trade, the oldest first }
    this._tradesNoted = 0; // so many. Two can come in the same millisecond, so the clock does not tell which was first
    this._closed = new Map(); // marketId → { result, at }: an older answer may still have it as open
    // marketId → its latest offers from the stream. Newer than any downloaded
    // ones while the stream is connected and the tab visible; empty otherwise.
    this._livePrices = new Map(); // { fields, at: by the website's clock (ms), got: by this one's }
    // marketId → those in an order book downloaded since, for a market without live ones
    this._bookPrices = new Map(); // { fields, got }
    this._listStart = { at: 0, notedThen: 0 }; // when the download of the current market list began, see _startingNow()
    this._watchedMarkets = []; // on screen, see watchMarkets()

    // marketId → consecutive incomplete Tier 3 crawls that missed it
    this._unconfirmedMisses = new Map();

    // Aborts in-flight Tier 2 / polling requests on stop()
    this._bgController = null;

    // Backoff multiplier listener (managed by ApiHealthManager)
    this._unsubBackoff = null;

    // Tier 3 abort controller
    this._tier3Controller = null;
    this._tier3Running = false;
    this._tier3Interval = TIER3_INTERVAL;
    this._tier3From = 0;     // the timer's last tick, or its start (ms)
    this._tier3Due = false;  // one was refused or skipped because the website said to slow down
    this._pauseTimer = null; // makes up for it
    this._unsubPause = null;

    // When the prices were last right: see `live` and priceTime()
    this._live = { at: null, quoteAt: null, connection: 0 }; // of the stream that was stopped
    this._wasLive = { at: 0, ids: new Set() };
    this._polled = new Map(); // marketId → when it was asked for while polling (ms)

    // Tier 2 state
    this._tier2Running = false;
    this._tier2LastCompleted = 0;  // timestamp of last completed Tier 2 run

    // Polling fallback
    this._pollingTimer = null;
    this._usePolling = false;

    // Worker
    this._worker = null;

    // WebSocket
    this._ws = null;
    this._batcher = null;

    // WS status
    this._wsStatus = 'disconnected';

    // Tab visibility
    this._handleVisibility = this._onVisibilityChange.bind(this);
  }

  // ── Public API ────────────────────────────────────────────────

  start() {
    if (this._enabled || this._destroyed) return;
    this._enabled = true;
    this._bgController = new AbortController();

    // Set up batcher
    this._batcher = new PriceUpdateBatcher((batch) => this._flushPriceUpdates(batch));
    this._batcher.start();

    // Start WebSocket
    this._startWebSocket();

    // Start Worker for Tier 2/3 timers
    this._startWorker();

    // Subscribe to backoff multiplier changes from ApiHealthManager
    this._unsubBackoff = onBackoffChange((multiplier) => {
      this._noteTier3Timer(TIER3_INTERVAL * multiplier);
      if (this._worker) {
        this._worker.postMessage({
          type: 'updateIntervals',
          tier2Interval: TIER2_INTERVAL * multiplier,
          tier3Interval: TIER3_INTERVAL * multiplier,
        });
      } else if (this._tier2FallbackTimer || this._tier3FallbackTimer) {
        // Recreate fallback timers with updated interval
        if (this._tier2FallbackTimer) {
          clearInterval(this._tier2FallbackTimer);
          this._tier2FallbackTimer = setInterval(() => this._runTier2(), TIER2_INTERVAL * multiplier);
        }
        if (this._tier3FallbackTimer) {
          clearInterval(this._tier3FallbackTimer);
          this._tier3FallbackTimer = setInterval(() => { this._noteTier3Timer(); this._runTier3(); }, TIER3_INTERVAL * multiplier);
        }
      }
    });

    this._unsubPause = onGammaPause(() => this._waitForPauseEnd());

    // Listen for tab visibility
    document.addEventListener('visibilitychange', this._handleVisibility);

    console.log('[RefreshManager] Started');
  }

  stop() {
    if (!this._enabled) return;
    this._enabled = false;
    this._bgController?.abort();
    this._bgController = null;

    // Stop WebSocket
    if (this._ws) {
      this._live = this.live;
      this._forgetLivePrices();
      this._ws.disconnect();
      this._ws = null;
    }

    // Stop batcher
    if (this._batcher) {
      this._batcher.stop();
      this._batcher = null;
    }

    // Stop worker
    if (this._worker) {
      this._worker.postMessage({ type: 'stop' });
      this._worker.terminate();
      this._worker = null;
    }

    // Stop polling fallback
    this._stopPolling();

    // Abort any in-flight Tier 3. Clear the running flag here too: the aborted
    // run's `finally` leaves it alone once the controller is no longer its own,
    // so a stop() mid-crawl would otherwise block every Tier 3 after start().
    if (this._tier3Controller) {
      this._tier3Controller.abort();
      this._tier3Controller = null;
      this._tier3Running = false;
    }

    // Remove visibility listener
    document.removeEventListener('visibilitychange', this._handleVisibility);

    // Clear worker-fallback timers (set when Worker creation fails)
    if (this._tier2FallbackTimer) {
      clearInterval(this._tier2FallbackTimer);
      this._tier2FallbackTimer = null;
    }
    if (this._tier3FallbackTimer) {
      clearInterval(this._tier3FallbackTimer);
      this._tier3FallbackTimer = null;
    }

    clearTimeout(this._pauseTimer);
    this._unsubPause?.();
    this._unsubPause = null;

    // Unsubscribe from backoff changes
    if (this._unsubBackoff) {
      this._unsubBackoff();
      this._unsubBackoff = null;
    }

    this._wsStatus = 'disconnected';
    this._opts.onStatusChange?.({ ws: 'disconnected', tier: null, message: 'Auto-refresh stopped' });

    console.log('[RefreshManager] Stopped');
  }

  destroy() {
    this.stop();
    this._destroyed = true;
  }

  /** Rebuild the asset→market index from current markets. */
  rebuildAssetIndex(markets) {
    this._assetToMarket.clear();
    this._indexMarketAssets(markets);
    this._indexMarketAssets(this._watchedMarkets);

    const ids = new Set([...markets, ...this._watchedMarkets].map((m) => m.id));
    for (const known of [this._livePrices, this._bookPrices, this._lastTrades, this._settled]) {
      for (const id of known.keys()) if (!ids.has(id)) known.delete(id);
    }
    for (const [id, { at }] of this._closed) if (!this._settled.has(id) && Date.now() - at > CLOSED_KEPT_MS) this._closed.delete(id);

    // Forget resolved-asset markers for assets no longer in the catalog
    for (const id of this._resolvedAssets) {
      if (!this._assetToMarket.has(id)) this._resolvedAssets.delete(id);
    }

    // Also while polling: the stream queues (un)subscriptions while its socket
    // is closed and sends them when it reconnects. Skipping them here left
    // markets indexed during polling unsubscribed — no live prices — until
    // the next Tier 3 rebuild.
    if (this._ws) {
      // Unsubscribe assets that dropped out of the catalog FIRST: they would
      // otherwise keep streaming and keep occupying MAX_WS_ASSETS slots, so
      // newly listed markets would eventually be refused a subscription.
      const dropped = [...this._ws.subscribedAssets].filter((id) => !this._assetToMarket.has(id));
      if (dropped.length > 0) this._ws.unsubscribe(dropped);

      this._ws.subscribe([...this._assetToMarket.keys()]);
      if (this._watchedMarkets.length > 0) this.watchMarkets(this._watchedMarkets);
    }
  }

  /**
   * Give the markets on screen live prices, also those beyond the subscription
   * cap and those opened from a link, which are not in the catalog.
   */
  watchMarkets(markets) {
    this._watchedMarkets = markets;
    const dropped = this._ws?.watch(this._indexMarketAssets(markets)) ?? [];
    for (const id of dropped) this._livePrices.delete(this._assetToMarket.get(id)?.marketId);
  }

  /** When the live connection last sent something, see WebSocketPriceStream; also after it was stopped. */
  get live() {
    return this._ws?.live.at ? this._ws.live : this._live;
  }

  /** When this market's price was last right (ms), apart from the downloaded list: now while it is live, 0 when not known. */
  priceTime(marketId) {
    if (this._livePrices.has(marketId)) return Date.now();
    return Math.max(this._wasLive.ids.has(marketId) ? this._wasLive.at : 0, this._polled.get(marketId) ?? 0);
  }

  /** The stream stops: its prices were right until its last message. */
  _forgetLivePrices() {
    if (this._livePrices.size > 0) this._wasLive = { at: this.live.at ?? 0, ids: new Set(this._livePrices.keys()) };
    this._livePrices.clear();
    for (const trade of this._lastTrades.values()) trade.live = false; // the next one can be missed
  }

  /** The start of a download that begins now: when (ms), and how many trades were noted by then. */
  _startingNow() {
    return { at: Date.now(), notedThen: this._tradesNoted };
  }

  /**
   * What is newer than `markets`, a list whose download began at `start`, see
   * _startingNow(): marketId → update.
   */
  _newerThan(markets, start) {
    const updates = new Map();
    const add = (id, update) => updates.set(id, { ...updates.get(id), ...update });
    for (const [id, { fields, got }] of this._bookPrices) {
      if (got < start.at) this._bookPrices.delete(id);
      else add(id, fields);
    }
    for (const [id, { fields }] of this._livePrices) add(id, fields);
    if (this._lastTrades.size > 0) {
      const listed = new Map();
      for (const m of markets) if (this._lastTrades.has(m.id) && m.lastTradeAt == null) listed.set(m.id, m.lastTradePrice);
      for (const id of [...this._lastTrades.keys()]) add(id, this._lastTradeFields(id, listed.get(id), start.notedThen));
    }
    for (const [id, fields] of this._settled) updates.set(id, fields);
    return updates;
  }

  /**
   * The fields for the last trade of a market when the website lists `listed`
   * as its last trade price. The list says no time, and has only trades of
   * Yes: one of No can be newer. So a trade with a time stays until the list
   * has a price that is not one of those it could have had by then. The answer
   * to a request that began when `notedThen` trades were noted counts as older
   * than those noted since: a price that is new in it is one of those too, from
   * before the last trade of Yes.
   */
  _lastTradeFields(marketId, listed, notedThen = Infinity) {
    const trade = this._lastTrades.get(marketId);
    if (trade) {
      const known = listed == null ? -1 : trade.listed.findLastIndex((price) => isSamePrice(price, listed));
      const isOlder = trade.nr > notedThen;
      const isNews = listed != null && known < 0 && trade.listed.length > 0 && !isOlder;
      if (!isNews || (trade.live && this._livePrices.has(marketId))) {
        if (known >= 0) trade.listed = trade.listed.slice(known); // it has caught up to here
        else if (listed != null) trade.listed.splice(isOlder && trade.lastOfYes != null ? -1 : trade.listed.length, 0, listed);
        return { lastTradePrice: trade.yesPrice, lastTradeAt: trade.at };
      }
    }
    this._lastTrades.delete(marketId);
    return listed === undefined ? {} : { lastTradePrice: listed, lastTradeAt: null };
  }

  /**
   * A trade: the price of Yes, and when it was (ms).
   * @param {object} [more]
   * @param {number|null} [more.lastOfYes] — the price of the newest trade of Yes by then, which can be this one
   * @param {boolean} [more.live] — from the stream, which also tells about the next one
   */
  noteTrade(marketId, yesPrice, at, { lastOfYes = null, live = false } = {}) {
    const known = this._lastTrades.get(marketId);
    if (!(at > 0) || at <= known?.at) return;
    const inList = known ? null : this._watchedMarkets.find((m) => m.id === marketId) ?? this._opts.getCurrentMarkets?.().find((m) => m.id === marketId);
    // What the list can have without a newer trade than this: what it had, and the last trade of Yes
    const listed = known ? known.listed : inList?.lastTradePrice != null && inList.lastTradeAt == null ? [inList.lastTradePrice] : [];
    this._lastTrades.set(marketId, { yesPrice, at, nr: ++this._tradesNoted, live, lastOfYes, listed: lastOfYes == null ? listed : [...listed, lastOfYes].slice(-10) });
    this._opts.onPriceUpdate?.(new Map([[marketId, { lastTradePrice: yesPrice, lastTradeAt: at }]]));
  }

  /** An order book was downloaded, of Yes or of No: its best offers are the market's now, unless the stream has newer ones. */
  noteBook(marketId, side, book) {
    if (!book || this._closed.has(marketId)) return;
    const at = Number(book.timestamp) || 0;
    const live = this._livePrices.get(marketId);
    if (live && at <= live.at) return;
    const { bestBid, bestAsk } = bestOf(book);
    const fields = side === 'NO' ? quoteFields(otherSide(bestAsk), otherSide(bestBid)) : quoteFields(bestBid, bestAsk);
    if (live) this._setLive(marketId, fields, at);
    else this._bookPrices.set(marketId, { fields, got: Date.now() });
    this._opts.onPriceUpdate?.(new Map([[marketId, fields]]));
  }

  _setLive(marketId, fields, at) {
    const before = this._livePrices.get(marketId);
    // It was right until just now
    if (before?.fields.yesPrice != null && fields.yesPrice == null) notePrice(marketId, before.fields.yesPrice, Math.max(before.got, Date.now() - 1000));
    this._livePrices.set(marketId, { fields, at, got: Date.now() });
    this._bookPrices.delete(marketId);
  }

  /**
   * Put back what is newer than a downloaded market list that has replaced it.
   * `since`: when its download began (ms), if that was not the last list of markets.
   */
  restoreLivePrices(since) {
    const start = since == null ? this._listStart : { at: since };
    const newer = this._newerThan([...this._watchedMarkets, ...(this._opts.getCurrentMarkets?.() ?? [])], start);
    if (newer.size > 0) this._opts.onPriceUpdate?.(newer);
    const listed = new Set((this._opts.getCurrentMarkets?.() ?? []).map((m) => m.id));
    for (const [id, { result }] of [...this._closed]) if (this._settled.has(id) || listed.has(id)) this._opts.onResolution?.(id, result);
  }

  /** A market has closed, with a result or null: it is not added again as a new one. */
  noteClosed(marketId, result = null) {
    const known = this._closed.get(marketId);
    this._closed.set(marketId, { result: result ?? known?.result ?? null, at: known?.at ?? Date.now() });
  }

  /** How a market in `_settled` ended. */
  _resultOf(marketId) {
    const { yesPrice } = this._settled.get(marketId);
    return yesPrice === 1 ? 'YES' : yesPrice === 0 ? 'NO' : 'VOID';
  }

  /**
   * Add each market's YES/NO token → market mapping to the asset index.
   * @returns {string[]} the asset ids that were indexed
   */
  _indexMarketAssets(markets) {
    const assetIds = [];
    for (const m of markets) {
      if (m.clobTokenIds?.length >= 2) {
        this._assetToMarket.set(m.clobTokenIds[0], { marketId: m.id, side: 'yes' });
        this._assetToMarket.set(m.clobTokenIds[1], { marketId: m.id, side: 'no' });
        assetIds.push(m.clobTokenIds[0], m.clobTokenIds[1]);
      }
    }
    return assetIds;
  }

  /** Background Gamma fetch with a timeout, cancelled by stop(). The time in the address gets the answer as it is now (see api.js). */
  _bgFetch(url) {
    return fetch(`${url}&_=${Date.now()}`, { signal: withTimeout(this._bgController?.signal, TIMEOUT_GAMMA_PAGE) });
  }

  /** The user asked for a new market list: its download begins now. */
  noteListStart() {
    this._listStart = this._startingNow();
  }

  /** Called after manual refresh to reset Tier 3 timer */
  resetTier3Timer() {
    this._noteTier3Timer();
    if (this._worker) {
      this._worker.postMessage({ type: 'resetTier3' });
    }
    // Abort any in-flight Tier 3
    if (this._tier3Controller) {
      this._tier3Controller.abort();
      this._tier3Controller = null;
      this._tier3Running = false;
    }
  }

  /** When the market list is refreshed again (ms), or null when that is not known. */
  get nextRefreshAt() {
    if (!this._enabled) return null;
    if (this._tier3Due && Date.now() < gammaPauseEnds()) return gammaPauseEnds();
    const next = this._tier3From + this._tier3Interval;
    return next > Date.now() ? next : null; // the timers stood still while the computer slept
  }

  _noteTier3Timer(interval = this._tier3Interval) {
    this._tier3Interval = interval;
    this._tier3From = Date.now();
  }

  /** A refresh of the list was refused: make up for it when the pause ends. */
  refreshAfterPause() {
    this._tier3Due = true;
  }

  _waitForPauseEnd() {
    clearTimeout(this._pauseTimer);
    this._pauseTimer = setTimeout(() => {
      if (this._tier3Due) this._runTier3();
    }, gammaPauseEnds() - Date.now() + 1);
  }

  get wsStatus() {
    return this._usePolling ? 'polling' : this._wsStatus;
  }

  get isEnabled() {
    return this._enabled;
  }

  // ── WebSocket (Tier 1) ────────────────────────────────────────

  _startWebSocket() {
    this._ws = new WebSocketPriceStream({
      onPriceChange: (assetId, update) => {
        if (this._resolvedAssets.has(assetId)) return;
        if (this._batcher) {
          this._batcher.enqueue(assetId, update);
        }
      },
      onTrade: (assetId, rawPrice, timestamp) => {
        const mapping = this._assetToMarket.get(assetId);
        const price = tradedPrice(rawPrice);
        if (!mapping || price == null || this._resolvedAssets.has(assetId)) return;
        const ofYes = mapping.side === 'yes';
        this.noteTrade(mapping.marketId, ofYes ? price : otherSide(price), Number(timestamp) || Date.now(), { lastOfYes: ofYes ? price : null, live: true });
      },
      onResolution: (winningAssetId, data) => {
        const assetIds = [...new Set([winningAssetId, ...data.assetIds])].filter((id) => id != null);
        const mapping = assetIds.map((id) => this._assetToMarket.get(id)).find(Boolean);
        if (!mapping) return;
        // Settle prices: winning token → 1, losing token → 0. Enqueued through
        // the batcher (not sent directly) so it REPLACES any quote already
        // queued for these assets instead of being overwritten by it on the
        // next flush; later quotes for these assets are dropped above.
        const settle = new Map();
        for (const id of assetIds) {
          this._resolvedAssets.add(id);
          if (winningAssetId == null) continue;
          settle.set(id, { pays: id === winningAssetId ? 1 : 0 });
          this._batcher?.enqueue(id, settle.get(id));
        }
        if (!this._batcher && settle.size > 0) this._flushPriceUpdates(settle);
        const { marketId } = mapping;
        const winner = this._assetToMarket.get(winningAssetId);
        this._settled.set(marketId, settledFields(!winner ? 'VOID' : winner.side === 'yes' ? 'YES' : 'NO'));
        this.noteClosed(marketId, this._resultOf(marketId));
        this._opts.onResolution?.(marketId, this._resultOf(marketId));
      },
      onNewMarket: () => {
        // WS new_market event — trigger an immediate Tier 2 check
        this._runTier2();
      },
      onStatusChange: (status) => {
        this._wsStatus = status;
        if (status !== 'connected') this._forgetLivePrices();
        this._opts.onStatusChange?.({ ws: status, tier: 1, message: `WebSocket: ${status}` });

        if (status === 'error') {
          // WS failed after max retries — fall back to polling
          console.warn('[RefreshManager] WebSocket failed — switching to polling fallback');
          this._usePolling = true;
          this._startPolling();
          this._opts.onStatusChange?.({ ws: 'polling', tier: 1, message: 'Polling fallback active' });
        }
        if (status === 'connected' && this._usePolling) {
          // WS recovered — stop polling
          this._usePolling = false;
          this._stopPolling();
          this._opts.onStatusChange?.({ ws: 'connected', tier: 1, message: 'WebSocket reconnected' });
        }
      },
    });

    this._ws.connect();

    // Subscribe to all known assets
    const allAssets = [...this._assetToMarket.keys()];
    if (allAssets.length > 0) {
      this._ws.subscribe(allAssets);
    }
  }

  // ── Polling Fallback ──────────────────────────────────────────

  _startPolling() {
    this._stopPolling();
    this._pollingTimer = setInterval(() => this._pollPrices(), POLLING_FALLBACK_INTERVAL);
  }

  _stopPolling() {
    if (this._pollingTimer) {
      clearInterval(this._pollingTimer);
      this._pollingTimer = null;
    }
  }

  /** Whether the offers known for a market are newer than an answer that was asked for at `asked` (ms). */
  _hasNewerOffers(marketId, asked) {
    return this._livePrices.has(marketId)
      || this._bookPrices.get(marketId)?.got >= asked
      || (this._wasLive.ids.has(marketId) && this._wasLive.at >= asked); // live meanwhile, and lost again
  }

  async _pollPrices() {
    if (!this._enabled) return;
    // Don't hammer Gamma API while the circuit breaker is tripped — the 30s
    // polling interval ignores backoff and would extend the rate limit window.
    if (isClobRateLimited()) return;
    try {
      // The markets on screen, then the 300 with the most volume.
      // Intentionally uses /markets (not /events) — only needs prices, not tags.
      const urls = [0, 100, 200].map((offset) => `${GAMMA_API}/markets?limit=100&offset=${offset}&active=true&closed=false&order=volume&ascending=false`);
      const onScreen = this._watchedMarkets.map((m) => m.id).filter((id) => /^\d+$/.test(id)).slice(0, 100);
      if (onScreen.length > 0) urls.unshift(`${GAMMA_API}/markets?limit=100&${onScreen.map((id) => `id=${id}`).join('&')}`);
      for (const url of urls) {
        const asked = Date.now();
        const notedThen = this._tradesNoted;
        const res = await this._bgFetch(url);
        if (res.status === 429 || res.status === 403) {
          this._handleRateLimit(res.status);
          break;
        }
        if (!res.ok) break;
        const data = await res.json();
        if (!Array.isArray(data)) break;

        const updates = new Map();
        for (const { id, closed, bestBid, bestAsk, lastTradePrice } of processMarkets(data)) {
          if (closed || this._settled.has(id)) continue;
          this._polled.set(id, Date.now());
          const lastTrade = this._lastTradeFields(id, lastTradePrice, notedThen);
          if (this._hasNewerOffers(id, asked)) {
            updates.set(id, lastTrade);
            continue;
          }
          this._bookPrices.delete(id);
          updates.set(id, { ...quoteFields(bestBid, bestAsk), ...lastTrade });
        }
        // Not after the other requests: a trade or an order book that comes in by then is newer
        if (updates.size > 0) this._opts.onPriceUpdate?.(updates);
      }
    } catch (err) {
      if (err.name !== 'AbortError') console.warn('[RefreshManager] Polling error:', err.message);
    }
  }

  // ── Worker (Tier 2 & 3) ──────────────────────────────────────

  _startWorker() {
    this._noteTier3Timer(TIER3_INTERVAL * getBackoffMultiplier());
    try {
      this._worker = new Worker(
        new URL('./refreshWorker.js', import.meta.url),
        { type: 'module' }
      );

      this._worker.onmessage = (e) => {
        switch (e.data.type) {
          case 'tier2Tick':
            this._runTier2();
            break;
          case 'tier3Tick':
            this._noteTier3Timer();
            this._runTier3();
            break;
        }
      };

      this._worker.onerror = (err) => {
        console.error('[RefreshManager] Worker error:', err);
      };

      this._worker.postMessage({
        type: 'start',
        tier2Interval: TIER2_INTERVAL * getBackoffMultiplier(),
        tier3Interval: TIER3_INTERVAL * getBackoffMultiplier(),
      });
    } catch (err) {
      console.error('[RefreshManager] Worker creation failed, using setInterval fallback:', err);
      // Fallback: use main-thread timers
      this._tier2FallbackTimer = setInterval(() => this._runTier2(), TIER2_INTERVAL * getBackoffMultiplier());
      this._tier3FallbackTimer = setInterval(() => { this._noteTier3Timer(); this._runTier3(); }, TIER3_INTERVAL * getBackoffMultiplier());
    }
  }

  // ── Tier 2: New Market Discovery ──────────────────────────────

  async _runTier2() {
    if (!this._enabled || this._tier2Running) return;

    // Cooldown: skip if Tier 2 completed less than TIER2_COOLDOWN ago
    if (Date.now() - this._tier2LastCompleted < TIER2_COOLDOWN) return;
    if (Date.now() < gammaPauseEnds()) return; // the website said to slow down

    this._tier2Running = true;

    try {
      const existingMarkets = this._opts.getCurrentMarkets?.() || [];
      const existingIds = new Set(existingMarkets.map((m) => m.id));
      // Dedupe within this run too: pages are fetched sequentially ordered
      // by createdAt, so a market created mid-run shifts offsets and can
      // appear on two pages — without this, it would be added twice
      // (duplicate rows / duplicate React keys).
      const seenThisRun = new Set();

      const newMarkets = [];
      for (let page = 0; page < NEW_MARKET_PAGES; page++) {
        // Fetch from /events to get event-level tags, which give the category.
        // Same event-level floor as the catalog crawl (CATALOG_MIN_VOLUME).
        // NOTE: /events filters by `volume_min`; it silently IGNORES
        // `volume_num_min` (that's the /markets name).
        const url = `${GAMMA_API}/events?limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}&active=true&closed=false&order=createdAt&ascending=false&volume_min=${CATALOG_MIN_VOLUME}`;
        const res = await this._bgFetch(url);

        if (res.status === 429 || res.status === 403) {
          pauseGamma(res.status, res.headers.get('Retry-After'));
          this._handleRateLimit(res.status);
          break;
        }
        if (!res.ok) break;

        const events = await res.json();
        if (!Array.isArray(events) || events.length === 0) break;

        const added = flattenEventsToMarkets(events).filter((m) => !existingIds.has(m.id) && !seenThisRun.has(m.id) && !this._closed.has(m.id));
        for (const m of added) seenThisRun.add(m.id);
        newMarkets.push(...processMarkets(added));
      }

      if (newMarkets.length > 0) {
        console.log(`[RefreshManager] Tier 2: Found ${newMarkets.length} new markets`);
        this._opts.onNewMarkets?.(newMarkets);

        // Subscribe to new market assets (queued by the stream while polling)
        const newAssets = this._indexMarketAssets(newMarkets);
        if (newAssets.length > 0 && this._ws) {
          this._ws.subscribe(newAssets);
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.warn('[RefreshManager] Tier 2 error:', err.message);
      }
    } finally {
      this._tier2Running = false;
      this._tier2LastCompleted = Date.now();
    }
  }

  // ── Tier 3: Full Catalog Refresh ──────────────────────────────

  async _runTier3() {
    if (!this._enabled || this._tier3Running) return;
    if (Date.now() < gammaPauseEnds()) { // the website said to slow down
      this._tier3Due = true;
      return;
    }
    this._tier3Running = true;
    // This run's own controller. resetTier3Timer()/stop() abort it and null
    // this._tier3Controller (and may start a new run) while we're awaiting;
    // fetchCatalog resolves with partial results on abort rather than
    // throwing, so every check reads the local `signal`, and `finally` only
    // clears state that still belongs to this run.
    const controller = new AbortController();
    this._tier3Controller = controller;
    const { signal } = controller;
    const start = this._startingNow();

    try {
      this._opts.onStatusChange?.({ ws: this.wsStatus, tier: 3, message: 'Full refresh in progress...' });

      const { markets: raw, complete, rateLimited = false } = await fetchCatalog(
        null, // no progress callback for background refresh
        signal
      );

      if (signal.aborted) return;
      this._tier3Due = rateLimited;

      // Deduplicate
      const seen = new Set();
      const deduped = raw.filter((m) => {
        if (seen.has(m.id)) return false;
        seen.add(m.id);
        return true;
      });

      if (signal.aborted) return;
      const allProcessed = await processAllInWorker(deduped);
      if (signal.aborted) return;
      const currentMarkets = this._opts.getCurrentMarkets?.() || [];
      // An open catalog is never empty: a server that answers that is broken
      if (allProcessed.length === 0) this._opts.onRefreshFailed?.();
      if (allProcessed.length === 0 && currentMarkets.length > 0) {
        console.warn('[RefreshManager] Tier 3: the catalog came back empty — keeping the current markets');
        this._opts.onStatusChange?.({ ws: this.wsStatus, tier: null, message: null });
        return;
      }
      const processed = await mergeCrawl(allProcessed, currentMarkets, complete, this._unconfirmedMisses, signal);
      if (signal.aborted) return;

      // Applied even if no price moved: volumes, fees and end dates change too.
      // Removed (possibly resolved) markets drop out with the new array —
      // no per-id onResolution call needed.
      if (allProcessed.length > 0) this._opts.onFullRefresh?.(applyPrices(processed, this._newerThan(processed, start)), complete);

      // Rebuild asset index
      this.rebuildAssetIndex(processed);
      this._listStart = start;
      this.restoreLivePrices();

      const before = new Set(currentMarkets.map((m) => m.id));
      const after = new Set(processed.map((m) => m.id));
      const added = processed.filter((m) => !before.has(m.id)).length;
      const removed = currentMarkets.filter((m) => !after.has(m.id)).length;
      console.log(`[RefreshManager] Tier 3: ${added} added, ${removed} removed`);

      this._opts.onStatusChange?.({ ws: this.wsStatus, tier: null, message: null });
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.warn('[RefreshManager] Tier 3 error:', err.message);
        this._opts.onRefreshFailed?.();
      }
    } finally {
      // A newer run may have started after this one was aborted — leave its state alone
      if (this._tier3Controller === controller) {
        this._tier3Running = false;
        this._tier3Controller = null;
      }
    }
  }

  // ── Price Flush ───────────────────────────────────────────────

  _flushPriceUpdates(batch) {
    // batch: Map<assetId, {bestBid, bestAsk, timestamp} or {pays}>
    // Convert to Map<marketId, update>. YES and NO are two views of the same
    // offers: one is derived from the other so the pair can't drift apart. The
    // newer quote wins, and the YES-token's when both are as new.
    const updates = new Map();
    const quotes = new Map(); // marketId → { fields, at, side }
    const left = new Set(); // no longer subscribed: these quotes were still on their way

    for (const [assetId, update] of batch) {
      const mapping = this._assetToMarket.get(assetId);
      if (!mapping) continue;

      const { marketId, side } = mapping;
      if (update.pays != null) {
        updates.set(marketId, settledFields((side === 'yes') === (update.pays === 1) ? 'YES' : 'NO'));
        continue;
      }
      if (this._ws && !this._ws.subscribedAssets.has(assetId)) left.add(marketId);
      const at = Number(update.timestamp) || 0;
      const known = quotes.get(marketId) ?? this._livePrices.get(marketId);
      if (known && ((at > 0 && at < known.at) || (at === known.at && known.side === 'yes'))) continue;
      const { bestBid, bestAsk } = update;
      quotes.set(marketId, { at, side, fields: side === 'yes' ? quoteFields(bestBid, bestAsk) : quoteFields(otherSide(bestAsk), otherSide(bestBid)) });
    }

    for (const [id, { fields, at }] of quotes) {
      if (updates.has(id) || this._settled.has(id)) continue;
      if (!left.has(id)) this._setLive(id, fields, at);
      updates.set(id, fields);
    }
    if (updates.size > 0) this._opts.onPriceUpdate?.(updates);
  }

  // ── Rate Limit Management ─────────────────────────────────────

  _handleRateLimit(statusCode = 429) {
    // Delegate to unified ApiHealthManager — triggers circuit breaker,
    // concurrency reduction, and backoff escalation in one call.
    // Worker interval updates happen via the onBackoffChange subscription.
    handleRateLimit(statusCode);
  }

  // ── Tab Visibility ────────────────────────────────────────────

  _onVisibilityChange() {
    if (document.hidden) {
      if (this._ws) this._ws.pause();
      this._forgetLivePrices(); // the stream drops quotes until the tab is back
    } else {
      if (this._ws) this._ws.resume();
      // If polling was active, do an immediate poll on return
      if (this._usePolling) {
        this._pollPrices();
      }
    }
  }
}

// ── Smart Diff ──────────────────────────────────────────────────

// A market missing from this many consecutive INCOMPLETE crawls is dropped
// anyway — otherwise a band that keeps failing would keep resolved markets
// forever.
export const MAX_UNCONFIRMED_REFRESHES = 3;

/**
 * After an INCOMPLETE catalog crawl (a band stopped early on a failed page,
 * rate limit, or page cap), markets missing from the crawl are unconfirmed,
 * not removed: keep the current copies so a transient failure can't wipe
 * thousands of rows until the next refresh. A complete crawl is authoritative.
 *
 * `misses` (marketId → consecutive unconfirmed refreshes) persists across
 * calls and is updated in place: a market seen again resets to 0, and one
 * unconfirmed for MAX_UNCONFIRMED_REFRESHES refreshes in a row is dropped.
 */
export function keepUnconfirmedMarkets(crawled, currentMarkets, complete, misses = new Map()) {
  if (complete) {
    misses.clear();
    return crawled;
  }
  const crawledIds = new Set(crawled.map((m) => m.id));
  for (const id of crawledIds) misses.delete(id);

  const kept = [];
  let dropped = 0;
  for (const m of currentMarkets) {
    if (crawledIds.has(m.id)) continue;
    const count = (misses.get(m.id) || 0) + 1;
    if (count >= MAX_UNCONFIRMED_REFRESHES) {
      misses.delete(m.id);
      dropped++;
    } else {
      misses.set(m.id, count);
      kept.push(m);
    }
  }
  if (kept.length > 0 || dropped > 0) {
    console.warn(`[RefreshManager] keeping ${kept.length} markets the crawl didn't reach` +
      (dropped > 0 ? `, dropping ${dropped} unconfirmed for ${MAX_UNCONFIRMED_REFRESHES} refreshes in a row` : ''));
  }
  return kept.length > 0 ? crawled.concat(kept) : crawled;
}

// Asking which markets have closed takes one request per 100 of them
const MAX_CLOSED_CHECKS = 20;

/**
 * The market list after a crawl. A market that a complete crawl does not have
 * may only have moved while it ran (a trade can carry an event past the page
 * being read), so it is removed once Polymarket says that it has closed, or
 * after MAX_UNCONFIRMED_REFRESHES crawls in a row without it.
 */
export async function mergeCrawl(crawled, currentMarkets, complete, misses, signal) {
  if (!complete) return keepUnconfirmedMarkets(crawled, currentMarkets, false, misses);
  const found = new Set(crawled.map((m) => m.id));
  const missing = currentMarkets.filter((m) => !found.has(m.id) && !m.closed);
  if (missing.length === 0 || missing.length > MAX_CLOSED_CHECKS * 100) return keepUnconfirmedMarkets(crawled, currentMarkets, true, misses);
  const closed = new Set();
  try {
    for (let i = 0; i < missing.length; i += 100) {
      for (const m of await fetchClosedMarkets(missing.slice(i, i + 100).map((x) => x.id), signal)) closed.add(m.id);
    }
  } catch (err) {
    if (signal?.aborted) return crawled;
    console.warn('[RefreshManager] Could not ask which markets have closed:', err.message);
  }
  return keepUnconfirmedMarkets(crawled, missing.filter((m) => !closed.has(m.id)), false, misses);
}
