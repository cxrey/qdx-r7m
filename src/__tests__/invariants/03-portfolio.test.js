// @vitest-environment jsdom
/**
 * Conditions that the code relies on: portfolio. See INVARIANTS.md.
 * All network calls are mocked; storage is jsdom's.
 */
import { createElement as h } from 'react';
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, render, screen, waitFor, act, cleanup, fireEvent, within } from '@testing-library/react';
import { tested, rng } from '../helpers/invariant';

vi.mock('../../api', () => ({ fetchMarketById: vi.fn() }));
vi.mock('../../dataApi', async (importOriginal) => ({ ...(await importOriginal()), dataApiGet: vi.fn() }));
vi.mock('../../components/CalibrationTracker', () => ({ default: () => null }));
vi.mock('../../components/MarketDetailPanel', () => ({ default: () => null }));

import { fetchMarketById } from '../../api';
import { dataApiGet } from '../../dataApi';
import { usePortfolio } from '../../hooks/usePortfolio';
import PortfolioDashboard from '../../components/PortfolioDashboard';
import MarketRow from '../../components/MarketRow';
import { PortfolioProvider } from '../../contexts/PortfolioContext';
import {
  matchPositionsToMarkets, addManualPosition, removeManualPosition, getManualPositions,
  repriceWalletPosition, priceManualPosition, findHeldMarkets,
} from '../../PortfolioEngine';

const MANUAL = 'polymarket-portfolio-manual';
const WALLET = 'polymarket-portfolio-wallet';
const A = '0x' + 'a'.repeat(40);
const B = '0x' + 'b'.repeat(40);

