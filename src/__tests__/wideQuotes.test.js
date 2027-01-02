// @vitest-environment jsdom
/**
 * Offers more than 10c apart, or only on one side, give no price: neither
 * their middle, nor the last trade, nor an earlier price takes its place.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement as h } from 'react';
import { render, cleanup, fireEvent } from '@testing-library/react';

vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal()), fetchCatalog: vi.fn() }));
vi.mock('../workerManager', () => ({ processAllInWorker: vi.fn(async (raw) => raw) }));

import { fetchCatalog } from '../api';
import { RefreshManager } from '../RefreshManager';
import { mergePendingPrice } from '../utils/pendingPrices';
import { applyPrices } from '../utils/priceSnapshot';
import { describePrice, isWideQuote, tradedPrice } from '../utils/quotePrice';
import { keepPrices, reportBook, reportTrades } from '../priceReports';
import { processMarket } from '../processMarket';
import KellyCalculator from '../components/KellyCalculator';

class FakeSocket {
  static OPEN = 1;
  constructor() { this.readyState = 1; }
  send() {}
  close() {}
}

const market = (over = {}) => ({ id: 'm', question: 'm?', bestBid: 0.04, bestAsk: 0.06, yesPrice: 0.05, noPrice: 0.95, clobTokenIds: ['y', 'n'], ...over });

/** A live manager whose updates reach `state.market` through App's own helpers. */
function live(m) {
  const state = { market: m };
  const pending = new Map();
  const mgr = new RefreshManager({
    getCurrentMarkets: () => [state.market],
    onFullRefresh: ([next]) => { state.market = next; },
    onPriceUpdate: (u) => { for (const [id, p] of u) mergePendingPrice(pending, id, p); },
  });
  mgr.rebuildAssetIndex([m]);
  mgr._enabled = true;
  mgr._startWebSocket();
  mgr._batcher = { enqueue: (id, u) => mgr._flushPriceUpdates(new Map([[id, u]])) };
  const send = (evt) => mgr._ws._handleMessage(JSON.stringify(evt));
  const settle = () => {
    [state.market] = applyPrices([state.market], pending);
    pending.clear();
    return state.market;
  };
  return {
    mgr,
    quote: (bid, ask, asset = 'y') => { send({ event_type: 'best_bid_ask', asset_id: asset, best_bid: String(bid), best_ask: String(ask), timestamp: '1' }); return settle(); },
    trade: (price, asset = 'y', at = 1) => { send({ event_type: 'last_trade_price', asset_id: asset, price: String(price), size: '10', side: 'BUY', timestamp: String(at) }); return settle(); },
    settle,
  };
}

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket);
  localStorage.clear();
  for (const m of ['log', 'warn', 'debug']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('live quotes', () => {
  it('exactly 10c apart still gives the midpoint; any wider does not', () => {
    for (const [bid, ask] of [[0.25, 0.35], [0.3, 0.4], [0.7, 0.8], [0.001, 0.101]]) expect(isWideQuote(bid, ask)).toBe(false);
    for (const [bid, ask] of [[0.25, 0.351], [0.01, 0.99]]) expect(isWideQuote(bid, ask)).toBe(true);
    expect(live(market()).quote(0.25, 0.35).yesPrice).toBeCloseTo(0.3);
  });

  it('a wide quote takes the price away, and a close one brings it back', () => {
    const { quote } = live(market());
    expect(quote(0.01, 0.99)).toMatchObject({ yesPrice: null, noPrice: null, bestBid: 0.01, bestAsk: 0.99 });
    expect(quote(0.04, 0.08)).toMatchObject({ yesPrice: 0.06, noPrice: 0.94 });
  });

  it('a quote with one side does too', () => {
    const { quote } = live(market());
    expect(quote(0, 0.25)).toMatchObject({ yesPrice: null, noPrice: null, bestBid: null, bestAsk: 0.25 });
    expect(quote(0.78, 1)).toMatchObject({ yesPrice: null, noPrice: null, bestBid: 0.78, bestAsk: null });
    expect(quote(0, 1)).toMatchObject({ yesPrice: null, noPrice: null, bestBid: null, bestAsk: null });
  });

  it("the list's last trade is said, and is not a price", () => {
    const m = live(market({ lastTradePrice: 0.07 })).quote(0.01, 0.99);
    expect(m.yesPrice).toBeNull();
    expect(describePrice(m, 'YES')).toMatchObject({ reliable: false, text: '7¢ last trade' });
    expect(describePrice(m, 'NO')).toMatchObject({ reliable: false, text: '93¢ last trade' });
  });

  it('a trade on either token is the last trade of both, and is not a price', () => {
    const { quote, trade } = live(market({ lastTradePrice: 0.07 }));
    quote(0.01, 0.99);
    expect(trade(0.09, 'y', 1000)).toMatchObject({ yesPrice: null, lastTradePrice: 0.09, lastTradeAt: 1000 });
    expect(trade(0.88, 'n', 2000)).toMatchObject({ yesPrice: null, lastTradePrice: 0.12, lastTradeAt: 2000 });
  });

  it('a trade does not move a price that has a usable quote', () => {
    const { quote, trade } = live(market());
    quote(0.04, 0.06);
    expect(trade(0.2).yesPrice).toBeCloseTo(0.05);
    expect(quote(0.01, 0.99)).toMatchObject({ yesPrice: null, lastTradePrice: 0.2 }); // but it is known once the quote widens
  });

  it('a wide quote on the NO token is treated the same way', () => {
    expect(live(market()).quote(0.01, 0.9, 'n')).toMatchObject({ yesPrice: null, noPrice: null, bestBid: 0.1, bestAsk: 0.99 });
  });

  it('a price of 0 or 1 is not a trade price', () => {
    for (const raw of [0, 1, null, undefined, 'n/a']) expect(tradedPrice(raw)).toBeNull();
    expect(describePrice(live(market({ lastTradePrice: 0 })).quote(0.01, 0.99), 'YES').text).toBe('1¢ to 99¢');
  });

  describe('the list has only the last trade of Yes, without its time', () => {
    const trades = (...rows) => rows.map(([outcome, price, timestamp]) => ({ token_id: outcome === 'Yes' ? 'y' : 'n', outcome, price, timestamp }));
    const poll = async ({ mgr, settle }, lastTradePrice) => {
      vi.stubGlobal('fetch', vi.fn(async (url) => new Response(JSON.stringify(url.includes('offset=0') ? [{ id: 'm', question: 'm?', bestAsk: 0.3, lastTradePrice, clobTokenIds: '["y","n"]' }] : []))));
      await mgr._pollPrices();
      const { lastTradePrice: price, lastTradeAt: at } = settle();
      return [price, at];
    };

    it.each([
      ['in a market whose trade had a time before', { lastTradePrice: 0.001, lastTradeAt: 500 }],
      ['in a market as it came from the list', { lastTradePrice: 0.002, lastTradeAt: null }],
      ['in a market that came from an older list', { lastTradePrice: 0.05, lastTradeAt: null }],
    ])('so it does not replace a newer trade of No, %s', async (_, over) => {
      const m = market(over);
      const app = live(m);
      const stop = keepPrices(app.mgr);
      reportTrades(m, trades(['No', 0.999, 20], ['No', 0.99, 15], ['Yes', 0.002, 10]));
      stop();
      expect(await poll(app, 0.002)).toEqual([0.001, 20_000]);
      expect(await poll(app, 0.002)).toEqual([0.001, 20_000]);
      expect(await poll(app, 0.004)).toEqual([0.004, null]); // somebody traded Yes since
    });

    it('nor one that came live, once the connection is lost', async () => {
      const app = live(market({ lastTradePrice: 0.1 }));
      app.trade(0.12, 'y', 1000); app.trade(0.7, 'n', 2000);
      app.mgr._forgetLivePrices();
      expect(await poll(app, 0.1)).toEqual([0.3, 2000]); // the list can be older too
      expect(await poll(app, 0.12)).toEqual([0.3, 2000]);
      expect(await poll(app, 0.1)).toEqual([0.1, null]); // it had caught up, so this is a new one
    });
  });

  it("a full refresh replaces older live trades with the list's last trade, if that has changed", async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1000 });
    const { mgr, trade, settle } = live(market({ lastTradePrice: 0.1 }));
    trade(0.2, 'y', 900);
    mgr._forgetLivePrices(); // the connection was lost: a newer trade can have been missed
    vi.setSystemTime(2000);
    for (const [listed, said] of [[0.1, 0.2], [0.3, 0.3]]) {
      fetchCatalog.mockResolvedValue({ markets: [market({ yesPrice: null, noPrice: null, lastTradePrice: listed })], complete: true });
      await mgr._runTier3();
      expect(settle().lastTradePrice).toBe(said);
    }
  });
});

