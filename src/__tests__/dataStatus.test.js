/** The words for the state of the prices and of the market list: rows 7, 8 and 21 to 27. On screen: appDataStatus.test.js. */
import { describe, it, expect, beforeEach } from 'vitest';
import { createPriceWatch } from '../priceStatus';
import { listStatusText, oldPricesText, pauseText, positionPriceText } from '../utils/dataStatus';
import { whenText } from '../formatters';

const SEC = 1000;
const MIN = 60_000;
const T0 = new Date(2026, 11, 30, 14, 5, 0).getTime();
const t = (ms) => whenText(ms, ms);

describe('the state of the prices', () => {
  let watch;
  let now;
  let state;
  /** Look once a second for `ms`, and return what is said at the end. */
  const look = (ms = 0, changes = {}) => {
    Object.assign(state, changes);
    for (const end = now + ms; now < end;) { now += SEC; watch({ now, ...state }); }
    return watch({ now, ...state }).text;
  };
  const quote = (over) => ({ ...state.live, at: now, quoteAt: now, ...over });
  beforeEach(() => {
    watch = createPriceWatch();
    now = T0;
    state = { hidden: false, enabled: true, ws: 'connected', online: true, listAt: T0 - 5 * MIN, live: { at: T0, quoteAt: T0, connection: 1 } };
  });

  it('live, and connecting at the start', () => {
    expect(look()).toBe('Live');
    watch = createPriceWatch();
    expect(look(0, { ws: 'connecting', live: { at: null, quoteAt: null, connection: 0 } })).toBe('Connecting…');
    expect(look(11 * SEC)).toBe('No live prices. Trying again.');
  });

  it('row 7: a lost connection is said after 10 seconds, with the time of the last price', () => {
    look();
    expect(look(5 * SEC, { ws: 'disconnected' })).toBe('Connecting…');
    expect(look(2 * SEC, { ws: 'connected' })).toBe('Live');
    look(5 * SEC, { ws: 'connecting' });
    expect(look(6 * SEC)).toBe(`No live prices since ${t(T0)}. Trying again.`);
    expect(look(3 * MIN, { ws: 'polling' })).toBe(`No live prices since ${t(T0)}. Prices on screen are checked every 30 seconds.`);
    expect(look(0, { ws: 'connected', live: quote({ connection: 2 }) })).toBe('Live');
  });

  it('row 7: without a network', () => {
    look();
    expect(look(9 * SEC, { online: false })).toBe('Live');
    expect(look(2 * SEC)).toBe(`This computer is offline. Prices are from ${t(T0)}.`);
    expect(look(MIN, { ws: 'polling' })).toBe(`This computer is offline. Prices are from ${t(T0)}.`);
    expect(look(0, { online: true, ws: 'connected', live: quote({ connection: 2 }) })).toBe('Live');
  });

  it('row 7: a browser that wrongly says "offline" while prices come in is not believed', () => {
    look(0, { online: false });
    now += 20 * SEC;
    expect(look(SEC, { live: { at: now, quoteAt: now, connection: 1 } })).toBe('Live');
  });

  it('row 26: Auto off, at once, with the time of the newest prices', () => {
    look();
    expect(look(0, { enabled: false, ws: 'disconnected' })).toBe(`Auto is off. Prices are from ${t(T0)}.`);
    now += 10 * MIN;
    expect(look(0, { listAt: now })).toBe(`Auto is off. Prices are from ${t(now)}.`);
    expect(look(0, { listAt: null, live: { at: null, quoteAt: null, connection: 0 } })).toBe('Auto is off.');
    expect(look(0, { enabled: true, ws: 'connecting' })).toBe('Connecting…');
  });

  it('row 21: after the computer slept, until the first new price', () => {
    look();
    now += 60 * MIN;
    expect(look()).toBe('Updating prices…');
    // What had arrived before the sleep is not new
    expect(look(3 * SEC, { live: { at: now + 3 * SEC, quoteAt: T0 + SEC, connection: 1 } })).toBe('Updating prices…');
    expect(look(0, { live: quote() })).toBe('Live');
  });

  it('row 21: a new connection after the sleep; one that fails is row 7', () => {
    look();
    now += 60 * MIN;
    look();
    expect(look(5 * SEC, { ws: 'disconnected' })).toBe('Updating prices…');
    expect(look(6 * SEC)).toBe(`No live prices since ${t(T0)}. Trying again.`);
    look(0, { ws: 'connected' });
    expect(look(SEC)).toBe('Updating prices…');
    expect(look(0, { live: { at: now, quoteAt: T0 - MIN, connection: 2 } })).toBe('Live'); // the clock of a quiet market's book
  });

  it('row 21: a tab that was hidden for so long that the connection was closed', () => {
    look();
    look(0, { hidden: true });
    for (let i = 0; i < 20; i++) { now += MIN; look(0, { ws: i < 5 ? 'connected' : 'disconnected' }); }
    expect(look(0, { hidden: false, ws: 'connecting' })).toBe('Updating prices…');
    expect(look(2 * SEC, { ws: 'connected' })).toBe('Updating prices…');
    expect(look(0, { live: quote({ connection: 2 }) })).toBe('Live');
    look(0, { hidden: true });
    now += MIN;
    expect(look(0, { hidden: false })).toBe('Live'); // a short while: the connection was kept
  });
});

