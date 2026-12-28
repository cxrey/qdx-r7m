/**
 * WebSocketPriceStream — connects to Polymarket's market WebSocket
 * for real-time price streaming (Tier 1).
 *
 * Protocol (docs.polymarket.com/market-data/realtime-data, re-verified 2026-10-26;
 * unchanged since 2026-07-19). Asset IDs are the market's trading IDs —
 * CTF token IDs for Protocol V1 markets, position IDs for V2 (processMarket
 * picks them by market.version):
 *   URL: wss://ws-subscriptions-clob.polymarket.com/ws/market
 *   Handshake: { assets_ids: [], type: "market", initial_dump, custom_feature_enabled }
 *   Subscribe: { operation: "subscribe", assets_ids: [...], custom_feature_enabled }
 *   Unsubscribe: { operation: "unsubscribe", assets_ids: [...] }
 *   Heartbeat: send text "PING" every 10s, expect text "PONG"
 *   Events: price_change, last_trade_price, book, tick_size_change — always
 *           (we use price_change, book for the first price, and
 *           last_trade_price for wide quotes);
 *           best_bid_ask, new_market, market_resolved — ONLY when
 *           custom_feature_enabled: true is sent (we rely on new_market for
 *           Tier-2 discovery and market_resolved for resolution callbacks).
 *   initial_dump: false — concerns the (empty) handshake only: each later
 *   subscribe still sends one order book per asset. That is the first live
 *   price of a market, and the first one after a reconnect.
 */

const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';
const PING_INTERVAL = 10_000;      // 10s heartbeat
const PONG_TIMEOUT = 10_000;       // 10s to receive PONG
const MAX_RECONNECT_ATTEMPTS = 10;
const RECONNECT_BASE_DELAY = 1000;
const MAX_ASSETS_PER_SUB = 150;    // assets per subscribe message: all 10K prices arrive in ~7s
const SUB_STAGGER_DELAY = 100;     // ms between subscribe chunks (at 20-40ms the server closes with 1013)
const MAX_WS_ASSETS = 10_000;      // cap: top 5000 markets × 2 sides

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

export class WebSocketPriceStream {
  /**
   * @param {object} opts
   * @param {function} opts.onPriceChange  — (assetId, {price, bestBid, bestAsk, timestamp}) => void
   * @param {function} [opts.onTrade]      — (assetId, price) => void
   * @param {function} opts.onResolution   — (winningAssetId, {winningOutcome, assetIds, timestamp}) => void
   * @param {function} opts.onNewMarket    — (data) => void
   * @param {function} opts.onStatusChange — ('connecting'|'connected'|'disconnected'|'error') => void
   */
  constructor({ onPriceChange, onTrade, onResolution, onNewMarket, onStatusChange }) {
    this._onPriceChange = onPriceChange;
    this._onTrade = onTrade || (() => {});
    this._onResolution = onResolution;
    this._onNewMarket = onNewMarket;
    this._onStatusChange = onStatusChange || (() => {});

    this._ws = null;
    this._subscribedAssets = new Set();
    this._pendingSubscribes = new Set();
    this._pendingUnsubscribes = new Set();

    this._pingTimer = null;
    this._pongTimer = null;
    this._reconnectAttempts = 0;
    this._reconnectTimer = null;
    this._status = 'disconnected';
    this._destroyed = false;
    this._paused = false;
    this._pauseDisconnectTimer = null;
    this._extraAssets = new Set(); // subscribed beyond MAX_WS_ASSETS while on screen, see watch()
    this._subscribing = false;  // true while staggered subscription is in progress
  }

  // ── Public API ────────────────────────────────────────────────

