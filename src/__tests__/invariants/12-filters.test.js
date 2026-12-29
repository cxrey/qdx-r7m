// @vitest-environment jsdom
/**
 * Invariant audit, module 12: filtering, sorting and formatting. See INVARIANTS.md.
 */
import { createElement as h, useState } from 'react';
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, renderHook, act, fireEvent, cleanup, screen } from '@testing-library/react';
import { broken, tested, given, rng } from '../helpers/invariant';
import { filterAndSort } from '../../utils/filterAndSort';
import { DEFAULT_FILTERS, VOLUME_FILTER_MAX } from '../../filterDefaults';
import { formatVolume, formatVolumeShort } from '../../formatters';
import { useDebounce } from '../../hooks/useDebounce';
import DualRangeSlider, { createScaleMapper, parseSliderValue, smartRound } from '../../components/DualRangeSlider';
import FilterPanel from '../../components/FilterPanel';
import { ExecutionProvider } from '../../contexts/ExecutionContext';
import { setCachedTradeFlow } from '../../TradeFlowEngine';
import { getVolEffSortValue } from '../../VolumeEfficiencyEngine';

const noLookup = { isLookupActive: false, fetchedMarkets: [], foundInLoadedId: null };
const m = (id, over = {}) => ({ id, question: `Q ${id}`, description: '', volume: 100_000, yesPrice: 0.5, noPrice: 0.5, daysLeft: 10, category: 'Politics', ...over });
const run = (markets, filters = {}, search = '') => filterAndSort({
  markets, filters: { ...DEFAULT_FILTERS, ...filters }, searchLower: search.toLowerCase(), lookupState: noLookup, portfolio: { hasPortfolio: false, isMarketHeld: () => false },
}).map((x) => x.id);

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('module 12: which markets are shown', () => {
  broken('FIL-01', 'a market priced exactly at the edge of the range is inside it, for every whole cent', () => {
    const missing = [];
    for (let c = 1; c < 100; c++) if (!run([m('x', { yesPrice: c / 100, noPrice: 1 - c / 100 })], { yesPriceRange: [c, c] }).length) missing.push(c);
    expect(missing).toEqual([]);
  });

  broken('FIL-02', 'a price range shows only markets with a price in that range', () => {
    expect(run([m('none', { yesPrice: null, noPrice: null })], { yesPriceRange: [90, 100] })).toEqual([]);
  });

  broken('FIL-03', 'with the default filters, no market is hidden for being too big or too far away', () => {
    expect(run([m('big', { volume: VOLUME_FILTER_MAX + 1 }), m('far', { daysLeft: 400 })])).toHaveLength(2);
  });

  broken('FIL-04', 'the three trade flow filters change the list', () => {
    const flow = (walletImbalance) => ({ walletImbalance, leaderboardWallets: [], experts: [], holders: null, tradeCount: 50 });
    setCachedTradeFlow('yes', flow(0.9)); setCachedTradeFlow('no', flow(-0.9));
    const list = [m('yes'), m('no')];
    const all = run(list);
    given(all.length === 2, 'both markets are shown without a filter');
    const changed = [{ flowDirection: 'yes' }, { flowDirection: 'no' }, { leaderboardActive: true }, { relevantExpertActive: true }]
      .filter((f) => run(list, f).length !== all.length);
    expect(changed).toHaveLength(4);
  });

  broken('FIL-05', 'sorting by wallet flow imbalance puts the strongest first', () => {
    setCachedTradeFlow('weak', { walletImbalance: 0.1 }); setCachedTradeFlow('strong', { walletImbalance: 0.9 });
    expect(run([m('weak'), m('strong')], { sortBy: 'walletImbalance' })).toEqual(['strong', 'weak']);
  });

  broken('FIL-06', 'ticking "None" and "All-Of" shows markets of both kinds', () => {
    const list = [m('simple', { conjunction: { isConjunction: false } }), m('all', { conjunction: { isConjunction: true, type: 'ALL_OF' } })];
    expect(run(list, { conjunctionTypes: ['NONE', 'ALL_OF'] })).toHaveLength(2);
  });

  tested('FIL-07', 'every sort option orders any mix of present and missing values (15 of 17 options, 300 random lists each)', () => {
    const r = rng(7); const opt = (v) => (r() < 0.3 ? null : v);
    const value = {
      edgeScore: (x) => x.edgeScore ?? 0, volume: (x) => x.volume ?? 0, volume24hr: (x) => x.volume24hr ?? 0, daysLeft: (x) => x.daysLeft ?? 0,
      yesPrice: (x) => x.yesPrice ?? 0, noPrice: (x) => x.noPrice ?? 0, theta: (x) => Math.abs(x.theta?.bestTheta ?? 0),
      strictness: (x) => x.resolutionAnalysis?.strictness?.score ?? 0, baseRateGap: (x) => x.baseRate?.absGapCents ?? 0,
      conjunctionGap: (x) => Math.abs(x.conjunction?.gapPp ?? 0), fee: (x) => x.effectiveTakerFee ?? 0,
      impliedDailyRate: (x) => x.resolutionAnalysis?.temporal?.metrics?.impliedDailyRate ?? 0, effectiveVolume: (x) => x.volumeEfficiency?.effectiveVolume ?? 0,
      volVelocity: (x) => x.volumeEfficiency?.recencyMultiplier ?? 0, volEfficiency: (x) => getVolEffSortValue(x.volumeEfficiency),
    };
    for (let t = 0; t < 300; t++) {
      const list = Array.from({ length: 30 }, (_, i) => m(String(i), {
        edgeScore: opt(Math.floor(r() * 100)), volume: 10_000 + r() * 1e6, volume24hr: opt(r() * 1e5), yesPrice: opt(r()), noPrice: opt(r()), daysLeft: opt(r() * 300),
        theta: opt({ bestTheta: r() - 0.5 }), resolutionAnalysis: opt({ strictness: { score: r() * 100 }, temporal: opt({ metrics: { impliedDailyRate: opt(r()) } }) }),
        volumeEfficiency: opt({ effectiveVolume: opt(r() * 1e6), recencyMultiplier: opt(r() * 2), estimatedEdge: r() * 0.1, priority: ['SWEET_SPOT', 'OPPORTUNITY', 'MARGINAL', 'EFFICIENT', 'LOW_LIQUIDITY'][Math.floor(r() * 5)] }),
        baseRate: opt({ absGapCents: r() * 50 }), conjunction: opt({ gapPp: r() * 50 - 25 }), effectiveTakerFee: opt(r()),
      }));
      const byId = new Map(list.map((x) => [x.id, x]));
      for (const [sortBy, get] of Object.entries(value)) for (const sortAsc of [true, false]) {
        const got = run(list, { sortBy, sortAsc }).map((id) => get(byId.get(id)));
        for (let i = 1; i < got.length; i++) expect(sortAsc ? got[i] >= got[i - 1] : got[i] <= got[i - 1]).toBe(true);
      }
    }
  });

  broken('FIL-08', 'searching for the start of a title finds it, in any script', () => {
    expect(run([m('ist', { question: 'İstanbul mayor election' })], {}, 'İstanbul')).toEqual(['ist']);
  });

  tested('FIL-09', 'no search text can crash the filter (50,000 random strings)', () => {
    const r = rng(9); const list = [m('a')];
    for (let i = 0; i < 50_000; i++) {
      const s = Array.from({ length: 1 + Math.floor(r() * 6) }, () => String.fromCharCode(r() < 0.7 ? 32 + r() * 95 : r() * 65536)).join('');
      run(list, {}, s);
    }
  });
});

