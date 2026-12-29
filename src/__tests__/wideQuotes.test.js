// @vitest-environment jsdom
/**
 * A bid and offer more than 10c apart don't set a price: the last trade does,
 * or else the last good price stays and is marked as out of date.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement as h } from 'react';
import { render, cleanup, fireEvent } from '@testing-library/react';

vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal()), fetchCatalog: vi.fn() }));
vi.mock('../workerManager', () => ({ processAllInWorker: vi.fn(async (raw) => raw) }));

import { fetchCatalog } from '../api';
import { RefreshManager } from '../RefreshManager';
import { mergePendingPrice } from '../utils/pendingPrices';
import { diffPriceSnapshot, staleMarkChanged } from '../utils/priceSnapshot';
import { isWideQuote, tradedPrice } from '../utils/quotePrice';
import { processMarket } from '../processMarket';
import KellyCalculator from '../components/KellyCalculator';

class FakeSocket {
  static OPEN = 1;
  constructor() { this.readyState = 1; }
  send() {}
  close() {}
}

const market = (over = {}) => ({ id: 'm', question: 'm?', yesPrice: 0.05, noPrice: 0.95, clobTokenIds: ['y', 'n'], ...over });

/** A live manager whose updates reach `state.market` through App's own helpers. */
function live(m) {
  const state = { market: m };
  const pending = new Map();
  const mgr = new RefreshManager({
    getCurrentMarkets: () => [state.market],
    onFullRefresh: ([next]) => { state.market = next; },
    onPriceUpdate: (u) => { for (const [id, p] of u) mergePendingPrice(pending, id, p); },
    onPriceStale: (s) => { for (const [id, priceStale] of s) mergePendingPrice(pending, id, { priceStale }); },
  });
  mgr.rebuildAssetIndex([m]);
  mgr._enabled = true;
  mgr._startWebSocket();
  mgr._batcher = { enqueue: (id, u) => mgr._flushPriceUpdates(new Map([[id, u]])) };
  const send = (evt) => mgr._ws._handleMessage(JSON.stringify(evt));
  const settle = () => {
    const update = pending.get('m') ?? {};
    const { priceChanged } = diffPriceSnapshot([state.market], pending, 1);
    pending.clear();
    if (priceChanged) {
      state.market = {
        ...state.market,
        yesPrice: update.yesPrice ?? state.market.yesPrice,
        noPrice: update.noPrice ?? state.market.noPrice,
        priceStale: staleMarkChanged(state.market, update) ? update.priceStale : state.market.priceStale,
      };
    }
    return state.market;
  };
  return {
    mgr,
    quote: (bid, ask, asset = 'y') => { send({ event_type: 'best_bid_ask', asset_id: asset, best_bid: String(bid), best_ask: String(ask), timestamp: '1' }); return settle(); },
    trade: (price, asset = 'y') => { send({ event_type: 'last_trade_price', asset_id: asset, price: String(price), size: '10', side: 'BUY', timestamp: '1' }); return settle(); },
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

  it('without a known trade, the last good price stays and is marked', () => {
    const { quote } = live(market());
    expect(quote(0.01, 0.99)).toMatchObject({ yesPrice: 0.05, noPrice: 0.95, priceStale: true });
    expect(quote(0.04, 0.08)).toMatchObject({ yesPrice: 0.06, priceStale: false });
  });

  it("the catalog's last trade is used when it has one", () => {
    const { quote } = live(market({ lastTradePrice: 0.07 }));
    const { yesPrice, noPrice, priceStale } = quote(0.01, 0.99);
    expect(yesPrice).toBe(0.07);
    expect(noPrice).toBeCloseTo(0.93);
    expect(priceStale ?? false).toBe(false);
  });

  it('a trade on either token sets the price while the quote is wide, and clears the mark', () => {
    const { quote, trade } = live(market({ lastTradePrice: 0.07 }));
    quote(0.01, 0.99);
    expect(trade(0.09).yesPrice).toBeCloseTo(0.09);
    expect(trade(0.88, 'n').yesPrice).toBeCloseTo(0.12);
    const unknown = live(market());
    expect(unknown.quote(0.01, 0.99).priceStale).toBe(true);
    expect(unknown.trade(0.06)).toMatchObject({ yesPrice: 0.06, priceStale: false });
  });

  it('a trade does not move a price that has a usable quote', () => {
    const { quote, trade } = live(market());
    quote(0.04, 0.06);
    expect(trade(0.2).yesPrice).toBeCloseTo(0.05);
    expect(quote(0.01, 0.99).yesPrice).toBeCloseTo(0.2); // but it is known once the quote widens
  });

  it('a wide quote on the NO token is treated the same way', () => {
    expect(live(market()).quote(0.01, 0.99, 'n')).toMatchObject({ yesPrice: 0.05, priceStale: true });
  });

  it('a price of 0 or 1 is not a trade price', () => {
    for (const raw of [0, 1, null, undefined, 'n/a']) expect(tradedPrice(raw)).toBeNull();
    expect(live(market({ lastTradePrice: 0 })).quote(0.01, 0.99).priceStale).toBe(true);
  });

  it("a full refresh replaces older live trades with the catalog's last trade", async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1000 });
    const { mgr, quote, trade, settle } = live(market());
    trade(0.2);
    vi.setSystemTime(2000);
    fetchCatalog.mockResolvedValue({ markets: [market({ yesPrice: 0.3, noPrice: 0.7, lastTradePrice: 0.3 })], complete: true });
    await mgr._runTier3();
    settle();
    expect(quote(0.01, 0.99).yesPrice).toBeCloseTo(0.3);
  });
});

describe('prices from the server', () => {
  const raw = (over) => ({ id: 'm', question: 'm?', outcomePrices: '["0.5","0.5"]', clobTokenIds: '["y","n"]', volume: '1', bestBid: 0.01, bestAsk: 0.99, ...over });

  it('a listed market with a wide quote and no trade is marked', () => {
    expect(processMarket(raw()).priceStale).toBe(true);
    expect(processMarket(raw({ lastTradePrice: 0.5 })).priceStale).toBe(false);
    expect(processMarket(raw({ bestBid: 0.49, bestAsk: 0.51 })).priceStale).toBe(false);
    expect(processMarket(raw({ bestBid: undefined, bestAsk: undefined })).priceStale).toBe(false);
  });

  it('polling follows the same rule', async () => {
    const { mgr, settle } = live(market());
    const reply = (m) => vi.stubGlobal('fetch', vi.fn(async (url) => new Response(JSON.stringify(url.includes('offset=0') ? [m] : []))));
    reply(raw());
    await mgr._pollPrices();
    expect(settle()).toMatchObject({ yesPrice: 0.05, priceStale: true });
    reply(raw({ bestBid: 0.05, bestAsk: 0.07, outcomePrices: '["0.06","0.94"]' }));
    await mgr._pollPrices();
    expect(settle()).toMatchObject({ yesPrice: 0.06, priceStale: false });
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

  it('suggests nothing while the price is marked out of date, and says why', () => {
    expect(sizer({ priceStale: true })).toContain('no bet: This price is out of date');
    cleanup();
    expect(sizer({ priceStale: false })).toContain('suggested');
  });
});