  connect() {
    if (this._destroyed) return;
    this._setStatus('connecting');
    this._cleanup();

    try {
      this._ws = new WebSocket(WS_URL);
    } catch (err) {
      console.error('[WS] Failed to create WebSocket:', err);
      this._scheduleReconnect();
      return;
    }

    this._ws.onopen = () => {
      console.log('[WS] Connected');
      this._reconnectAttempts = 0;

      // Send handshake — custom_feature_enabled unlocks new_market /
      // market_resolved events; initial_dump: false skips unused book snapshots
      this._send({ assets_ids: [], type: 'market', initial_dump: false, custom_feature_enabled: true });

      // Start heartbeat immediately (server expects it)
      this._startPing();

      // Stagger-subscribe to pending/existing assets
      const allAssets = new Set([...this._subscribedAssets, ...this._pendingSubscribes]);
      this._pendingSubscribes.clear();
      if (allAssets.size > 0) {
        this._staggerSubscribe([...allAssets]);
      }

      // Process pending unsubscribes
      if (this._pendingUnsubscribes.size > 0) {
        this._sendUnsubscribe([...this._pendingUnsubscribes]);
        this._pendingUnsubscribes.clear();
      }

      this._setStatus('connected');
    };

    this._ws.onmessage = (event) => {
      this._handleMessage(event.data);
    };

    this._ws.onerror = (event) => {
      console.error('[WS] Error:', event);
    };

    this._ws.onclose = (event) => {
      console.log(`[WS] Closed: code=${event.code} reason=${event.reason}`);
      this._stopPing();
      this._subscribing = false;
      this._setStatus('disconnected');
      // While paused (tab hidden) a close is either the intentional 5-min
      // disconnect or a drop we don't need to repair yet — resume()
      // reconnects when the tab becomes visible again.
      if (!this._destroyed && !this._paused) {
        this._scheduleReconnect();
      }
    };
  }

  disconnect() {
    this._destroyed = true;
    this._cleanup();
    this._setStatus('disconnected');
  }

  /**
   * Subscribe to price updates for the given asset IDs (clobTokenIds).
   * Can be called before connection is open — will queue.
   * Caps at MAX_WS_ASSETS to avoid overloading the connection.
   */
  subscribe(assetIds) {
    if (!assetIds || assetIds.length === 0) return;

    // Cap total subscribed assets. The extra ones don't count, and stop being
    // extra when it is their turn.
    const remaining = MAX_WS_ASSETS - (this._subscribedAssets.size - this._extraAssets.size);
    const kept = assetIds
      .filter((id) => !this._subscribedAssets.has(id) || this._extraAssets.has(id))
      .slice(0, Math.max(0, remaining));
    kept.forEach((id) => this._extraAssets.delete(id));
    this._addAssets(kept.filter((id) => !this._subscribedAssets.has(id)));
  }

  /**
   * Keep the markets on screen subscribed, beyond MAX_WS_ASSETS if need be.
   * The extra ones of the previous call are dropped once they are off screen.
   * @returns {string[]} the dropped asset ids
   */
  watch(assetIds) {
    const onScreen = new Set(assetIds);
    const left = [...this._extraAssets].filter((id) => !onScreen.has(id));
    left.forEach((id) => this._extraAssets.delete(id));
    this.unsubscribe(left);

    const extra = [...onScreen].filter((id) => !this._subscribedAssets.has(id));
    extra.forEach((id) => this._extraAssets.add(id));
    this._addAssets(extra);
    return left;
  }

  _addAssets(newIds) {
    if (newIds.length === 0) return;

    newIds.forEach((id) => {
      this._subscribedAssets.add(id);
      this._pendingUnsubscribes.delete(id);
    });

    if (this._ws && this._ws.readyState === WebSocket.OPEN) {
      this._staggerSubscribe(newIds);
    } else {
      newIds.forEach((id) => this._pendingSubscribes.add(id));
    }
  }

  /**
   * Unsubscribe from specific asset IDs.
   */
  unsubscribe(assetIds) {
    if (!assetIds || assetIds.length === 0) return;
    assetIds.forEach((id) => {
      this._subscribedAssets.delete(id);
      this._extraAssets.delete(id);
      this._pendingSubscribes.delete(id);
    });

    if (this._ws && this._ws.readyState === WebSocket.OPEN) {
      this._sendUnsubscribe(assetIds);
    } else {
      assetIds.forEach((id) => this._pendingUnsubscribes.add(id));
    }
  }

  /** Pause processing (tab hidden). Still receives but drops. */
  pause() {
    this._paused = true;
    // Disconnect after 5 minutes if still paused
    this._pauseDisconnectTimer = setTimeout(() => {
      if (this._paused && this._ws) {
        console.log('[WS] Disconnecting after 5min hidden');
        this._ws.close();
      }
    }, 5 * 60 * 1000);
  }

  /** Resume processing (tab visible). Reconnect if needed. */
  resume() {
    this._paused = false;
    if (this._pauseDisconnectTimer) {
      clearTimeout(this._pauseDisconnectTimer);
      this._pauseDisconnectTimer = null;
    }
    if (!this._ws || this._ws.readyState !== WebSocket.OPEN) {
      this._reconnectAttempts = 0;
      this.connect();
    }
  }

