// A stand-in for the website that answers from a saved sample: each session of
// the app gets its own. It keeps what it told the app and when, which is what
// the text on screen is judged against.
//
// A market's list entry was saved first and its order book a moment later, so
// the two can differ. They are two moments of one market, and time does not run
// backwards: once the app got the order book in any way, every later answer
// says what the order book said.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const best = (levels, pick) => (levels.length ? pick(...levels.map((l) => Number(l.price))) : null);
const isOffer = (p) => p > 0 && p < 1;
const isClose = ({ bid, ask }) => isOffer(bid) && isOffer(ask) && Math.abs(ask - bid) <= 0.1 + 1e-9;

export const tokensOf = (m) => (m.version === 'v2' ? m.positionIds : JSON.parse(m.clobTokenIds ?? '[]')) ?? [];
/** What the list of markets says, in terms of Yes. */
const listed = (m) => ({ bid: Number(m.bestBid ?? 0), ask: Number(m.bestAsk ?? 1) });
/** What an order book of the Yes token says. */
export const quoteOf = (book) => ({ bid: best(book.bids, Math.max), ask: best(book.asks, Math.min) });

export class Website {
  /**
   * @param {object[]} sample — [{ market, event, books }]
   * @param {object} extra — { [id]: { history, trades } }
   * @param {string} dist — folder with the built app
   */
  constructor(sample, extra, dist) {
    this.dist = path.resolve(dist);
    this.extra = extra;
    this.byId = new Map(sample.map((s) => [String(s.market.id), s]));
    this.byToken = new Map(sample.flatMap((s) => tokensOf(s.market).map((t, side) => [String(t), { ...s, side }])));
    this.byCondition = new Map(sample.map((s) => [s.market.conditionId, s]));
    this.events = new Map();
    for (const { market, event } of sample) {
      if (!this.events.has(event.id)) this.events.set(event.id, { ...event, markets: [] });
      this.events.get(event.id).markets.push(market);
    }
    this.told = new Map(); // id → { quotes: [{ bid, ask, at }], trades: when they were sent }
    this.later = new Set(); // the markets that are at their later moment, that of the order book
    this.shift = 0; // how much the app's clock is ahead (ms)
    this.closed = new Map(); // id → 'Yes' or 'No', who won
    this.noBook = new Set(); // open markets without an order book
    this.pollFromBooks = false; // lists asked for by ID have the later quote, of the order book
    this.requests = [];
  }

  now() { return Date.now() + this.shift; }

  /** The app gets this quote now. */
  tell(id, quote) {
    if (!this.told.has(id)) this.told.set(id, { quotes: [], trades: null });
    const { quotes } = this.told.get(id);
    const latest = quotes.at(-1);
    if (latest?.bid !== quote.bid || latest?.ask !== quote.ask) quotes.push({ ...quote, at: this.now() });
  }

  /** What the app can know now, for the checker. */
  truth(id) {
    const { market } = this.byId.get(id);
    const told = this.told.get(id);
    if (!told) return null;
    const quotes = told.quotes;
    const { bid, ask } = quotes.at(-1);
    const seen = quotes.flatMap((q, i) => (isClose(q) ? [{ price: (q.bid + q.ask) / 2, from: q.at, to: quotes[i + 1]?.at ?? this.now() }] : []));
    let [last, lastAt] = [Number(market.lastTradePrice ?? 0), null];
    const trades = told.trades ? this.extra[id].trades : [];
    if (trades.length > 0) { // the newest trade of either side; the list has only those of Yes
      const newest = trades.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
      last = String(newest.token_id) === String(tokensOf(market)[0]) ? newest.price : 1 - newest.price;
      lastAt = newest.timestamp * 1000;
    }
    return { bid, ask, last, lastAt, seen: isClose({ bid, ask }) ? [] : seen };
  }

  /** The app gets a list entry of this market, as it is now. */
  send(market) {
    const id = String(market.id);
    const book = this.later.has(id) && this.byId.get(id).books[0];
    if (!book) { this.tell(id, listed(market)); return market; }
    const { bid, ask } = quoteOf(book);
    this.tell(id, { bid, ask });
    const mid = isOffer(bid) && isOffer(ask) && Number(((bid + ask) / 2).toFixed(5)); // what the website lists as the price
    return { ...market, bestBid: bid ?? undefined, bestAsk: ask ?? 1, ...(mid && { outcomePrices: JSON.stringify([String(mid), String(Number((1 - mid).toFixed(5)))]) }) };
  }

  /** The order book of a token at the later moment, which begins now. That of No is the mirror image of that of Yes. */
  bookOf(s) {
    const [yes, no] = s.books;
    if (!yes) return undefined;
    this.later.add(String(s.market.id));
    this.tell(String(s.market.id), quoteOf(yes));
    if (s.side === 0) return yes;
    const mirror = (levels) => levels.map((l) => ({ ...l, price: String(Number((1 - l.price).toFixed(6))) }));
    return { ...yes, ...no, bids: mirror(yes.asks), asks: mirror(yes.bids) };
  }