const market = (id, yesPrice, extra = {}) => ({
  id, question: `Market ${id}?`, yesPrice, noPrice: +(1 - yesPrice).toFixed(4),
  conditionId: `c-${id}`, clobTokenIds: [`${id}-yes`, `${id}-no`], ...extra,
});
const row = (id, size, avg = 0.5, side = 'yes') => ({ token_id: `${id}-${side}`, condition_id: `c-${id}`, current_size: size, avg_price: avg });
const ok = (rows, extra = {}) => ({ ok: true, hasMore: false, rows, ...extra });
const manual = (id, yes, extra = {}) => ({
  marketId: id, side: 'YES', size: 100, entryPrice: 0.4, currentPrice: yes, market: market(id, yes), ...extra,
});
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => {
  localStorage.clear();
  fetchMarketById.mockReset().mockResolvedValue(null);
  dataApiGet.mockReset().mockResolvedValue(ok([]));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('module 3: portfolio arithmetic', () => {
  tested('POR-02', 'value = size × price and P&L = value − cost, for 5,000 random wallet and manual positions', () => {
    const r = rng(3);
    for (let i = 0; i < 5000; i++) {
      const m = market('m', Math.round(r() * 1000) / 1000);
      const side = r() < 0.5 ? 'YES' : 'NO';
      const size = r() * 10 ** (r() * 7);
      const entryPrice = r();
      const price = side === 'YES' ? m.yesPrice : m.noPrice;
      const old = { ...m };
      const wallet = repriceWalletPosition({ market: old, side, size, entryPrice }, findHeldMarkets([{ market: old }], [], [m]));
      const man = priceManualPosition({ marketId: 'm', side, size, entryPrice }, findHeldMarkets([], [{ marketId: 'm' }], [m]), new Map());
      for (const p of [wallet, man]) {
        expect(p.currentValue).toBeCloseTo(size * price, 6);
        expect(p.unrealizedPnl).toBeCloseTo(size * price - size * entryPrice, 6);
      }
    }
  });

  tested('POR-04', 'a holding whose token matches neither side of the market is not priced as YES', () => {
    // Outcome tokens missing from the catalog copy, so the side cannot be known
    const m = market('x', 0.9, { clobTokenIds: null });
    const [p] = matchPositionsToMarkets([{ conditionId: 'c-x', tokenId: 'x-no', size: 100, entryPrice: 0.1, side: null }], [m]);
    expect(p.side).not.toBe('YES');
  });

});

describe('module 3: wallet fetches', () => {
  const setup = (markets) => renderHook(({ m }) => usePortfolio(m), { initialProps: { m: markets } });

  tested('POR-08', 'after switching wallets, a slow reply for the old wallet does not replace the new one\'s positions', async () => {
    const slow = deferred();
    dataApiGet.mockImplementation((_r, { user }) => (user === A ? slow.promise : Promise.resolve(ok([row('b', 5)]))));
    const { result } = setup([market('a', 0.5), market('b', 0.5)]);
    act(() => result.current.connectWallet(A));
    act(() => result.current.disconnectWallet());
    act(() => result.current.connectWallet(B));
    await waitFor(() => expect(result.current.walletPositions).toHaveLength(1));
    slow.resolve(ok([row('a', 999)]));
    await flush();
    expect(result.current.walletAddress).toBe(B);
    expect(result.current.walletPositions.map((p) => p.conditionId)).toEqual(['c-b']);
  });

  tested('POR-09', 'after disconnecting, a reply still in flight does not bring the positions back', async () => {
    const slow = deferred();
    dataApiGet.mockReturnValue(slow.promise);
    const { result } = setup([market('a', 0.5)]);
    act(() => result.current.connectWallet(A));
    act(() => result.current.disconnectWallet());
    slow.resolve(ok([row('a', 999)]));
    await flush();
    expect(result.current.walletAddress).toBe(null);
    expect(result.current.allPositions).toEqual([]);
  });

  tested('POR-10', 'cached positions are shown only for the wallet they belong to', async () => {
    dataApiGet.mockResolvedValueOnce(ok([row('a', 999)]));
    const { result } = setup([market('a', 0.5)]);
    act(() => result.current.connectWallet(A));
    await waitFor(() => expect(result.current.walletPositions).toHaveLength(1));
    act(() => result.current.disconnectWallet());
    dataApiGet.mockReturnValue(new Promise(() => {})); // wallet B still loading
    act(() => result.current.connectWallet(B));
    await flush();
    expect(result.current.walletPositions).toEqual([]);
  });

  tested('POR-11', 'one failed refresh keeps the last known positions, so exposure does not drop to $0', async () => {
    dataApiGet.mockResolvedValueOnce(ok([row('a', 1000)]));
    localStorage.setItem(WALLET, A);
    const { result } = setup([market('a', 0.5)]);
    await waitFor(() => expect(result.current.summary.totalValue).toBeCloseTo(500));
    dataApiGet.mockResolvedValueOnce({ ok: false, status: 503, error: null });
    await act(async () => { await result.current.refreshPositions(); });
    expect(result.current.error).toBeTruthy(); // the failure itself is reported
    expect(result.current.summary.totalValue).toBeCloseTo(500);
  });

  tested('POR-12', 'a partly fetched portfolio is reported to the user as incomplete', async () => {
    dataApiGet.mockResolvedValue(ok([row('a', 10)], { hasMore: true, incomplete: { status: 500, error: null } }));
    localStorage.setItem(WALLET, A);
    const { result } = setup([market('a', 0.5)]);
    await waitFor(() => expect(result.current.walletPositions).toHaveLength(1));
    expect(result.current.error).toBeTruthy();
  });

  tested('POR-13', 'a wallet position whose market is not in the catalog is still counted or flagged', async () => {
    dataApiGet.mockResolvedValue(ok([row('a', 10), row('thin', 10_000)]));
    localStorage.setItem(WALLET, A);
    const { result } = setup([market('a', 0.5)]);
    await waitFor(() => expect(result.current.walletPositions).toHaveLength(2));
    await flush();
    const flagged = Boolean(result.current.error);
    expect(flagged || result.current.summary.totalPositions === 2).toBe(true);
  });

  tested('POR-14', 'a holding that is both in the wallet and entered by hand is counted once', async () => {
    dataApiGet.mockResolvedValue(ok([row('a', 100)]));
    localStorage.setItem(WALLET, A);
    localStorage.setItem(MANUAL, JSON.stringify([manual('a', 0.5)]));
    const { result } = setup([market('a', 0.5)]);
    await waitFor(() => expect(result.current.walletPositions).toHaveLength(1));
    expect(result.current.summary.totalValue).toBeCloseTo(50);
  });
});

describe('module 3: stored manual positions and alerts', () => {
  tested('POR-15', 'positions added in two tabs are both kept (each add re-reads storage first)', () => {
    addManualPosition(manual('tab1', 0.5));
    addManualPosition(manual('tab2', 0.5));
    expect(getManualPositions().map((p) => p.marketId)).toEqual(['tab1', 'tab2']);
  });

  tested('POR-16', 'adding a position when stored data is unreadable does not erase that data', () => {
    const damaged = JSON.stringify([manual('old', 0.5)]).slice(0, -1); // one byte lost
    localStorage.setItem(MANUAL, damaged);
    addManualPosition(manual('new', 0.5));
    const kept = Object.keys(localStorage).some((k) => localStorage.getItem(k).includes('"old"'));
    expect(kept).toBe(true);
  });

  tested('POR-17', 'stored values of the wrong shape do not crash the app at start', () => {
    localStorage.setItem(MANUAL, '{}');
    expect(() => renderHook(() => usePortfolio([]))).not.toThrow();
  });

  tested('POR-18', 'a failed save of a manual position is reported, not thrown at the form', () => {
    const { result } = renderHook(() => usePortfolio([market('a', 0.5)]));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    let threw = null;
    act(() => { try { result.current.addManualPosition(manual('a', 0.5)); } catch (e) { threw = e.name; } });
    expect(threw).toBe(null);
  });

  tested('POR-19', 'removing a position removes the one the user saw, when another tab changed the list', () => {
    ['a', 'b', 'c'].forEach((id) => addManualPosition(manual(id, 0.5)));
    const seen = getManualPositions();
    removeManualPosition(0); // another tab removes "a"
    removeManualPosition(seen.find((p) => p.marketId === 'b'));
    expect(getManualPositions().map((p) => p.marketId)).toEqual(['c']);
  });

});

describe('module 3: what the dashboard and form show', () => {
  function Dash({ markets }) { return h(PortfolioDashboard, { portfolio: usePortfolio(markets) }); }

  tested('POR-23', 'a manual position can be removed from the dashboard', () => {
    localStorage.setItem(MANUAL, JSON.stringify([manual('typo', 0.5, { size: 1_000_000 })]));
    render(h(Dash, { markets: [market('typo', 0.5)] }));
    const controls = screen.getAllByRole('button').map((b) => `${b.textContent} ${b.title}`);
    expect(controls.some((t) => /remove|delete|close position/i.test(t))).toBe(true);
  });

  const openForm = (m) => {
    const add = vi.fn();
    const ctx = { hasPortfolio: false, isMarketHeld: () => false, getHeldPosition: () => null, addManualPosition: add };
    const view = render(h(PortfolioProvider, { value: ctx, details: null },
      h(MarketRow, { market: m, expanded: false, onToggle: () => {}, gridColumns: '1fr', filters: {} })));
    fireEvent.click(screen.getByTitle(/portfolio/i));
    return { add, view, form: view.container.ownerDocument.querySelector('form') };
  };

  tested('POR-25', 'the form\'s suggested entry price is saved as the market price (every 0.01 tick plus 0.001 and 0.999, both sides)', () => {
    for (const p of [0.001, 0.999, ...Array.from({ length: 99 }, (_, i) => (i + 1) / 100)]) {
      const m = market('f', p);
      const { add, form } = openForm(m);
      fireEvent.click(within(form).getByText('No'));
      fireEvent.submit(form);
      expect(add.mock.calls[0][0]).toMatchObject({ side: 'NO', tokenId: 'f-no' });
      expect(add.mock.calls[0][0].entryPrice).toBeCloseTo(m.noPrice, 6);
      cleanup();
      const yes = openForm(m);
      fireEvent.submit(yes.form);
      expect(yes.add.mock.calls[0][0].entryPrice).toBeCloseTo(p, 6);
      cleanup();
    }
  });

  tested('POR-26', 'the form\'s suggested entry price is right on 0.0001-tick markets', () => {
    const { add, form } = openForm(market('f', 0.9996));
    fireEvent.submit(form);
    expect(add.mock.calls[0][0].entryPrice).toBeCloseTo(0.9996, 6);
  });

  tested('POR-27', 'a position with no shares is refused', () => {
    const { add, form } = openForm(market('f', 0.5));
    fireEvent.change(within(form).getAllByRole('spinbutton')[0], { target: { value: '' } });
    expect(form.checkValidity()).toBe(true); // the browser would let it through too
    fireEvent.submit(form);
    expect(add).not.toHaveBeenCalled();
  });
});