  get status() {
    return this._status;
  }

  get subscribedCount() {
    return this._subscribedAssets.size;
  }

  /** Asset IDs currently subscribed (or queued to be). Read-only view. */
  get subscribedAssets() {
    return this._subscribedAssets;
  }

  // ── Private ───────────────────────────────────────────────────

  _send(data) {
    if (this._ws && this._ws.readyState === WebSocket.OPEN) {
      this._ws.send(JSON.stringify(data));
    }
  }

  /**
   * Subscribe in staggered chunks to avoid flooding the server.
   * Sends MAX_ASSETS_PER_SUB assets every SUB_STAGGER_DELAY ms.
   */
  async _staggerSubscribe(assetIds) {
    if (this._subscribing) {
      // Already subscribing — add to pending for next round
      assetIds.forEach((id) => this._pendingSubscribes.add(id));
      return;
    }
    this._subscribing = true;

    const total = assetIds.length;
    let sent = 0;

    for (let i = 0; i < total; i += MAX_ASSETS_PER_SUB) {
      if (this._destroyed || !this._ws || this._ws.readyState !== WebSocket.OPEN) break;

      const chunk = assetIds.slice(i, i + MAX_ASSETS_PER_SUB);
      this._send({ operation: 'subscribe', assets_ids: chunk, custom_feature_enabled: true });
      sent += chunk.length;

      if (i + MAX_ASSETS_PER_SUB < total) {
        await delay(SUB_STAGGER_DELAY);
      }
    }

    console.log(`[WS] Subscribed to ${sent} assets (of ${total} requested, ${this._subscribedAssets.size} total)`);
    this._subscribing = false;

    // Process any that accumulated while we were subscribing
    if (this._pendingSubscribes.size > 0) {
      const next = [...this._pendingSubscribes];
      this._pendingSubscribes.clear();
      this._staggerSubscribe(next);
    }
  }

  _sendUnsubscribe(assetIds) {
    for (let i = 0; i < assetIds.length; i += MAX_ASSETS_PER_SUB) {
      const chunk = assetIds.slice(i, i + MAX_ASSETS_PER_SUB);
      this._send({ operation: 'unsubscribe', assets_ids: chunk });
    }
  }

