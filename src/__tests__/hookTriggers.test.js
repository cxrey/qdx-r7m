// @vitest-environment jsdom
/** When an effect runs again, and what it reads then: the newest values, without running for changes that do not concern it. */
import { createElement as h, useCallback, useState } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';

const { watch, about } = vi.hoisted(() => {
  const store = (state) => ({ listen: () => () => {}, getState: () => state });
  return {
    watch: { ...store({ any: true, checkedAt: null, failed: false }), check: vi.fn(async () => ({ failed: false })), note: vi.fn(), woke: vi.fn(), imported: vi.fn(), live: vi.fn(), knows: () => false },
    about: { ...store(new Map()), check: vi.fn(async () => {}), settled: vi.fn(), seen: vi.fn() },
  };
});
vi.mock('../resultWatch', async (original) => ({ ...(await original()), createResultWatch: () => watch }));
vi.mock('../marketFacts', async (original) => ({ ...(await original()), createMarketFacts: () => about }));
const { managers } = vi.hoisted(() => ({ managers: [] }));
vi.mock('../RefreshManager', () => ({
  RefreshManager: class {
    constructor(opts) { this.opts = opts; this.destroy = vi.fn(); this.start = vi.fn(); managers.push(this); }
    stop() {} rebuildAssetIndex() {} restoreLivePrices() {}
  },
}));

const { askTrades } = vi.hoisted(() => ({ askTrades: vi.fn(async () => []) }));
vi.mock('../TradeFlowEngine', async (original) => ({ ...(await original()), fetchMarketTrades: askTrades, fetchMarketHolders: async () => [] }));

import FilterPanel from '../components/FilterPanel';
import LookupMessage from '../components/LookupMessage';
import { DEFAULT_FILTERS } from '../filterDefaults';
import TradeFlowPanel from '../components/TradeFlowPanel';
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import { useOpenMarkets } from '../hooks/useOpenMarkets';
import { useResultWatch } from '../hooks/useResultWatch';

const real = (ms) => new Promise((r) => setTimeout(r, ms));
beforeEach(() => { localStorage.clear(); managers.length = 0; vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('looking for results', () => {
  const checked = () => watch.check.mock.calls.map(([{ positions }]) => positions[0]);
  function run({ downloaded = 'after sleep', ready = true } = {}) {
    return renderHook(() => {
      const [positions, setPositions] = useState(['at start']);
      const [error, setError] = useState(null);
      const refreshPositions = useCallback(async () => { await real(5); setPositions([downloaded]); }, []);
      useResultWatch({ allPositions: positions, heldMarketIds: positions, walletAddress: 'w', noBetReason: ready ? null : 'loading', error, refreshPositions }, []);
      return { setPositions, setError };
    });
  }

  it('begins once, with the positions that are there', async () => {
    run();
    await act(() => real(20));
    expect(checked()).toEqual(['at start']);
  });

  it('waits for the wallet, or for its failure', async () => {
    const { result } = run({ ready: false });
    await act(() => real(20));
    expect(checked()).toEqual([]);
    act(() => result.current.setError('no answer'));
    await act(() => real(20));
    expect(checked()).toEqual(['at start']);
  });

  it('after the computer slept, uses the positions just downloaded, however long the app takes to take them in', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    run();
    await act(() => real(20));
    watch.check.mockClear();
    vi.setSystemTime(Date.now() + 10 * 60_000);
    // Inside `act` nothing is drawn before the end, as while the computer is busy
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await real(50); });
    await act(() => real(20));
    expect(watch.woke).toHaveBeenCalledTimes(1);
    expect(checked()).toEqual(['after sleep']);
  });
});