  /** The answer to a request of the app, or undefined. */
  answer(pathname, q) {
    if (pathname === '/gamma-api/events/keyset' || pathname === '/gamma-api/events') {
      let events = [...this.events.values()];
      if (q.has('slug')) events = events.filter((e) => e.slug === q.get('slug'));
      const [min, max, from, to] = ['volume_min', 'volume_max', 'start_date_min', 'start_date_max'].map((k) => q.get(k));
      events = events.filter((e) => (min == null || Number(e.volume) >= Number(min)) && (max == null || Number(e.volume) <= Number(max))
        && (from == null || Date.parse(e.startDate) >= Date.parse(from)) && (to == null || Date.parse(e.startDate) <= Date.parse(to)));
      events.sort((a, b) => b.volume - a.volume);
      const limit = Number(q.get('limit') ?? 20);
      const start = Number(q.get('after_cursor') ?? q.get('offset') ?? 0);
      const page = events.slice(start, start + limit);
      const sent = page.map((e) => ({ ...e, markets: e.markets.map((m) => this.send(m)) }));
      return pathname.endsWith('keyset') ? { events: sent, next_cursor: start + limit < events.length ? String(start + limit) : null } : sent;
    }
    const full = ({ market, event }) => ({ ...market, events: [event] });
    if (pathname === '/gamma-api/markets') {
      const ids = q.getAll('id');
      if (q.get('closed') === 'true') return ids.filter((id) => this.closed.has(id)).map((id) => this.asClosed(id));
      let found = [...this.byId.values()];
      if (ids.length) found = ids.map((id) => this.byId.get(id)).filter(Boolean);
      if (q.has('condition_ids')) found = q.getAll('condition_ids').map((id) => this.byCondition.get(id)).filter(Boolean);
      if (q.has('slug')) found = found.filter((s) => s.market.slug === q.get('slug'));
      if (q.has('offset')) found = found.sort((a, b) => Number(b.market.volume ?? 0) - Number(a.market.volume ?? 0)).slice(Number(q.get('offset')));
      return found.slice(0, Number(q.get('limit') ?? 20)).map((s) => {
        if (this.pollFromBooks) this.later.add(String(s.market.id));
        return this.send(full(s));
      });
    }
    const one = pathname.match(/^\/gamma-api\/markets\/(\d+)$/);
    if (one) return this.byId.has(one[1]) ? this.send(full(this.byId.get(one[1]))) : undefined;
    if (pathname === '/clob-api/book') {
      const s = this.byToken.get(q.get('token_id'));
      if (!s || this.closed.has(String(s.market.id)) || this.noBook.has(String(s.market.id))) return undefined;
      return this.bookOf(s);
    }
    if (pathname === '/data-api/v2/trades') {
      const s = this.byCondition.get(q.get('condition'));
      if (!s) return { data: [] };
      const told = this.told.get(String(s.market.id));
      if (told) told.trades = this.now();
      return { data: this.extra[s.market.id].trades, pagination: { has_more: false, next_cursor: null } };
    }
    if (pathname === '/data-api/v2/prices-history') {
      const s = this.byToken.get(q.get('token_id'));
      const rows = this.extra[s?.market.id]?.history ?? [];
      return { data: s?.side === 1 ? rows.map((r) => ({ ...r, price: 1 - r.price })) : rows, pagination: {} };
    }
    if (pathname.startsWith('/data-api/')) return { data: [], pagination: {} };
    return undefined;
  }

  async start() {
    this.server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      if (/^\/(gamma|clob|data)-api\//.test(url.pathname)) {
        this.requests.push(req.url);
        const body = this.answer(url.pathname, url.searchParams);
        res.writeHead(body === undefined ? 404 : 200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify(body ?? { error: 'not found' }));
        return;
      }
      const file = path.join(this.dist, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
      try {
        const data = await readFile(file);
        res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
        res.end(data);
      } catch { res.writeHead(404).end(); }
    });
    await new Promise((r) => { this.server.listen(0, '127.0.0.1', r); });
    this.address = `http://127.0.0.1:${this.server.address().port}/`;
  }

  /**
   * The live connection. `mode`: 'silent' says nothing, 'books' answers each
   * subscription with the saved order book, as the website does, 'broken' never works.
   */
  async connect(context, mode) {
    this.mode = mode;
    this.socket = null;
    this.followed = new Set();
    await context.routeWebSocket(/ws-subscriptions-clob/, (ws) => {
      if (this.mode === 'broken') { ws.close({ code: 1013 }); return; }
      this.socket = ws;
      ws.onMessage((text) => {
        if (text === 'PING') { ws.send('PONG'); return; }
        const { operation, assets_ids = [] } = JSON.parse(text);
        for (const t of assets_ids) if (operation === 'unsubscribe') this.followed.delete(t); else this.followed.add(t);
        if (operation === 'subscribe' && this.mode === 'books') for (const t of assets_ids) this.sendBook(t);
      });
    });
  }

  /** A market that has closed, as the website lists it. */
  asClosed(id) {
    const { market, event } = this.byId.get(id);
    const prices = this.closed.get(id) === 'Yes' ? ['1', '0'] : ['0', '1'];
    return { ...market, events: [event], closed: true, active: false, umaResolutionStatus: 'resolved', closedTime: new Date(this.now()).toISOString(), outcomePrices: JSON.stringify(prices) };
  }

  /** The market closes now: its order book is gone, and the live connection says who won. */
  close(id, won) {
    this.closed.set(id, won);
    const { market } = this.byId.get(id);
    const tokens = tokensOf(market);
    this.socket?.send(JSON.stringify({ event_type: 'market_resolved', market: market.conditionId, assets_ids: tokens, winning_asset_id: tokens[won === 'Yes' ? 0 : 1], winning_outcome: won, timestamp: String(Date.now()) }));
  }

  /** The live connection sends the saved order book of a token. */
  sendBook(token) {
    const s = this.byToken.get(String(token));
    const book = s && this.bookOf(s);
    if (!book) return;
    this.socket?.send(JSON.stringify({ ...book, timestamp: String(Date.now()), event_type: 'book' }));
  }

  stop() { this.server.closeAllConnections(); this.server.close(); }
}