  _handleMessage(raw) {
    // PONG must be handled even while paused: the heartbeat keeps running
    // when the tab is hidden, and dropping replies trips the pong timeout,
    // forcing a reconnect + full re-subscribe every ~20s.
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed === 'PONG' || trimmed === 'pong') {
        this._onPong();
        return;
      }
    }

    if (this._paused) return;

    let events;
    try {
      const parsed = JSON.parse(raw);
      events = Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return; // non-JSON, ignore
    }

    for (const evt of events) {
      if (!evt || !evt.event_type) continue;

      switch (evt.event_type) {
        case 'price_change':
          this._handlePriceChange(evt);
          break;
        case 'best_bid_ask':
          this._emitQuote(evt.asset_id, evt.best_bid, evt.best_ask, evt.timestamp);
          break;
        case 'book':
          this._handleBook(evt);
          break;
        case 'market_resolved':
          this._handleResolution(evt);
          break;
        case 'new_market':
          if (this._onNewMarket) this._onNewMarket(evt);
          break;
        case 'last_trade_price':
          // Not a price change: trade prints are a different measure than the
          // bid/ask mid, and the displayed price would flip between the two.
          // They only stand in for a mid that is too wide to use.
          if (evt.asset_id) this._onTrade(evt.asset_id, evt.price);
          break;
        // tick_size_change — ignored
      }
    }
  }

  _handlePriceChange(evt) {
    if (!evt.price_changes || !Array.isArray(evt.price_changes)) return;
    // NOTE: pc.price is the order-book LEVEL whose size changed (e.g. a
    // resting bid deep in the book), not the market price. The market price
    // is the mid of best_bid/best_ask, which each entry also carries.
    for (const pc of evt.price_changes) {
      this._emitQuote(pc.asset_id, pc.best_bid, pc.best_ask, evt.timestamp);
    }
  }

  /**
   * A token's whole order book, sent when it is subscribed (and after trades).
   * Without it a quiet market would keep the market list's older price until
   * its next quote, after a reconnect too.
   */
  _handleBook(evt) {
    const prices = (levels) => (Array.isArray(levels) ? levels.map((l) => parseFloat(l.price)) : []);
    // An empty side gives ±Infinity, which _emitQuote skips
    this._emitQuote(evt.asset_id, Math.max(...prices(evt.bids)), Math.min(...prices(evt.asks)), evt.timestamp);
  }

  /**
   * Emit a mid-price update from a best bid/ask pair; skip if either is
   * missing/invalid.
   *
   * One-sided books are skipped DELIBERATELY: an empty bid side arrives as
   * best_bid 0 and an empty ask side as best_ask 1, and there is no
   * meaningful mid between them — the market keeps its last good price until
   * a two-sided quote returns. Don't fall back to price_changes[].price: that
   * is the order-book level that changed, not the market price.
   */
  _emitQuote(assetId, rawBid, rawAsk, timestamp) {
    if (!assetId) return;
    const bestBid = parseFloat(rawBid);
    const bestAsk = parseFloat(rawAsk);
    if (!isFinite(bestBid) || !isFinite(bestAsk) || bestBid <= 0 || bestAsk >= 1 || bestAsk < bestBid) return;
    this._onPriceChange(assetId, {
      price: (bestBid + bestAsk) / 2,
      bestBid,
      bestAsk,
      timestamp,
    });
  }

  _handleResolution(evt) {
    // Payload: { winning_asset_id, winning_outcome, assets_ids: [...], market }
    if (!evt.winning_asset_id) return;
    this._onResolution(evt.winning_asset_id, {
      winningOutcome: evt.winning_outcome ?? null,
      assetIds: Array.isArray(evt.assets_ids) ? evt.assets_ids : [],
      timestamp: evt.timestamp,
    });
  }

  // ── Heartbeat ─────────────────────────────────────────────────

  _startPing() {
    this._stopPing();
    this._pingTimer = setInterval(() => {
      if (this._ws && this._ws.readyState === WebSocket.OPEN) {
        try {
          this._ws.send('PING');
        } catch { /* ignore */ }

        // Time the first unanswered PING. A later PING must not restart the
        // timer: the interval is as long as the timeout, so it would never fire.
        if (this._pongTimer) return;
        this._pongTimer = setTimeout(() => {
          console.warn('[WS] Pong timeout — reconnecting');
          const ws = this._ws;
          if (!ws) return;
          // A dead peer never answers the closing handshake, and Chromium waits
          // 60s for it before firing onclose. Handle the close now instead.
          const handleClose = ws.onclose;
          ws.onclose = null;
          ws.onmessage = null;
          ws.close();
          handleClose?.({ code: 1006, reason: 'no PONG' });
        }, PONG_TIMEOUT);
      }
    }, PING_INTERVAL);
  }

  _stopPing() {
    if (this._pingTimer) { clearInterval(this._pingTimer); this._pingTimer = null; }
    if (this._pongTimer) { clearTimeout(this._pongTimer); this._pongTimer = null; }
  }

  _onPong() {
    if (this._pongTimer) { clearTimeout(this._pongTimer); this._pongTimer = null; }
  }

  // ── Reconnection ──────────────────────────────────────────────

  _scheduleReconnect() {
    if (this._destroyed || this._reconnectTimer) return;
    if (this._reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      console.error(`[WS] Max reconnect attempts (${MAX_RECONNECT_ATTEMPTS}) reached — falling back to polling`);
      this._setStatus('error');
      return;
    }

    const d = RECONNECT_BASE_DELAY * Math.pow(2, this._reconnectAttempts);
    const jitter = d * 0.3 * Math.random();
    const totalDelay = Math.min(d + jitter, 30_000);

    console.log(`[WS] Reconnecting in ${Math.round(totalDelay)}ms (attempt ${this._reconnectAttempts + 1})`);
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      this._reconnectAttempts++;
      this.connect();
    }, totalDelay);
  }

  _cleanup() {
    this._stopPing();
    this._subscribing = false;
    if (this._reconnectTimer) { clearTimeout(this._reconnectTimer); this._reconnectTimer = null; }
    if (this._pauseDisconnectTimer) { clearTimeout(this._pauseDisconnectTimer); this._pauseDisconnectTimer = null; }
    if (this._ws) {
      this._ws.onopen = null;
      this._ws.onmessage = null;
      this._ws.onerror = null;
      this._ws.onclose = null;
      if (this._ws.readyState === WebSocket.OPEN || this._ws.readyState === WebSocket.CONNECTING) {
        this._ws.close();
      }
      this._ws = null;
    }
  }

  _setStatus(status) {
    if (this._status === status) return;
    this._status = status;
    this._onStatusChange(status);
  }
}