describe('one market in place of another, with as many as before', () => {
  const m = (id) => ({ id, slug: `cup-${id}`, question: `Will ${id} win?`, closed: false });

  it('is left out of the markets that the app has not loaded', () => {
    const { result, rerender } = renderHook(({ loaded }) => useOpenMarkets({ loaded, words: '', all: false }), { initialProps: { loaded: [m('a')] } });
    const setMarkets = vi.spyOn(result.current.list, '_setMarkets');
    act(() => result.current.list._setMarkets([m('b'), m('c')]));
    setMarkets.mockClear();
    rerender({ loaded: [m('b')] });
    expect(result.current.open.markets.map((x) => x.id)).toEqual(['c']);
    // A new price makes a new list of the same markets: nothing to do
    setMarkets.mockClear();
    rerender({ loaded: [{ ...m('b'), yesPrice: 0.3 }] });
    expect(setMarkets).not.toHaveBeenCalled();
  });

  it('is among the events whose links begin like one that was cut off', () => {
    const props = { lookup: { detection: { type: 'EVENT_URL', extracted: 'cup-' }, lookupLoading: false, lookupProblem: 'nothing' }, open: { markets: [], state: 'none' }, all: false };
    const view = render(h(LookupMessage, { ...props, loaded: [m('a')] }));
    view.rerender(h(LookupMessage, { ...props, loaded: [m('b')] }));
    expect([...document.querySelectorAll('[data-suggested-event]')].map((e) => e.textContent)).toEqual(['Will b win?']);
  });
});

describe('live prices', () => {
  it('one connection for the whole time, which reports to the newest functions', () => {
    const props = (n) => ({ rawMarkets: [], setRawMarkets: vi.fn(), refresh: async () => {}, onRefreshed: vi.fn(), onRefreshFailed: vi.fn(), onResolved: vi.fn(), n });
    const [first, second] = [props(1), props(2)];
    const { rerender } = renderHook((p) => useAutoRefresh(p), { initialProps: first });
    rerender(second);
    expect(managers).toHaveLength(1);
    const { opts } = managers[0];
    act(() => { opts.onFullRefresh([], true); opts.onRefreshFailed(); opts.onResolution('m', 'YES'); });
    expect(second.onRefreshed).toHaveBeenCalledWith(true);
    expect(second.onRefreshFailed).toHaveBeenCalledTimes(1);
    expect(second.onResolved).toHaveBeenCalledWith('m', 'YES');
    expect(second.setRawMarkets).toHaveBeenCalledTimes(2);
    for (const f of [first.onRefreshed, first.onRefreshFailed, first.onResolved, first.setRawMarkets]) expect(f).not.toHaveBeenCalled();
  });
});

describe('the trades of an open market', () => {
  it('are asked for once, and again only for another market, whatever its price does', async () => {
    const market = { id: 'trades-1', conditionId: 'c1', yesPrice: 0.4 };
    const [first, second] = [vi.fn(), vi.fn()];
    const view = render(h(TradeFlowPanel, { market, onLoaded: first }));
    view.rerender(h(TradeFlowPanel, { market: { ...market, yesPrice: 0.5 }, onLoaded: second }));
    await act(() => real(20));
    view.rerender(h(TradeFlowPanel, { market: { ...market, yesPrice: 0.6 }, onLoaded: second }));
    await act(() => real(20));
    expect(askTrades.mock.calls).toEqual([['c1']]);
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1]);
    view.rerender(h(TradeFlowPanel, { market: { ...market, id: 'trades-2', conditionId: 'c2' }, onLoaded: second }));
    await act(() => real(20));
    expect(askTrades.mock.calls).toEqual([['c1'], ['c2']]);
  });
});

describe('a slider of the filters', () => {
  it('keeps showing where it is dragged to while new prices redraw the page', () => {
    const panel = () => h(FilterPanel, { filters: DEFAULT_FILTERS, setFilters: () => {}, categories: [], hasPortfolio: false });
    const view = render(panel());
    const slider = screen.getByText('Yes Price').closest('.mb-4');
    const [lowest] = slider.querySelectorAll('input[type=text]');
    const before = lowest.value;
    fireEvent.change(slider.querySelector('input[type=range]'), { target: { value: '300' } });
    const dragged = lowest.value;
    expect(dragged).toBe('30¢');
    expect(dragged).not.toBe(before);
    view.rerender(panel());
    expect(lowest.value).toBe(dragged);
  });
});
