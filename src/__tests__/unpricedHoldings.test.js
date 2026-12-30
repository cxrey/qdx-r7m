// @vitest-environment jsdom
/**
 * Holdings the app has no price for, and a portfolio that isn't loaded:
 * neither may read as $0. A share without a price counts as $1 toward the
 * exposure limit only; a settled one is worth its settlement value.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement as h } from 'react';
import { render, renderHook, waitFor, act, cleanup, fireEvent } from '@testing-library/react';

vi.mock('../api', () => ({ fetchMarketById: vi.fn(), fetchMarketsNow: vi.fn() }));
vi.mock('../dataApi', async (importOriginal) => ({ ...(await importOriginal()), dataApiGet: vi.fn() }));
vi.mock('../components/CalibrationTracker', () => ({ default: () => null }));

import { fetchMarketById, fetchMarketsNow } from '../api';
import { dataApiGet } from '../dataApi';
import { usePortfolio } from '../hooks/usePortfolio';
import { applyPortfolioConstraints } from '../KellyEngine';
import KellyCalculator from '../components/KellyCalculator';
import PortfolioDashboard from '../components/PortfolioDashboard';
import { v2Position } from './helpers/dataApiV2Fixtures';

const WALLET = '0x' + '1'.repeat(40);
const settings = { bankroll: 1000, maxPositionPct: 25, maxTotalExposure: 60, minPracticalBet: 1, defaultFraction: 0.5, correlationPenalty: false };
const market = (id, yesPrice, extra = {}) => ({
  id, question: `Market ${id}?`, yesPrice, noPrice: yesPrice == null ? null : 1 - yesPrice,
  conditionId: `c-${id}`, clobTokenIds: [`${id}-yes`, `${id}-no`], daysLeft: 30, ...extra,
});
const row = (id, overrides = {}) => v2Position({
  token_id: `${id}-yes`, condition_id: `c-${id}`, title: `Market ${id}?`, current_size: 100, avg_price: 0.4, current_price: null, ...overrides,
});
const reply = (...rows) => ({ ok: true, hasMore: false, rows });

const load = async (rows, markets = [market('a', 0.5)]) => {
  localStorage.setItem('polymarket-portfolio-wallet', WALLET);
  dataApiGet.mockResolvedValue(reply(...rows));
  const { result } = renderHook(() => usePortfolio(markets));
  await waitFor(() => expect(result.current.lastRefresh).not.toBeNull());
  return result;
};
const bet = (portfolio) => applyPortfolioConstraints(150, market('new', 0.5), portfolio, settings, 'YES');

/** The sizer with an edge (price 40c, estimate 60%), collapsed. */
const sizer = (portfolio) => {
  const m = market('new', 0.4, { flb: { bestSide: 'YES', adjustedYesProb: 0.6, adjustedNoProb: 0.4 } });
  const view = render(h(KellyCalculator, { market: m, portfolio }));
  fireEvent.click(view.getByText('expand'));
  fireEvent.change(view.getByRole('slider'), { target: { value: '60' } });
  fireEvent.click(view.getByText('collapse'));
  const text = view.container.textContent;
  view.unmount();
  return text;
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('pm_kelly_settings', JSON.stringify(settings));
  fetchMarketById.mockReset().mockResolvedValue(null);
  fetchMarketsNow.mockReset().mockResolvedValue([]);
  dataApiGet.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('a holding without a price', () => {
  it('counts $1 a share toward the limit, and nothing toward value or P&L', async () => {
    const result = await load([row('a'), row('thin', { current_size: 500 })]);
    expect(result.current.summary).toMatchObject({ totalPositions: 2, totalValue: 50, inProfit: 1, withPnl: 1 });
    expect(result.current.summary.totalPnl).toBeCloseTo(10);
    expect(result.current.allPositions[1]).toMatchObject({ priceUnavailable: true, currentPrice: null, currentValue: null, unrealizedPnl: null });
    const sized = bet(result.current); // $600 limit − $50 − 500 × $1
    expect(sized.adjustedDollars).toBeCloseTo(50);
    expect(sized.noBetReason).toBeNull();
    expect(sized.constraints.find((c) => c.type === 'MAX_EXPOSURE').label).toContain('500 shares of "Market thin?"');
  });

  it('rules out a bet, by name, when it uses up the limit', async () => {
    const result = await load([row('a'), row('thin', { current_size: 600 })]);
    expect(bet(result.current)).toMatchObject({ adjustedDollars: 0, noBetReason: expect.stringContaining('600 shares of "Market thin?"') });
    const text = sizer(result.current);
    expect(text).toContain('Market thin?');
    expect(text).not.toContain('suggested');
  });

  it('is not blamed when priced holdings alone reach the limit', async () => {
    const result = await load([row('a', { current_size: 1200 }), row('thin', { current_size: 5 })]);
    expect(bet(result.current)).toMatchObject({ adjustedDollars: 0, noBetReason: null });
  });

  it('is shown as "price unavailable", and the totals say it is left out', async () => {
    const result = await load([row('a'), row('thin', { current_size: 500 })]);
    const text = render(h(PortfolioDashboard, { portfolio: result.current })).container.textContent;
    expect(text).toContain('Market thin?');
    expect(text).toContain('price unavailable');
    expect(text).toContain('excludes 1 without a reliable price');
    expect(text).not.toContain('$500');
  });

  it('no total is shown when nothing held has a price', async () => {
    const result = await load([row('thin')]);
    const text = render(h(PortfolioDashboard, { portfolio: result.current })).container.textContent;
    expect(text).toContain('Total Value—');
    expect(text).toContain('Total P&L—');
  });

  it('a listed market without a price is treated the same way', async () => {
    const result = await load([row('a')], [market('a', null)]);
    expect(result.current.summary.unpriced).toEqual([{ question: 'Market a?', shares: 100, at: 1 }]);
  });

  it('a manual position with only its day-one price is one too, until a lookup succeeds', async () => {
    localStorage.setItem('polymarket-portfolio-manual', JSON.stringify([
      { marketId: 'gone', side: 'YES', size: 300, entryPrice: 0.4, currentPrice: 0.4, market: market('gone', 0.4) },
    ]));
    const { result, rerender } = renderHook(({ m }) => usePortfolio(m), { initialProps: { m: [market('a', 0.5)] } });
    await waitFor(() => expect(fetchMarketById).toHaveBeenCalled());
    expect(result.current.summary).toMatchObject({ totalValue: 0, unpriced: [{ question: 'Market gone?', shares: 300 }] });

    fetchMarketById.mockResolvedValue({ markets: [{ outcomePrices: '["1", "0"]', closed: true }] });
    rerender({ m: [market('a', 0.5), market('b', 0.5)] });
    await waitFor(() => expect(result.current.summary.totalValue).toBe(300)); // settled at $1
    expect(result.current.summary.unpriced).toEqual([]);
  });
});

describe('a holding in a market the catalog does not hold', () => {
  it('is worth its settlement value once the market has resolved', async () => {
    const result = await load([
      row('won', { current_price: 1, redeemable: true, status: 'REDEEMABLE' }),
      row('lost', { current_price: 0, redeemable: true, status: 'REDEEMABLE' }),
    ]);
    expect(result.current.allPositions.map((p) => p.currentValue)).toEqual([100, 0]);
    expect(result.current.summary).toMatchObject({ totalValue: 100, unpriced: [] });
  });

  it('does not use the price in the wallet reply while it is open: it can be the middle of two offers far apart', async () => {
    const result = await load([row('thin', { token_id: 'thin-no', outcome: 'No', outcome_index: 1, current_price: 0.05 })]);
    expect(result.current.allPositions[0]).toMatchObject({ side: 'NO', currentPrice: null, currentValue: null, priceUnavailable: true });
  });

  it('is priced from its own offers once they are looked up, on the side it is held', async () => {
    fetchMarketsNow.mockImplementation(async ({ closed }) => (closed ? [] : [
      { id: '7', conditionId: 'c-thin', question: 'Market thin?', outcomes: '["Yes","No"]', outcomePrices: '["0.95","0.05"]', bestBid: 0.94, bestAsk: 0.96 },
    ]));
    const result = await load([row('thin', { token_id: 'thin-no', outcome: 'No', outcome_index: 1, current_price: 0.4 })]);
    await waitFor(() => expect(result.current.allPositions[0].currentPrice).toBeCloseTo(0.05));
    expect(result.current.summary.unpriced).toEqual([]);
  });

  it('a reported price of 0 on an open market means no price, not $0', async () => {
    const result = await load([row('thin', { current_price: 0 })]);
    expect(result.current.summary.unpriced).toHaveLength(1);
  });
});

describe('no bet while the portfolio itself is missing or out of date', () => {
  it('while loading, after a failed refresh, and until one succeeds', async () => {
    localStorage.setItem('polymarket-portfolio-wallet', WALLET);
    let resolve;
    dataApiGet.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    const markets = [market('a', 0.5)];
    const { result } = renderHook(() => usePortfolio(markets));
    expect(sizer(result.current)).toContain('no bet: Your portfolio is still loading.');

    await act(async () => { resolve(reply(row('a'))); });
    expect(result.current.noBetReason).toBeNull();
    const loadedAt = result.current.lastRefresh;

    dataApiGet.mockResolvedValue({ ok: false, status: 503, error: null });
    await act(async () => { await result.current.refreshPositions(); });
    expect(result.current.noBetReason).toContain('out of date');
    expect(result.current.lastRefresh).toBe(loadedAt); // still the last good one

    let retry;
    dataApiGet.mockReturnValueOnce(new Promise((r) => { retry = r; }));
    act(() => { result.current.refreshPositions(); });
    expect(result.current.noBetReason).not.toBeNull(); // a retry in progress is not a success
    await act(async () => { retry(reply(row('a'))); });
    expect(result.current.noBetReason).toBeNull();
  });

  it('keeps the complete list when a later refresh is only partial', async () => {
    const markets = [market('a', 0.5), market('b', 0.5)];
    const result = await load([row('a'), row('b')], markets);
    dataApiGet.mockResolvedValue({ ...reply(row('a')), hasMore: true, incomplete: { status: 500, error: null } });
    await act(async () => { await result.current.refreshPositions(); });
    expect(result.current.walletPositions).toHaveLength(2);
    expect(result.current.noBetReason).toContain('Only part of your portfolio');
  });

  it('shows the failure next to the last known positions', async () => {
    const result = await load([row('a')]);
    dataApiGet.mockResolvedValue({ ok: false, status: 503, error: null });
    await act(async () => { await result.current.refreshPositions(); });
    const text = render(h(PortfolioDashboard, { portfolio: result.current })).container.textContent;
    expect(text).toContain('Could not fetch positions');
    expect(text).toContain('Market a?');
  });

  it('without a wallet, bets are sized as before', () => {
    const { result } = renderHook(() => usePortfolio([market('a', 0.5)]));
    expect(result.current.noBetReason).toBeNull();
    expect(sizer(result.current)).toContain('suggested');
  });
});
