/**
 * The list of open markets that the app had not loaded: when it is downloaded,
 * continued, renewed or left alone, and what is in it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { OpenMarketList } from '../OpenMarketList';
import { pauseGamma, gammaPauseEnds, resetGammaPause } from '../gammaPause';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const MINUTE = 60_000;
const m = (id, over = {}) => ({ id, question: `Will ${id} win?`, eventTitle: 'Cup', yesPrice: 0.4, noPrice: 0.6, clobTokenIds: [`${id}y`, `${id}n`], description: null, ...over });

/** A list whose downloads are run by the test. */
function setup() {
  const downloads = [];
  const list = new OpenMarketList({
    start: (parts, onPage, onEnd) => {
      const d = {
        parts: structuredClone(parts), stopped: false,
        page: (markets, part = 0, done = true) => onPage({ part, cursor: done ? null : 'next', done, markets, texts: markets.map((x) => x.question.toLowerCase()) }),
        end: (end) => onEnd(end),
        /** The whole rest of the download: these markets, then the end. */
        finish: (...markets) => { d.page(markets); for (let i = 1; i < parts.length; i++) d.page([], i); onEnd({ outcome: 'complete' }); },
      };
      downloads.push(d);
      return () => { d.stopped = true; };
    },
  });
  const later = (minutes) => vi.setSystemTime(Date.now() + minutes * MINUTE);
  return { list, downloads, later, ids: () => list.current.markets.map((x) => x.id) };
}

beforeEach(() => { vi.useFakeTimers({ now: NOW }); resetGammaPause(); });
afterEach(() => { vi.useRealTimers(); resetGammaPause(); });

describe('when it is downloaded', () => {
  it('not before the first search, then once: more searches send nothing', () => {
    const { list, downloads } = setup();
    expect(downloads).toHaveLength(0);
    list.search();
    list.search();
    expect(downloads).toHaveLength(1);
    expect(list.current.state).toBe('downloading');
    downloads[0].finish(m('a'));
    expect(list.current.state).toBe('complete');
    list.search();
    expect(downloads).toHaveLength(1);
  });

  it('what has arrived can be searched before the rest has', () => {
    const { list, downloads, ids } = setup();
    list.search();
    downloads[0].page([m('a')]);
    vi.advanceTimersByTime(500);
    expect(ids()).toEqual(['a']);
    expect(list.current.state).toBe('downloading');
  });

  it('stops when the search is cleared, and goes on where it was with the next one', () => {
    const { list, downloads, ids } = setup();
    list.search();
    downloads[0].page([m('a')], 0, true);
    downloads[0].page([m('b')], 1, false);
    list.pause();
    expect(downloads[0].stopped).toBe(true);
    list.search();
    expect(downloads[1].parts[0].done).toBe(true);
    expect(downloads[1].parts[1]).toMatchObject({ cursor: 'next', done: false });
    downloads[1].finish(m('c'));
    expect(ids().sort()).toEqual(['a', 'b', 'c']);
  });

  it('after 2 minutes a search asks only for what opened since', () => {
    const { list, downloads, later, ids } = setup();
    list.search(); downloads[0].finish(m('a'));
    later(3); list.search();
    expect(downloads).toHaveLength(2);
    expect(downloads[1].parts).toHaveLength(1);
    expect(Date.parse(downloads[1].parts[0].from)).toBeLessThanOrEqual(NOW);
    downloads[1].finish(m('b'));
    expect(ids()).toEqual(['a', 'b']);
    list.search();
    expect(downloads).toHaveLength(2);
  });

  it('after 30 minutes it is downloaded again: markets that have closed since are gone, and the others stay in sight meanwhile', () => {
    const { list, downloads, later, ids } = setup();
    list.search(); downloads[0].finish(m('a'), m('b'));
    later(31); list.search();
    expect(downloads[1].parts.length).toBeGreaterThan(1);
    expect(ids()).toEqual(['a', 'b']);
    downloads[1].finish(m('b', { volume: 7 }), m('c'));
    expect(ids().sort()).toEqual(['b', 'c']);
    expect(list.current.markets.find((x) => x.id === 'b').volume).toBe(7);
  });

  it('Refresh makes the next search download it again', () => {
    const { list, downloads } = setup();
    list.search(); downloads[0].finish(m('a'));
    list.expire(); list.search();
    expect(downloads[1].parts.length).toBeGreaterThan(1);
  });
});