describe('the market list', () => {
  const list = (over) => listStatusText({ listAt: T0, failures: 0, partial: false, enabled: true, nextAt: T0 + 30 * MIN, now: T0 + 5 * MIN, ...over });
  it('row 22: not refreshed for 20 minutes', () => {
    expect(list()).toBeNull();
    expect(list({ failures: 1, now: T0 + 19 * MIN })).toBeNull();
    expect(list({ failures: 2, now: T0 + 20 * MIN })).toBe(`The market list is from ${t(T0)}. The last 2 refreshes failed.`);
    expect(list({ failures: 1, now: T0 + 20 * MIN })).toBe(`The market list is from ${t(T0)}. The last refresh failed.`);
    expect(list({ now: T0 + 20 * MIN })).toBe(`The market list is from ${t(T0)}.`);
    expect(list({ now: T0 + 60 * MIN, enabled: false })).toBeNull(); // nothing was to refresh it
    expect(list({ listAt: null, failures: 3 })).toBeNull(); // the error bar says it
  });
  it('row 23: only a part of it was loaded', () => {
    expect(list({ partial: true })).toBe(`Only part of the market list could be loaded. Next try at ${t(T0 + 30 * MIN)}.`);
    expect(list({ partial: true, enabled: false })).toBe('Only part of the market list could be loaded. Click Refresh to try again.');
    expect(list({ partial: true, nextAt: null })).toBe('Only part of the market list could be loaded.');
  });
});

describe('row 25: the website asks for fewer requests', () => {
  const pause = (over) => pauseText({ booksUntil: 0, listUntil: 0, nextAt: T0 + 2 * MIN, enabled: true, now: T0, ...over });
  it('says what comes back when', () => {
    expect(pause()).toBeNull();
    expect(pause({ booksUntil: T0 + MIN })).toBe(`Polymarket asked for fewer requests. Order books load again at ${t(T0 + MIN)}.`);
    expect(pause({ listUntil: T0 + MIN })).toBe(`Polymarket asked for fewer requests. The market list refreshes again at ${t(T0 + 2 * MIN)}.`);
    expect(pause({ booksUntil: T0 + MIN, listUntil: T0 + 5 * MIN })).toBe(`Polymarket asked for fewer requests. Order books load again at ${t(T0 + MIN)}. The market list refreshes again at ${t(T0 + 5 * MIN)}.`);
  });
  it('with Auto off the list does not refresh by itself', () => {
    expect(pause({ listUntil: T0 + MIN, enabled: false })).toBe(`Polymarket asked for fewer requests. You can refresh the market list again at ${t(T0 + MIN)}.`);
  });
});

describe('row 8: old prices while the top says "Live"', () => {
  const old = (over) => oldPricesText({ live: true, loaded: 28_000, filters: { yesPriceRange: [0, 20], noPriceRange: [0, 100], sortBy: 'volume24hr' }, listAt: T0, now: T0 + 5 * MIN, ...over });
  const none = { yesPriceRange: [0, 100], noPriceRange: [0, 100], sortBy: 'volume24hr' };
  it('only while a price or the fee decides what is listed, or where', () => {
    const text = 'Prices of markets not on screen can be up to 10 minutes old, so some may be missing or in the wrong place.';
    expect(old()).toBe(text);
    expect(old({ filters: { ...none, noPriceRange: [5, 100] } })).toBe(text);
    for (const sortBy of ['yesPrice', 'noPrice', 'fee']) expect(old({ filters: { ...none, sortBy } })).toBe(text);
    for (const sortBy of ['volume', 'volume24hr', 'daysLeft']) expect(old({ filters: { ...none, sortBy } })).toBeNull();
  });
  it('not when all of them have live prices, or the top says that none has', () => {
    expect(old({ loaded: 5_000 })).toBeNull();
    expect(old({ live: false })).toBeNull();
  });
  it('gives the real age when refreshes failed', () => {
    expect(old({ now: T0 + 25 * MIN })).toMatch(/up to 25 minutes old/);
  });
});

describe('row 27: the price of a holding is old', () => {
  const now = T0 + 30 * MIN;
  const said = (pos, times = {}) => positionPriceText({ market: { id: '1' }, currentPrice: 0.4, ...pos }, { listAt: T0 + 25 * MIN, walletAt: T0 + 25 * MIN, liveAt: () => 0, now, ...times });
  it('more than 10 minutes, whatever it came from', () => {
    expect(said({ inList: true })).toBeNull();
    expect(said({ inList: true }, { listAt: T0 })).toBe(`Price from ${whenText(T0, now)}.`);
    expect(said({ inList: true }, { listAt: T0, liveAt: () => now })).toBeNull();
    expect(said({ inList: true }, { listAt: T0, liveAt: () => T0 + 5 * MIN })).toBe(`Price from ${whenText(T0 + 5 * MIN, now)}.`);
    expect(said({ inList: true }, { listAt: now - 10 * MIN })).toBeNull(); // 10 minutes is not more than 10 minutes
    expect(said({ inList: true }, { listAt: now - 10 * MIN - 1 })).toMatch(/^Price from/);
    expect(said({ source: 'wallet' })).toBeNull();
    expect(said({ source: 'wallet' }, { walletAt: T0 })).toBe(`Price from ${whenText(T0, now)}.`);
    expect(said({ source: 'manual', pricedAt: T0 })).toBe(`Price from ${whenText(T0, now)}.`);
  });
  it('not for a price that is final, or that is not there', () => {
    expect(said({ inList: true, market: { id: '1', closed: true } }, { listAt: T0 })).toBeNull();
    expect(said({ source: 'wallet', resolved: true }, { walletAt: T0 })).toBeNull();
    expect(said({ source: 'manual', priceUnavailable: true, pricedAt: T0 })).toBeNull();
    expect(said({ source: 'manual' })).toBeNull();
  });
});