describe('while a market list is on its way', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: 1000 }));

  /** Each downloads a list with a last trade price. `meanwhile` happens during the download. */
  const said = ({ lastTradePrice, lastTradeAt = null }) => [lastTradePrice, lastTradeAt]; // a market from a list has no time
  const byItself = async ({ mgr, settle }, lastTradePrice, meanwhile) => {
    fetchCatalog.mockImplementation(async () => { meanwhile?.(); return { markets: [market({ lastTradePrice })], complete: true }; });
    await mgr._runTier3();
    return said(settle());
  };
  const withTheButton = async ({ mgr, settle }, lastTradePrice, meanwhile) => { // as useAutoRefresh does
    mgr.noteListStart();
    meanwhile?.();
    mgr._opts.onFullRefresh([market({ lastTradePrice })]);
    mgr.restoreLivePrices(); // the effect, if the list has other markets than before
    mgr.restoreLivePrices();
    return said(settle());
  };
  const ways = [['by itself', byItself], ['with the button', withTheButton]];

  describe.each(ways)('refreshed %s', (_, refresh) => {
    it.each([
      ['whose last trade of Yes is not known', null, [[0.25, 0.1], [0.3, 0.3]]],
      ['whose last trade of Yes is known', 0.28, [[0.25, 0.1], [0.28, 0.1], [0.25, 0.25]]],
    ])('a trade that comes, %s, is newer than the list, and than the same price in later ones', async (_, lastOfYes, later) => {
      const app = live(market({ lastTradePrice: 0.3 }));
      const meanwhile = () => { vi.setSystemTime(2000); app.mgr.noteTrade('m', 0.1, 1500, { lastOfYes }); app.settle(); };
      expect(await refresh(app, 0.25, meanwhile)).toEqual([0.1, 1500]);
      for (const [listed, price] of later) {
        vi.setSystemTime(Date.now() + 600_000);
        expect(await refresh(app, listed)).toEqual([price, price === 0.1 ? 1500 : null]);
      }
    });

    it('a trade from before the download, also in the same millisecond, is older than a last price in the list that is new', async () => {
      const app = live(market({ lastTradePrice: 0.3 }));
      app.mgr.noteTrade('m', 0.1, 500);
      expect(said(app.settle())).toEqual([0.1, 500]);
      expect(await refresh(app, 0.25)).toEqual([0.25, null]);
    });
  });
});