describe('when the website refuses or fails', () => {
  it('told to slow down: stops, asks nothing until the time is over, then continues where it was', () => {
    const { list, downloads, later, ids } = setup();
    list.search();
    downloads[0].page([m('a')]);
    downloads[0].end({ outcome: 'limited', status: 429, seconds: 90 });
    expect(list.current).toMatchObject({ state: 'limited', until: NOW + 90_000 });
    expect(ids()).toEqual(['a']);
    list.search(); list.retry();
    expect(downloads).toHaveLength(1);
    expect(gammaPauseEnds()).toBe(NOW + 90_000); // the rest of the app waits too
    later(2); list.search();
    expect(downloads[1].parts[0].done).toBe(true);
    downloads[1].finish(m('b'));
    expect(list.current.state).toBe('complete');
  });

  it('does not start while the website has told another part of the app to slow down', () => {
    const { list, downloads, later } = setup();
    pauseGamma(429, null);
    list.search();
    expect(downloads).toHaveLength(0);
    expect(list.current).toMatchObject({ state: 'limited', until: NOW + 60_000 });
    later(1.1); list.search();
    expect(downloads).toHaveLength(1);
  });

  it('after a failure: again at once on request, by itself only with a search half a minute later', () => {
    const { list, downloads, later } = setup();
    list.search();
    downloads[0].end({ outcome: 'failed' });
    expect(list.current.state).toBe('failed');
    list.search();
    expect(downloads).toHaveLength(1);
    list.retry();
    expect(downloads).toHaveLength(2);
    downloads[1].end({ outcome: 'failed' });
    later(0.6); list.search();
    expect(downloads).toHaveLength(3);
  });

  it('a renewal that fails removes nothing', () => {
    const { list, downloads, later, ids } = setup();
    list.search(); downloads[0].finish(m('a'), m('b'));
    later(31); list.search();
    downloads[1].page([m('b')]);
    downloads[1].end({ outcome: 'failed' });
    expect(ids().sort()).toEqual(['a', 'b']);
    expect(list.current).toMatchObject({ state: 'failed', listedAt: NOW });
  });
});

describe('what is in it', () => {
  it('no market twice, and none that the app has loaded already', () => {
    const { list, downloads, ids } = setup();
    list.setLoaded([m('x')]);
    list.search();
    downloads[0].page([m('a'), m('x')], 0);
    downloads[0].finish(m('a'), m('b'));
    expect(ids()).toEqual(['a', 'b']);
    list.setLoaded([m('x'), m('b')]); // its event has reached the volume that the app loads
    expect(ids()).toEqual(['a']);
  });

  it('a market that the app has removed because it closed does not come back from this list', () => {
    const { list, downloads, ids } = setup();
    list.search(); downloads[0].finish(m('a'), m('b'));
    list.setLoaded([m('b')]);
    list.setLoaded([]);
    expect(ids()).toEqual(['a']);
  });

  it('live prices and a resolution reach its markets', () => {
    const { list, downloads } = setup();
    list.search(); downloads[0].finish(m('a'), m('b'));
    const before = list.current.markets;
    list.applyPrices(new Map([['a', { yesPrice: 0.7, noPrice: 0.3 }], ['zz', { yesPrice: 0.1 }]]));
    expect(list.current.markets.map((x) => x.yesPrice)).toEqual([0.7, 0.4]);
    expect(before[0].yesPrice).toBe(0.4); // a new object, so that what shows it is redrawn
    list.close('a');
    expect(list.current.markets[0]).toMatchObject({ closed: true, active: false });
  });

  it('says when newer copies came in, so that live prices can be put back', () => {
    const { list, downloads, later } = setup();
    const replaced = vi.fn(); list.whenReplaced(replaced);
    list.search(); downloads[0].finish(m('a'));
    expect(replaced).not.toHaveBeenCalled();
    later(31); list.search(); downloads[1].finish(m('a'));
    expect(replaced).toHaveBeenCalled();
  });

  it('tells its listener after each change, but not for every page', () => {
    const { list, downloads } = setup();
    const heard = vi.fn(); list.listen(heard);
    list.search();
    heard.mockClear();
    for (let i = 0; i < 40; i++) downloads[0].page([m(`a${i}`)], 0, false);
    vi.advanceTimersByTime(300);
    expect(heard.mock.calls.length).toBeLessThanOrEqual(2);
    expect(heard).toHaveBeenLastCalledWith(list.current);
    expect(list.current.markets).toHaveLength(40);
  });
});
