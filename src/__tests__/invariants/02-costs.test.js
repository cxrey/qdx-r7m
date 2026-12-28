// @vitest-environment jsdom
import process from 'node:process';
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement as h } from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import {
  computeFeePerShare, computeFeePP, computeEffectiveFeeRate, normalizeFeeSchedule, getFeeParams, isFeeFree, resolveFeeParams,
} from '../../feeCalculator';
import { allInCost } from '../../executionCost';
import { simulateFill, calculateSpread, calculateDepthMetrics, calculateFrictionScore, calculateEdgeSurvival } from '../../SpreadFrictionEngine';
import { marketYield, daysToResolution } from '../../yieldUtils';
import { ExecutionProvider, useExecutionStyle } from '../../contexts/ExecutionContext';
import { broken, proved, tested, TICKS, FEE_SCHEDULES, rng } from '../helpers/invariant';

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const FINE_TICKS = Array.from({ length: 9999 }, (_, i) => (i + 1) / 10000);

/** A random valid YES book: 1-8 levels a side on the 0.01 tick, bids below asks. */
function randomBook(r) {
  const mid = 5 + Math.floor(r() * 90);
  const levels = (n, sign) => Array.from({ length: n }, (_, i) => ({ price: String((mid + sign * (i + 1)) / 100), size: String(1 + Math.floor(r() * 5000)) }))
    .filter((l) => Number(l.price) > 0 && Number(l.price) < 1);
  return { bids: levels(1 + Math.floor(r() * 8), -1), asks: levels(1 + Math.floor(r() * 8), 1) };
}
const usable = (b) => b.bids.length > 0 && b.asks.length > 0;

describe('Fees', () => {
  proved('FEE-01', 'all-in cost rises with price and stays below $1 (every 0.0001 tick x every catalog fee schedule)', () => {
    const bad = [];
    for (const fee of FEE_SCHEDULES) {
      let prev = 0;
      for (const p of FINE_TICKS) {
        const cost = p + computeFeePerShare(p, fee);
        if (!(cost > prev && cost < 1)) bad.push([p, cost, fee?.feeRate]);
        prev = cost;
      }
    }
    expect(bad).toEqual([]);
  });

  proved('FEE-02', 'the three fee units agree, and YES and NO at complementary prices pay the same fee (every 0.0001 tick x every catalog fee schedule)', () => {
    const bad = [];
    for (const fee of FEE_SCHEDULES) for (const p of FINE_TICKS) {
      const share = computeFeePerShare(p, fee);
      if (Math.abs(computeFeePP(p, fee) - share * 100) > 1e-12
        || Math.abs(computeEffectiveFeeRate(p, fee) * p - share) > 1e-12
        || Math.abs(computeFeePerShare(1 - p, fee) - share) > 1e-12) bad.push([p, fee?.feeRate]);
    }
    expect(bad).toEqual([]);
  });

  broken('FEE-03', 'a null exponent means "not given" and defaults to 1', () => {
    // Number(null) is 0, so the p(1-p) factor disappears: 7c a share instead of 1.75c
    const fee = resolveFeeParams({ feesEnabled: true, feeSchedule: { rate: 0.07, exponent: null, rebateRate: 0.2 } });
    expect(computeFeePP(0.5, fee)).toBeCloseTo(1.75, 6);
  });

  broken('FEE-04', 'a fee rate is a fraction, never basis points or percent', () => {
    const n = normalizeFeeSchedule({ rate: 700, exponent: 1 });
    expect(n === null || n.feeRate <= 1).toBe(true);
  });

  broken('FEE-05', 'a category slug never matches a built-in object property', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // An unknown slug must pay the default fee. "constructor" silently becomes fee-free.
    expect(isFeeFree({ ...getFeeParams('unheard-of'), enabled: true })).toBe(false);
    expect(isFeeFree({ ...getFeeParams('constructor'), enabled: true })).toBe(false);
  });
});

