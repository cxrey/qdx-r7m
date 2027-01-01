// @vitest-environment jsdom
/**
 * Conditions that the code relies on: market processing. See INVARIANTS.md.
 */
import process from 'node:process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h } from 'react';
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { proved, tested, broken, TICKS, rng } from '../helpers/invariant';
import { processMarket, tradingAssetIds } from '../../processMarket';
import { analyzeFLB, getAdjustedProbability } from '../../FLBEngine';
import { daysLeft, daysLeftText, endDateText } from '../../utils/daysLeft';
import { isFeeKnown } from '../../feeCalculator';
import KellyCalculator from '../../components/KellyCalculator';
import { formatVolume } from '../../formatters';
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
      for (const k of ['yesPrice', 'noPrice', 'spread', 'bestBid', 'bestAsk', 'volume', 'volume24hr']) expect(m[k] === null || Number.isFinite(m[k])).toBe(true);
    }
  });

  tested('PRO-07', 'a market with unreadable volume has no volume, shown as a dash, never NaN', () => {
    const { volume } = processMarket(raw({ volume: 'n/a' }));
    expect(volume).toBeNull();
    expect(formatVolume(volume)).toBe('—');
  });

  tested('PRO-08', 'prices are probabilities between 0 and 1', () => {
    const m = processMarket(raw({ outcomePrices: '["55","45"]' })); // cents instead of dollars
    expect(m.yesPrice === null || (m.yesPrice >= 0 && m.yesPrice <= 1)).toBe(true);
  });

  tested('PRO-09', 'the price labelled YES is the price of the outcome named "Yes"', () => {
    const m = processMarket(raw({ outcomes: '["No","Yes"]', outcomePrices: '["0.90","0.10"]', bestBid: 0.89, bestAsk: 0.91 }));
    expect(m.yesPrice).toBe(0.10);
  });

  tested('PRO-10', 'outcome prices sent as an array are read, as clobTokenIds and positionIds are', () => {
    expect(tradingAssetIds({ version: 'v1', clobTokenIds: ['y', 'n'] })).toEqual(['y', 'n']);
    expect(processMarket(raw({ outcomePrices: ['0.10', '0.90'] })).yesPrice).toBe(0.10);
  });

  tested('PRO-11', 'a market with no quoted spread has none, rather than the tightest one', () => {
    expect(processMarket(raw({ bestBid: null, bestAsk: null })).spread).toBeNull();
  });

  tested('PRO-12', 'a market past its end date is told apart from one that ends today', () => {
    const ended = processMarket(raw({ endDate: new Date(NOW - 20 * DAY).toISOString() }));
    const today = processMarket(raw({ endDate: new Date(NOW).toISOString() }));
    expect(daysLeftText(ended)).toBe('passed');
    expect(daysLeftText(today, NOW - 1)).toBe('1d');
  });

  tested('PRO-13', 'days left stays correct while the market object is on screen', () => {
    const m = processMarket(raw({ endDate: new Date(NOW + 2 * DAY).toISOString() }));
    vi.setSystemTime(NOW + DAY + 1000);
    const now = Math.ceil((new Date(m.endDateIso) - Date.now()) / DAY);
    expect(daysLeft(m)).toBe(now);
  });

  tested('PRO-14', 'the displayed end date is the date in the market data, in any time zone', () => {
    // Midnight UTC on 1 Jan is still 31 Dec in New York
    const tz = process.env.TZ;
    try {
      process.env.TZ = 'America/New_York';
      expect(new Date(0).getHours()).toBe(19); // the switch took effect
      expect(endDateText(processMarket(raw({ endDate: '2027-01-01T00:00:00Z' })))).toBe('Jan 1, 2027 (UTC)');
    } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
  });

  tested('PRO-15', 'an event tag cannot crash processing, whatever its name', () => {
    expect(() => processMarket(raw({ events: [{ slug: 'x', tags: [{ slug: 'constructor' }] }], feesEnabled: true }))).not.toThrow();
  });

  tested('PRO-16', 'the fee category does not depend on the order of the event\'s tags', () => {
    const fee = (tags) => processMarket(raw({ feesEnabled: true, events: [{ slug: 'x', tags: tags.map((slug) => ({ slug })) }] })).feeParams;
    expect(fee(['crypto', 'geopolitics'])).toEqual(fee(['geopolitics', 'crypto']));
  });
});

describe('module 4: categories', () => {
  tested('PRO-18', 'a keyword accident does not change the fee used in sizing', () => {
    // No feeSchedule: the fee is unknown, whatever the question says
    for (const question of ['Will Pete Hegseth leave office?', 'Will Pete Smith leave office?']) {
      expect(isFeeKnown(processMarket(raw({ question, slug: '', events: [], feesEnabled: true })).feeParams)).toBe(false);
    }
  });

});

describe('module 4: settings', () => {
  tested('PRO-24', 'every tunable value in engineConfig.js is read by an engine', () => {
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