describe('prices from the server', () => {
  const raw = (over) => ({ id: 'm', question: 'm?', outcomePrices: '["0.5","0.5"]', clobTokenIds: '["y","n"]', volume: '1', bestBid: 0.01, bestAsk: 0.99, ...over });

  it('a listed market has a price only with offers close together, whatever the website lists as its price', () => {
    expect(processMarket(raw({ bestBid: 0.49, bestAsk: 0.51 })).yesPrice).toBe(0.5);
    for (const over of [{}, { lastTradePrice: 0.5 }, { bestBid: 0, bestAsk: 0.51 }, { bestBid: 0.49, bestAsk: 1 }, { bestBid: undefined, bestAsk: undefined }]) {
      expect(processMarket(raw(over))).toMatchObject({ yesPrice: null, noPrice: null });
    }
  });

  it('polling follows the same rule', async () => {
    const { mgr, settle } = live(market());
    const reply = (m) => vi.stubGlobal('fetch', vi.fn(async (url) => new Response(JSON.stringify(url.includes('offset=0') ? [m] : []))));
    reply(raw());
    await mgr._pollPrices();
    expect(settle()).toMatchObject({ yesPrice: null, bestBid: 0.01, bestAsk: 0.99 });
    reply(raw({ bestBid: 0.05, bestAsk: 0.07, outcomePrices: '["0.06","0.94"]' }));
    await mgr._pollPrices();
    expect(settle()).toMatchObject({ yesPrice: 0.06, noPrice: 0.94 });
  });

  it('polling asks in several requests, and what comes in between them is newer than the earlier answers', async () => {
    const m = market({ lastTradePrice: 0.3 });
    const app = live(m);
    const stop = keepPrices(app.mgr);
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url.includes('offset=0')) return new Response(JSON.stringify([raw({ bestBid: 0.05, bestAsk: 0.07, lastTradePrice: 0.3 })]));
      if (url.includes('offset=100')) {
        reportTrades(m, [{ token_id: 'n', outcome: 'No', price: 0.9, timestamp: 20 }]);
        reportBook(m, 'YES', { bids: [{ price: '0.08', size: '1' }], asks: [{ price: '0.1', size: '1' }] });
      }
      return new Response('[]');
    }));
    await app.mgr._pollPrices();
    stop();
    expect(app.settle()).toMatchObject({ bestBid: 0.08, bestAsk: 0.1, yesPrice: 0.09, lastTradePrice: expect.closeTo(0.1), lastTradeAt: 20_000 });
  });

  describe('while a request of a poll is on its way', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: 1000 }));

    /** Polls once. `meanwhile` happens during the first request; the answer to the one for `page` has the market, at 5¢ to 7¢. */
    const poll = async ({ mgr, settle }, { lastTradePrice, meanwhile, page = 'offset=0' } = {}) => {
      vi.stubGlobal('fetch', vi.fn(async (url) => {
        if (url.includes('offset=0')) meanwhile?.();
        return new Response(JSON.stringify(url.includes(page) ? [raw({ bestBid: 0.05, bestAsk: 0.07, lastTradePrice })] : []));
      }));
      await mgr._pollPrices();
      return settle();
    };
    const noteBook = ({ mgr }) => mgr.noteBook('m', 'YES', { bids: [{ price: '0.1', size: '1' }], asks: [{ price: '0.12', size: '1' }] });
    const newer = { bestBid: 0.1, bestAsk: 0.12, yesPrice: 0.11, noPrice: 0.89 };
    const answer = { bestBid: 0.05, bestAsk: 0.07, yesPrice: 0.06, noPrice: 0.94 };

    it('an order book that comes is newer than its answer, and than a list that was on its way too', async () => {
      const app = live(market());
      expect(await poll(app, { meanwhile: () => noteBook(app) })).toMatchObject(newer);
      const told = vi.spyOn(app.mgr._opts, 'onPriceUpdate');
      app.mgr.restoreLivePrices(1000);
      expect(told.mock.lastCall?.[0].get('m')).toMatchObject(newer);
    });

    it('an order book from before the request is older than its answer', async () => {
      const app = live(market());
      noteBook(app);
      vi.setSystemTime(2000);
      expect(await poll(app)).toMatchObject(answer);
    });

    it('a live quote that comes is newer than its answer', async () => {
      const app = live(market());
      expect(await poll(app, { meanwhile: () => app.quote(0.1, 0.12) })).toMatchObject(newer);
    });

    it('a live quote that comes is newer than the answers to the requests after it too', async () => {
      const app = live(market());
      const meanwhile = () => { app.quote(0.1, 0.12); vi.setSystemTime(2000); };
      expect(await poll(app, { meanwhile, page: 'offset=100' })).toMatchObject(newer);
    });

    it('a live quote that comes is newer than its answer also when the connection is lost again, but not than later ones', async () => {
      const app = live(market());
      const meanwhile = () => { app.quote(0.1, 0.12); app.mgr._forgetLivePrices(); };
      expect(await poll(app, { meanwhile })).toMatchObject(newer);
      vi.setSystemTime(2000);
      expect(await poll(app)).toMatchObject(answer);
    });

    it('only the price is left out: the answer still tells the last trade', async () => {
      const app = live(market({ lastTradePrice: 0.3 }));
      expect(await poll(app, { lastTradePrice: 0.25, meanwhile: () => noteBook(app) })).toMatchObject({ ...newer, lastTradePrice: 0.25 });
    });

    it.each([
      ['whose last trade of Yes is not known', null, [[0.25, 0.1], [0.3, 0.3]]],
      ['whose last trade of Yes is known', 0.28, [[0.25, 0.1], [0.28, 0.1], [0.25, 0.25]]],
    ])('a trade that comes, %s, is newer than its answer, and than the same price in later ones', async (_, lastOfYes, later) => {
      const app = live(market({ lastTradePrice: 0.3 }));
      const meanwhile = () => app.mgr.noteTrade('m', 0.1, 20_000, { lastOfYes });
      expect(await poll(app, { lastTradePrice: 0.25, meanwhile })).toMatchObject({ ...answer, lastTradePrice: 0.1, lastTradeAt: 20_000 });
      for (const [listed, said] of later) {
        vi.setSystemTime(Date.now() + 30_000);
        expect(await poll(app, { lastTradePrice: listed })).toMatchObject({ lastTradePrice: said, lastTradeAt: said === 0.1 ? 20_000 : null });
      }
    });

    it('a trade from before the request is older than a last price in its answer that is new', async () => {
      const app = live(market({ lastTradePrice: 0.3 }));
      app.mgr.noteTrade('m', 0.1, 500);
      expect(app.settle()).toMatchObject({ lastTradePrice: 0.1, lastTradeAt: 500 });
      vi.setSystemTime(2000);
      expect(await poll(app, { lastTradePrice: 0.25 })).toMatchObject({ lastTradePrice: 0.25, lastTradeAt: null });
    });
  });
});

describe('the sizer', () => {
  const sizer = (over) => {
    const view = render(h(KellyCalculator, {
      market: market({ yesPrice: 0.4, noPrice: 0.6, flb: { bestSide: 'YES', adjustedYesProb: 0.6, adjustedNoProb: 0.4 }, ...over }),
    }));
    fireEvent.click(view.getByText('expand'));
    fireEvent.change(view.getByRole('slider'), { target: { value: '60' } });
    fireEvent.click(view.getByText('collapse'));
    return view.container.textContent;
  };

  it('suggests nothing without a reliable price, and says why', () => {
    expect(sizer({ yesPrice: null, noPrice: null, bestBid: 0.01, bestAsk: 0.99, lastTradePrice: 0.4 })).toContain('no bet: This market has no reliable price now.');
    cleanup();
    expect(sizer()).toContain('suggested');
  });
});