describe('Execution cost', () => {
  broken('EXE-01', 'a loaded book with nobody selling cannot fill a buy', () => {
    const q = allInCost({ side: 'YES', dollars: 100, price: 0.4, spread: 0.02, book: { bids: [{ price: 0.39, size: 500 }], asks: [] } });
    expect(q.bookExhausted).toBe(true);
  });

  broken('EXE-02', 'a buy is priced from the asks even when the bid side is empty', () => {
    const q = allInCost({ side: 'YES', dollars: 100, price: 0.02, book: { bids: [], asks: [{ price: 0.3, size: 10000 }] } });
    expect(q.cost).toBeCloseTo(0.3, 6);
  });

  broken('EXE-03', 'the book and the quoted price are from the same moment', () => {
    // The price has moved to 60c since this book was loaded
    const q = allInCost({ side: 'YES', dollars: 100, price: 0.6, spread: 0.02, book: { bids: [{ price: 0.39, size: 5000 }], asks: [{ price: 0.4, size: 5000 }] } });
    expect(q.cost).toBeGreaterThan(0.55);
  });

  broken('EXE-04', 'the price is a number', () => {
    // null + 0.01 is a 1c "fill price"
    const q = allInCost({ side: 'YES', dollars: 100, price: null, spread: 0.02 });
    expect(q.fillPrice === null || Number.isNaN(q.fillPrice)).toBe(true);
  });

  tested('EXE-05', 'cost never falls as the order grows, and never beats the best ask (3,000 random books, 6 sizes, both sides)', () => {
    const r = rng(205);
    const bad = [];
    for (let i = 0; i < 3000; i++) {
      const book = randomBook(r);
      if (!usable(book)) continue;
      const { bestAsk, bestBid } = calculateSpread(book);
      for (const side of ['YES', 'NO']) {
        let prev = side === 'YES' ? bestAsk : 1 - bestBid;
        for (const dollars of [1, 10, 100, 1000, 10000, 100000]) {
          const { cost } = allInCost({ side, dollars, price: 0.5, book });
          if (cost < prev - 1e-9) bad.push([side, dollars, prev, cost]);
          prev = cost;
        }
      }
    }
    expect(bad).toEqual([]);
  });

  tested('EXE-06', 'every dollar is either spent or reported unfilled, and an exhausted book is flagged (3,000 random books)', () => {
    const r = rng(206);
    const bad = [];
    for (let i = 0; i < 3000; i++) {
      const book = randomBook(r);
      if (!usable(book)) continue;
      const dollars = r() * 20000;
      for (const side of ['BUY_YES', 'BUY_NO']) {
        const f = simulateFill(book, side, dollars);
        if (Math.abs(f.averageFillPrice * f.totalShares + f.unfilled - dollars) > 1e-6 || f.bookExhausted !== f.unfilled > 0) bad.push([side, dollars, f]);
      }
    }
    expect(bad).toEqual([]);
  });

  tested('EXE-07', 'buying NO on the YES book costs the same as buying it on the mirrored NO book (3,000 random books)', () => {
    const r = rng(207);
    const bad = [];
    const mirror = (levels) => levels.map((l) => ({ price: 1 - Number(l.price), size: l.size }));
    for (let i = 0; i < 3000; i++) {
      const yes = randomBook(r);
      if (!usable(yes)) continue;
      const no = { bids: mirror(yes.asks), asks: mirror(yes.bids) };
      const dollars = 1 + r() * 5000;
      const a = allInCost({ side: 'NO', dollars, price: 0.5, book: yes, bookSide: 'YES' }).cost;
      const b = allInCost({ side: 'NO', dollars, price: 0.5, book: no, bookSide: 'NO' }).cost;
      if (Math.abs(a - b) > 1e-9) bad.push([a, b]);
    }
    expect(bad).toEqual([]);
  });
});

describe('Spread and friction', () => {
  broken('SPR-01', '"within 5c" treats every level exactly 5c away the same way', () => {
    const excluded = [];
    for (let c = 7; c <= 98; c++) {
      const m = calculateDepthMetrics({ bids: [{ price: c / 100, size: 100 }, { price: (c - 5) / 100, size: 100 }], asks: [{ price: (c + 1) / 100, size: 1 }] });
      if (m.bidDepthAt5c < 100 * (c / 100) + 1e-9) excluded.push(c);
    }
    expect(excluded).toEqual([]);
  });

  broken('SPR-02', 'book prices are between 0 and 1', () => {
    const f = simulateFill({ bids: [{ price: 0.3, size: 10 }], asks: [{ price: 0, size: 100 }, { price: 0.4, size: 1000 }] }, 'BUY_YES', 40);
    expect(f.averageFillPrice).toBeCloseTo(0.4, 6);
  });

  broken('SPR-03', 'the best bid is below the best ask (a crossed book is not "Clean")', () => {
    const book = { bids: [{ price: 0.6, size: 100000 }], asks: [{ price: 0.5, size: 100000 }] };
    expect(calculateFrictionScore(calculateSpread(book), calculateDepthMetrics(book), 0.55).label).not.toBe('Clean');
  });

  broken('SPR-04', 'a base rate edge is shown on the side it favours, including small "FAIR" gaps', () => {
    // Market 50c, base rate 48%: any edge is on NO
    const market = { yesPrice: 0.5, noPrice: 0.5, baseRate: { baseRate: 0.48, gapCents: 2, absGapCents: 2, gapType: 'FAIR' } };
    expect(calculateEdgeSurvival(market, { absoluteSpread: 0.01 }).edges[0].side).toBe('NO');
  });
});

describe('Yield', () => {
  proved('YLD-01', 'the yield of a favourite is finite and positive, and a dearer or later one never yields more (every 0.001 tick from 80c x every catalog fee schedule x 1 to 365 whole days)', () => {
    const bad = [];
    const now = Date.parse('2026-01-01T00:00:00Z');
    for (const feeParams of FEE_SCHEDULES) {
      const dayBefore = new Map();
      for (let days = 1; days <= 365; days++) {
        let prev = Infinity;
        for (const p of TICKS.filter((t) => t >= 0.8)) {
          const y = marketYield({ yesPrice: p, noPrice: 1 - p, daysLeft: days, feeParams }, now);
          if (!y) { bad.push(['null', p, days]); continue; }
          if (!Number.isFinite(y.annualized) || y.annualized <= 0 || y.annualized > prev
            || y.annualized > (dayBefore.get(p) ?? Infinity)) bad.push([p, days, y.annualized]);
          prev = y.annualized;
          dayBefore.set(p, y.annualized);
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  tested('YLD-02', 'days to resolution does not depend on the local time zone', () => {
    const now = Date.parse('2026-03-28T12:00:00Z');
    const saved = process.env.TZ;
    const localHours = [];
    const seen = ['UTC', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Asia/Kolkata'].map((tz) => {
      process.env.TZ = tz;
      localHours.push(new Date(now).getHours());
      return daysToResolution({ endDateIso: '2026-04-02T00:00:00.000Z' }, now);
    });
    process.env.TZ = saved ?? 'UTC';
    expect(new Set(localHours).size).toBe(4); // the zone switch really took effect
    expect(new Set(seen)).toEqual(new Set([4.5]));
  });
});

describe('Execution style', () => {
  tested('EXC-01', 'an unknown stored execution style falls back to taker', () => {
    localStorage.setItem('pm_execution_style', 'free-money');
    const Probe = () => h('span', null, useExecutionStyle().executionStyle);
    render(h(ExecutionProvider, null, h(Probe)));
    expect(screen.getByText('taker')).toBeTruthy();
  });
});
