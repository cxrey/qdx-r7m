/** What left a narrowed list by itself, the reasons given for it, and the events whose links begin like one that was cut off. */
import { describe, it, expect } from 'vitest';
import { ListWatch, NARROW } from '../ListWatch';
import { DEFAULT_FILTERS, withoutLimits } from '../filterDefaults';
import { detectMarketLink } from '../utils/detectMarketLink';
import { makeFilter } from '../utils/filterAndSort';
import { eventsBeginning } from '../utils/linkSuggestions';
import { closedNotice, closedReason, filterReason } from '../utils/listReasons';
import { makeProcessedMarket as market } from './helpers/marketFixtures';

const S = 1000;
const list = (...ids) => ids.map((id) => ({ id }));
const ids = (items) => items.map((i) => i.id);
/** A watch that has seen a list, at time 0. */
const watching = (markets, key = 'k') => { const w = new ListWatch(); w.see({ key, markets }, 0); return w; };

describe('ListWatch', () => {
  it('says that a market left once it was gone for 10 seconds', () => {
    const w = watching(list('a', 'b'));
    w.see({ key: 'k', markets: list('a') }, 5 * S);
    expect(w.state(14_999)).toMatchObject({ left: [], last: null, next: 15 * S });
    expect(ids(w.state(15 * S).left)).toEqual(['b']);
  });

  it('forgets one that is back in time, and takes back one that returns later', () => {
    const w = watching(list('a', 'b'));
    w.see({ key: 'k', markets: list('a') }, 0);
    w.see({ key: 'k', markets: list('a', 'b') }, 9 * S);
    expect(w.state(60 * S).left).toEqual([]);
    w.see({ key: 'k', markets: list('a') }, 60 * S);
    expect(ids(w.state(80 * S).left)).toEqual(['b']);
    w.see({ key: 'k', markets: list('a', 'b') }, 81 * S);
    expect(w.state(81 * S).left).toEqual([]);
  });

  it('follows a list of 50, and not one of 51', () => {
    const many = (n) => list(...Array.from({ length: n }, (_, i) => `m${i}`));
    const followed = watching(many(NARROW));
    followed.see({ key: 'k', markets: many(NARROW - 1) }, 0);
    expect(followed.state(10 * S).left).toHaveLength(1);
    const wide = watching(many(NARROW + 1));
    expect(wide.state(0).narrow).toBe(false);
    wide.see({ key: 'k', markets: many(NARROW) }, 0);
    expect(wide.state(10 * S)).toMatchObject({ narrow: true, left: [] });
  });

  it('starts again when the user changes the list, and follows nothing without one', () => {
    const w = watching(list('a', 'b'));
    w.see({ key: 'k', markets: list('a') }, 0);
    w.see({ key: 'other', markets: list('c') }, S);
    expect(w.state(60 * S)).toMatchObject({ left: [], last: null });
    w.see({ key: null, markets: [] }, 61 * S);
    expect(w.state(99 * S)).toMatchObject({ narrow: false, left: [], last: null });
  });

  it('× takes away what was shown, and not what left just now', () => {
    const w = watching(list('a', 'b', 'c'));
    w.see({ key: 'k', markets: list('b', 'c') }, 0);
    w.see({ key: 'k', markets: list('c') }, 9 * S);
    w.dismiss(11 * S);
    expect(ids(w.state(19 * S).left)).toEqual(['b']);
  });

  it('the open market that stopped passing is reported in its panel, and not again when the panel closes', () => {
    const w = watching(list('a', 'b'));
    w.see({ key: 'k', markets: list('b'), open: { id: 'a' } }, 0);
    expect(w.state(10 * S)).toMatchObject({ left: [], open: { id: 'a' } });
    w.see({ key: 'k', markets: list('b') }, 30 * S);
    expect(w.state(60 * S)).toMatchObject({ left: [], open: null });
  });
});