describe('module 12: controls', () => {
  function Slider({ start, log = [], ...rest }) {
    const [v, set] = useState(start);
    return h(DualRangeSlider, { label: 'L', min: 0, max: 100, value: v, onChange: (x) => { log.push(x); set(x); }, ...rest });
  }
  const thumbs = (c) => [...c.querySelectorAll('input[type="range"]')];

  broken('FIL-10', 'moving a slider with the keyboard applies the filter', () => {
    const log = [];
    const { container } = render(h(Slider, { start: [0, 100], log }));
    const [lo] = thumbs(container);
    fireEvent.keyDown(lo, { key: 'ArrowRight' });
    fireEvent.change(lo, { target: { value: '500' } });
    fireEvent.keyUp(lo, { key: 'ArrowRight' });
    fireEvent.blur(lo);
    given(container.querySelector('input[type="text"]').value === '50', 'the box shows the new value');
    expect(log).toEqual([[50, 100]]);
  });

  broken('FIL-11', 'the lower thumb never ends up above the upper one', () => {
    const { container } = render(h(Slider, { start: [50, 50] }));
    const [lo, hi] = thumbs(container);
    fireEvent.change(lo, { target: { value: '900' } });
    fireEvent.mouseUp(lo);
    expect(Number(lo.value)).toBeLessThanOrEqual(Number(hi.value));
  });

  broken('FIL-12', 'clicking into a box and out again changes nothing', () => {
    const log = [];
    const { container } = render(h(Slider, { start: [10, 90], log }));
    const [box] = container.querySelectorAll('input[type="text"]');
    fireEvent.focus(box); fireEvent.blur(box);
    expect(log).toEqual([]);
  });

  broken('FIL-13', 'the volume box shows the volume in use, at every slider position', () => {
    const scale = createScaleMapper(0, VOLUME_FILTER_MAX, true); const wrong = [];
    for (let pos = 0; pos <= 1000; pos++) {
      const v = smartRound(scale.fromSlider(pos), 0, VOLUME_FILTER_MAX);
      if (parseSliderValue(formatVolumeShort(v)) !== v) wrong.push(v);
    }
    expect(wrong).toEqual([]);
  });

  tested('FIL-14', 'the Reset button appears whenever a filter is on (every tick box and button of the panel)', () => {
    const panel = (filters, setFilters = () => {}) => render(h(ExecutionProvider, null, h(FilterPanel, { filters, setFilters, categories: ['Politics'], hasPortfolio: true })));
    const controls = (c) => [...c.querySelectorAll('input[type="checkbox"], button')];
    const count = controls(panel(DEFAULT_FILTERS).container).length; cleanup();
    let changed = 0;
    for (let i = 0; i < count; i++) {
      let next = DEFAULT_FILTERS;
      const { container } = panel(DEFAULT_FILTERS, (f) => { next = typeof f === 'function' ? f(next) : f; });
      fireEvent.click(controls(container)[i]); cleanup();
      if (JSON.stringify(next) === JSON.stringify(DEFAULT_FILTERS)) continue; // execution style, or already selected
      changed++;
      panel(next);
      expect(screen.queryByText('Reset filters')).not.toBeNull();
      cleanup();
    }
    given(changed > 15, 'the controls change the filters');
  });

  tested('FIL-15', 'the debounced value is always the last one typed, 300 ms after typing stops (2,000 random runs)', () => {
    vi.useFakeTimers(); const r = rng(15);
    for (let t = 0; t < 2000; t++) {
      const { result, rerender, unmount } = renderHook(({ v }) => useDebounce(v, 300), { initialProps: { v: 0 } });
      let last = 0;
      for (let i = 1; i <= 5; i++) { last = i; rerender({ v: i }); const before = result.current; act(() => vi.advanceTimersByTime(Math.floor(r() * 299))); expect(result.current).toBe(before); }
      act(() => vi.advanceTimersByTime(300));
      expect(result.current).toBe(last);
      unmount();
    }
  });
});

describe('module 12: formatting', () => {
  broken('FIL-16', 'an amount just under a million is not written "$1000.0K"', () => {
    expect(formatVolume(999_990)).toBe('$1.0M');
  });

  tested('FIL-17', 'a formatted volume is within 5% of the real one, or $0.50 (200,000 random amounts)', () => {
    const r = rng(17); const mult = { K: 1e3, M: 1e6 };
    for (let i = 0; i < 200_000; i++) {
      const v = 10 ** (r() * 10);
      const [, n, s] = formatVolume(v).match(/^\$([\d.]+)([KM])?$/);
      expect(Math.abs(Number(n) * (mult[s] ?? 1) - v)).toBeLessThanOrEqual(Math.max(0.5, v * 0.05) + 1e-6);
    }
  });
});
