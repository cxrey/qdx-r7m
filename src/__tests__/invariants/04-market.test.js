// @vitest-environment jsdom
/**
 * Invariant audit, module 4: market processing and scoring. See INVARIANTS.md.
 * Uses the real engines (unlike processMarket.test.js, which mocks them).
 */
import process from 'node:process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h } from 'react';
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { proved, tested, broken, TICKS, rng } from '../helpers/invariant';
import { processMarket, calculateEdgeScore, enrichWithBaseRate, tradingAssetIds } from '../../processMarket';
import { analyzeFLB, getAdjustedProbability } from '../../FLBEngine';
import { inferCategory as inferShared } from '../../categoryPatterns';
import KellyCalculator from '../../components/KellyCalculator';
import * as engineConfig from '../../engineConfig';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 1, 12);
const raw = (over = {}) => ({
  id: 'm1', question: 'Will the bridge open?', slug: 'bridge', description: 'Resolves YES if the bridge opens.',
  outcomePrices: '["0.10","0.90"]', outcomes: '["Yes","No"]', clobTokenIds: '["y","n"]',
  bestBid: 0.095, bestAsk: 0.105, volume: '2000000', volume24hr: '1000', active: true, closed: false,
  endDate: new Date(NOW + 30 * DAY).toISOString(), createdAt: new Date(NOW - 30 * DAY).toISOString(),
  events: [{ slug: 'bridge' }], ...over,
});

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ now: NOW });
  for (const m of ['warn', 'debug', 'info']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('module 4: favourite-longshot correction', () => {
  proved('PRO-01', 'YES and NO corrections mirror each other: adj(p) + adj(1−p) = 1, at every 0.001 tick for 1 to 40 conditions', () => {
    let worst = 0;
    for (let count = 1; count <= 40; count++) for (const p of TICKS) {
      const a = 1 + (count - 1) * 0.3;
      worst = Math.max(worst, Math.abs(getAdjustedProbability(p, a) + getAdjustedProbability(1 - p, a) - 1));
    }
    expect(worst).toBeLessThan(1e-9);
  });

  proved('PRO-02', 'a higher price never gives a lower adjusted probability, at every 0.001 tick for a single-condition market', () => {
    const drops = TICKS.filter((p, i) => i > 0 && getAdjustedProbability(p) < getAdjustedProbability(TICKS[i - 1]) - 1e-12);
    expect(drops).toEqual([]);
  });

  tested('PRO-03', 'every "and" in the rules is a separate condition', () => {
    // One condition. The word "and" only joins names and places.
    const text = 'This market resolves to "Yes" if the bridge between Kent and Essex opens. '
      + 'Lanes and ramps are included, and the source is the county and state websites.';
    const { resolutionAnalysis } = processMarket(raw({ description: text }));
    expect(resolutionAnalysis.conditionCount).toBeLessThanOrEqual(1);
  });

  tested('PRO-04', 'the sizer has no default bet, and the same entered estimate gives the same bet however many times the rules say "and"', () => {
    const plain = 'Resolves YES if the bridge opens to traffic by the end date.';
    const wordy = plain + ' Cars and trucks and buses and bikes and pedestrians and trams all count.';
    /** What the sizer shows before an estimate is entered, and for each estimate entered. */
    const shown = (description) => {
      const { container, getByText, getByRole, unmount } = render(h(KellyCalculator, { market: processMarket(raw({ description })) }));
      const bets = [container.textContent];
      fireEvent.click(getByText('expand'));
      for (const pct of [1, 5, 15, 30, 60, 99]) {
        fireEvent.change(getByRole('slider'), { target: { value: String(pct) } });
        bets.push(container.querySelector('.text-2xl')?.textContent ?? 'no bet');
      }
      unmount();
      return bets;
    };
    const bets = shown(plain);
    expect(bets[0]).toContain('Enter your own estimate to get a bet size.');
    expect(bets[0]).not.toContain('suggested');
    expect(bets[1]).toBe('no bet');
    expect(new Set(bets.slice(4)).size).toBeGreaterThan(1); // real, different sizes
    expect(shown(wordy)).toEqual(bets);
  });

  broken('PRO-05', 'a single-condition market can reach the 3-point "bias opportunity" threshold', () => {
    const hit = TICKS.some((p) => analyzeFLB({ yesPrice: p, noPrice: 1 - p, spread: 0 }).isBiasOpportunity);
    expect(hit).toBe(true);
  });
});

describe('module 4: reading a market', () => {
  tested('PRO-06', 'processMarket never throws and prices stay finite-or-null, for 3,000 markets with random missing or odd fields', () => {
    const r = rng(11);
    const odd = [undefined, null, '', 'abc', 0, -1, '0', 'NaN', 'Infinity', 1e18];
    const keys = ['outcomePrices', 'clobTokenIds', 'bestBid', 'bestAsk', 'volume', 'volume24hr', 'endDate', 'createdAt',
      'question', 'description', 'feeSchedule', 'feeType', 'feesEnabled', 'events', 'lastTradePrice', 'spread', 'negRisk'];
    for (let i = 0; i < 3000; i++) {
      const over = {};
      for (const k of keys) if (r() < 0.25) over[k] = odd[Math.floor(r() * odd.length)];
      const text = (v) => (typeof v === 'number' ? String(v) : v); // JSON text fields and free text arrive as strings
      for (const k of ['outcomePrices', 'clobTokenIds', 'question', 'description', 'endDate', 'createdAt', 'feeType']) if (k in over) over[k] = text(over[k]);
      if ('events' in over) over.events = null;
      const m = processMarket(raw(over));
      for (const k of ['yesPrice', 'noPrice', 'spread', 'gammaBestBid']) expect(m[k] === null || Number.isFinite(m[k])).toBe(true);
    }
  });

  broken('PRO-07', 'a market with unreadable volume gets a number for its volume', () => {
    expect(Number.isFinite(processMarket(raw({ volume: 'n/a' })).volume)).toBe(true);
  });

  broken('PRO-08', 'prices are probabilities between 0 and 1', () => {
    const m = processMarket(raw({ outcomePrices: '["55","45"]' })); // cents instead of dollars
    expect(m.yesPrice === null || (m.yesPrice >= 0 && m.yesPrice <= 1)).toBe(true);
  });

  broken('PRO-09', 'the price labelled YES is the price of the outcome named "Yes"', () => {
    const m = processMarket(raw({ outcomes: '["No","Yes"]', outcomePrices: '["0.90","0.10"]' }));
    expect(m.yesPrice).toBe(0.10);
  });

  broken('PRO-10', 'outcome prices sent as an array are read, as clobTokenIds and positionIds are', () => {
    expect(tradingAssetIds({ version: 'v1', clobTokenIds: ['y', 'n'] }).ids).toEqual(['y', 'n']);
    expect(processMarket(raw({ outcomePrices: ['0.10', '0.90'] })).yesPrice).toBe(0.10);
  });

  broken('PRO-11', 'a market with no quoted spread is not scored as having the tightest one', () => {
    // No bid or ask, prices sum to 1: the fallback calls that a spread of 0
    const none = processMarket(raw({ bestBid: null, bestAsk: null }));
    const wide = processMarket(raw({ bestBid: 0.05, bestAsk: 0.15 }));
    expect(none.edgeScore).toBeLessThanOrEqual(wide.edgeScore);
  });

  broken('PRO-12', 'a market past its end date is told apart from one that ends today', () => {
    const ended = processMarket(raw({ endDate: new Date(NOW - 20 * DAY).toISOString() }));
    const today = processMarket(raw({ endDate: new Date(NOW).toISOString() }));
    expect(ended.daysLeft).not.toBe(today.daysLeft);
  });

  broken('PRO-13', 'days left stays correct while the market object is on screen', () => {
    const m = processMarket(raw({ endDate: new Date(NOW + 2 * DAY).toISOString() }));
    vi.setSystemTime(NOW + DAY + 1000);
    const now = Math.ceil((new Date(m.endDateIso) - Date.now()) / DAY);
    expect(m.daysLeft).toBe(now);
  });

  broken('PRO-14', 'the displayed end date is the date in the market data, in any time zone', () => {
    // Midnight UTC on 1 Jan is still 31 Dec in New York
    const tz = process.env.TZ;
    try {
      process.env.TZ = 'America/New_York';
      expect(new Date(0).getHours()).toBe(19); // the switch took effect
      expect(processMarket(raw({ endDate: '2027-01-01T00:00:00Z' })).endDate).toBe('1/1/2027');
    } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
  });

  broken('PRO-15', 'an event tag cannot crash processing, whatever its name', () => {
    expect(() => processMarket(raw({ events: [{ slug: 'x', tags: [{ slug: 'constructor' }] }], feesEnabled: true }))).not.toThrow();
  });

  broken('PRO-16', 'the fee category does not depend on the order of the event\'s tags', () => {
    const fee = (tags) => processMarket(raw({ feesEnabled: true, events: [{ slug: 'x', tags: tags.map((slug) => ({ slug })) }] })).feeParams.feeRate;
    expect(fee(['crypto', 'geopolitics'])).toBe(fee(['geopolitics', 'crypto']));
  });
});

describe('module 4: categories', () => {
  const cat = (question) => processMarket(raw({ question, slug: '', events: [], description: '' })).category;

  broken('PRO-17', 'category keywords match whole words', () => {
    expect({
      conflict: cat('Will the border conflict end this year?'),
      hegseth: cat('Will Pete Hegseth leave office?'),
      coinbase: cat('Will Coinbase list a new asset?'),
      apollo: cat('Will Apollo acquire the company?'),
    }).toEqual({ conflict: 'Geopolitics', hegseth: 'Other', coinbase: 'Other', apollo: 'Other' });
  });

  broken('PRO-18', 'a keyword accident does not change the fee used in sizing', () => {
    // No feeSchedule and no tags: the fee comes from the inferred category
    const fee = (question) => processMarket(raw({ question, slug: '', events: [], feesEnabled: true })).feeParams.feeRate;
    expect(fee('Will Pete Hegseth leave office?')).toBe(fee('Will Pete Smith leave office?'));
  });

  broken('PRO-19', 'the two category classifiers agree', () => {
    const qs = ['Will the governor win the primary?', 'Will Drake release a song?', 'Who wins the World Cup?', 'Will Tesla launch a robot?', 'Will Dogecoin hit $1?'];
    expect(qs.filter((q) => cat(q) !== inferShared(q))).toEqual([]);
  });
});

describe('module 4: scoring', () => {
  const base = { volume: 0, yesPrice: 0.5, noPrice: 0.5, daysLeft: 30, spread: 0.005, flb: null, theta: null, resolutionAnalysis: null, volumeEfficiency: null, baseRate: null, conjunction: null, takerFeePP: 0, feeFree: false };

  broken('PRO-20', 'the volume bands have no gaps', () => {
    const at = (volume) => calculateEdgeScore({ ...base, volume });
    expect(at(5_000_000.5)).toBeGreaterThanOrEqual(Math.min(at(5_000_000), at(5_000_001)));
  });

  proved('PRO-21', 'every whole number of days from 0 to 4,000 gets exactly the score its band documents', () => {
    const zero = calculateEdgeScore({ ...base, daysLeft: null });
    const want = (d) => (d <= 13 ? 15 : d <= 56 ? 25 : d <= 120 ? 15 : d <= 180 ? 10 : 5);
    for (let d = 0; d <= 4000; d++) expect(calculateEdgeScore({ ...base, daysLeft: d }) - zero).toBe(want(d));
  });

  broken('PRO-22', 'the edge score is never negative', () => {
    const m = processMarket(raw({ outcomePrices: '["0.96","0.04"]', bestBid: 0.7, bestAsk: 0.99, volume: '16000', volume24hr: '0',
      endDate: undefined, feesEnabled: true, feeSchedule: { rate: 0.07, exponent: 1, rebateRate: 0.2 } }));
    expect(m._engineFailures).toEqual([]);
    expect(m.edgeScore).toBeGreaterThanOrEqual(0);
  });

  broken('PRO-23', 'the base rate gap follows the price', () => {
    const rates = { global: { total: 500, yesResolved: 150 }, byCategory: {}, byDuration: {}, byCategoryAndDuration: {} };
    const at50 = enrichWithBaseRate(processMarket(raw({ outcomePrices: '["0.50","0.50"]' })), rates);
    expect(at50.baseRate.gapCents).toBeCloseTo(20); // 50c against a 30% base rate
    const at90 = enrichWithBaseRate({ ...at50, yesPrice: 0.9, noPrice: 0.1 }, rates);
    expect(at90.baseRate.gapCents).toBeCloseTo(60);
  });

  broken('PRO-24', 'every tunable value in engineConfig.js is read by an engine', () => {
    const files = [];
    const walk = (d) => readdirSync(d).forEach((f) => {
      const p = join(d, f);
      if (statSync(p).isDirectory()) { if (!f.startsWith('__')) walk(p); } else if (/\.jsx?$/.test(f) && f !== 'engineConfig.js') files.push(readFileSync(p, 'utf8'));
    });
    walk(join(process.cwd(), 'src'));
    const all = files.join('\n');
    expect(Object.keys(engineConfig).filter((k) => !new RegExp(`\\b${k}\\b`).test(all))).toEqual([]);
  });
});