describe('why a market is not in the list', () => {
  const filters = { ...withoutLimits(DEFAULT_FILTERS), volumeRange: [15_000, 1_000_000], yesPriceRange: [5, 20], noPriceRange: [10, 90], daysLeftRange: [2, 30], categories: ['Sports'], hideHeld: true };
  const now = Date.parse('2026-12-30T00:00:00Z');
  const base = { volume: 50_000, yesPrice: 0.1, noPrice: 0.9, categories: ['Sports'], endDateIso: '2027-01-10T00:00:00.000Z' };
  const holds = { hasPortfolio: true, isMarketHeld: (id) => id === 'held' };

  it.each([
    [{ yesPrice: 0.51 }, 'yesPrice', 'Yes price is 51¢, your limit is 20¢'],
    [{ yesPrice: 0.049 }, 'yesPrice', 'Yes price is 4.9¢, your limit is 5¢'],
    [{ noPrice: 0.95 }, 'noPrice', 'No price is 95¢, your limit is 90¢'],
    [{ volume: 14_999.6 }, 'volume', 'volume is $14,999, your limit is $15,000'],
    [{ volume: 1_000_000.2 }, 'volume', 'volume is $1,000,001, your limit is $1,000,000'],
    [{ categories: ['Politics'] }, 'category', 'category is now Politics, which you did not choose'],
    [{ id: 'held' }, 'held', 'you now hold it, and you hide markets you hold'],
  ])('%j: %s, "%s"', (over, code, short) => {
    const m = market({ ...base, ...over });
    expect(makeFilter(filters, holds, now)(m)).toBe(code);
    expect(filterReason(m, code, filters).short).toBe(short);
  });

  it('a market that passes has none', () => {
    expect(makeFilter(filters, holds, now)(market(base))).toBeNull();
  });

  it.each([
    ['YES', 'resolved, Yes won', 'This market has resolved: Yes won. No bet can be placed.'],
    ['VOID', 'resolved with no winner', 'This market has resolved with no winner. No bet can be placed.'],
    [null, 'closed, no result yet', 'This market has closed. There is no result yet. No bet can be placed.'],
  ])('closed with the result %s', (result, short, full) => {
    const m = market({ closed: true, result, outcomes: ['Yes', 'No'] });
    expect(closedReason(m)).toBe(short);
    expect(closedNotice(m)).toBe(full);
    expect(closedNotice({ ...m, closed: false })).toBeNull();
  });
});

describe('a link that was cut off', () => {
  const slug = 'next-grok-model-4pt8-released-onptptpt-20261201';
  const markets = [
    { slug, eventTitle: 'Next Grok Model released on...?', question: 'By December 3?', marketSlug: 'grok-december-3' },
    { slug, eventTitle: 'Next Grok Model released on...?', question: 'By December 4?', marketSlug: 'grok-december-4' },
    { slug: 'next-grok-game', eventTitle: '', question: 'Will the game come?', marketSlug: 'next-grok-game' },
    { slug: 'next-grok-closed', closed: true, eventTitle: 'Closed', marketSlug: 'x' },
    { slug: null, eventTitle: 'No link', marketSlug: 'next-grok-none' },
  ];
  const suggested = (link) => eventsBeginning(markets, detectMarketLink(link)).map((e) => e.title);

  it.each([
    'https://polymarket.com/event/next-grok-model-4pt8-released-onp',
    'https://polymarket.com/event/next-grok-model-',
    'https://polymarket.com/event/Next-Grok-Model-4pt8...',
    'https://polymarket.com/event/next-grok-model-4pt8-rel\u2026',
  ])('%s: its event, once, however many markets that has', (link) => {
    expect(suggested(link)).toEqual(['Next Grok Model released on...?']);
  });

  it('several events come in the order of their links, one without a title under its question, and closed ones not', () => {
    expect(suggested('https://polymarket.com/event/next-grok')).toEqual(['Will the game come?', 'Next Grok Model released on...?']);
  });

  it('in a link to a market inside an event, the end of the market is what is missing', () => {
    expect(suggested(`https://polymarket.com/event/${slug}/grok-dec`)).toEqual(['Next Grok Model released on...?']);
    expect(suggested(`https://polymarket.com/event/${slug}/something-else`)).toEqual([]);
  });
});
