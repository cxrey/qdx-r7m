import { describe, it, expect } from 'vitest';
import { processMarket } from '../processMarket';
import { filterAndSort } from '../utils/filterAndSort';
import { DEFAULT_FILTERS as APP_DEFAULTS } from '../filterDefaults';
import { computeEffectiveFeeRate, feeCents, isFeeFree } from '../feeCalculator';

// Integration test: the fee Polymarket states for a market flows from
// processMarket through filterAndSort, with nothing mocked.

const CRYPTO = { rate: 0.07, exponent: 1, rebateRate: 0.2, takerOnly: true };
const SPORTS = { rate: 0.05, exponent: 1, rebateRate: 0.15, takerOnly: true };

function makeRawMarket(overrides = {}) {
  return {
    id: 'fee-test-1',
    question: 'Will Bitcoin hit $200K?',
    description: 'Resolves yes if BTC >= $200K.',
    outcomePrices: JSON.stringify([0.50, 0.50]),
    bestBid: 0.49, bestAsk: 0.51,
    clobTokenIds: JSON.stringify(['tok-a', 'tok-b']),
    volume: '2000000',
    volume24hr: '50000',
    endDate: new Date(Date.now() + 30 * 86400000).toISOString(),
    active: true,
    closed: false,
    feesEnabled: true,
    feeSchedule: CRYPTO,
    events: [{ slug: 'btc-200k' }],
    ...overrides,
  };
}

const NO_LOOKUP = { isLookupActive: false, fetchedMarkets: [], foundInLoadedId: null };
const NO_PORTFOLIO = { hasPortfolio: false, isMarketHeld: () => false };
const fee = (m) => feeCents(m.yesPrice, m.feeParams);

describe('Fee pipeline integration', () => {
  it('crypto at p=0.50 produces correct fee fields through processMarket', () => {
    const m = processMarket(makeRawMarket());
    // Docs worked example: fee = shares × 0.07 × p(1−p) → 1.75¢/share at 50¢
    expect(fee(m)).toBeCloseTo(1.75, 4);
    // feePerShare / price = 0.0175 / 0.50 = 0.035 of the money spent
    expect(computeEffectiveFeeRate(m.yesPrice, m.feeParams)).toBeCloseTo(0.035, 6);
    expect(isFeeFree(m.feeParams)).toBe(false);
  });

  it('the fee comes from the schedule of the market, whatever its category', () => {
    const m = processMarket(makeRawMarket({ id: 'sched-1', feeType: 'sports_fees_v2', feeSchedule: SPORTS, category: 'crypto' }));
    expect(fee(m)).toBeCloseTo(1.25, 4); // 0.05 × 0.25 × 100, not crypto's 1.75
    expect(m.feeParams).toEqual({ feeRate: 0.05, exponent: 1, makerRebatePct: 0.15, enabled: true });
  });

  it('zero-rate live schedule marks the market fee-free', () => {
    const m = processMarket(makeRawMarket({ id: 'sched-3', feeSchedule: { rate: 0, exponent: 1, rebateRate: 0 } }));
    expect(isFeeFree(m.feeParams)).toBe(true);
    expect(fee(m)).toBe(0);
  });

  it('feesEnabled=false produces no fee and a consistent fee-free flag', () => {
    const m = processMarket(makeRawMarket({ feesEnabled: false }));
    expect(fee(m)).toBe(0);
    expect(isFeeFree(m.feeParams)).toBe(true);
  });

  it('a fee Polymarket does not state is unknown, not the one of its category', () => {
    const m = processMarket(makeRawMarket({ feeSchedule: undefined, category: 'crypto' }));
    expect(fee(m)).toBeNull();
    expect(isFeeFree(m.feeParams)).toBe(false);
  });

  it('filterAndSort fee sort orders by the fee per share', () => {
    const sorted = filterAndSort({
      markets: [
        processMarket(makeRawMarket({ id: 'c1' })),
        processMarket(makeRawMarket({ id: 's1', feeSchedule: SPORTS })),
        processMarket(makeRawMarket({ id: 'f1', feesEnabled: false })),
      ],
      filters: { ...APP_DEFAULTS, sortBy: 'fee', sortAsc: true },
      lookupState: NO_LOOKUP, portfolio: NO_PORTFOLIO,
    });
    expect(sorted.map((m) => m.id)).toEqual(['f1', 's1', 'c1']);
  });
});
