// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement as h } from 'react';
import { render, screen, cleanup } from '@testing-library/react';

// The panel fetches price history and the order book on mount; keep it offline
vi.mock('../api', () => ({
  fetchPriceHistory: vi.fn(async () => null),
  fetchOrderBook: vi.fn(async () => null),
}));

import MarketDetailPanel from '../components/MarketDetailPanel';
import { PortfolioProvider } from '../contexts/PortfolioContext';
import { processMarket } from '../processMarket';
import { makeMarket } from './helpers/marketFixtures';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const rowContext = { hasPortfolio: true, isMarketHeld: () => false, getHeldPosition: () => null, addManualPosition: () => {} };
function renderPanel(details) {
  const market = processMarket(makeMarket());
  return render(h(PortfolioProvider, { value: rowContext, details }, h(MarketDetailPanel, { market })));
}

describe('MarketDetailPanel reads the full portfolio from context', () => {
  it('has no Portfolio Impact section, with or without a portfolio: how much markets move together was a guess', () => {
    for (const hasPortfolio of [true, false]) {
      renderPanel({ hasPortfolio, summary: { totalValue: 500 } });
      expect(screen.getByText(/^Trading Costs/)).toBeTruthy();
      expect(screen.queryByText('Portfolio Impact')).toBeNull();
      cleanup();
    }
  });

  it('renders without a details provider value (e.g. outside the scanner)', () => {
    renderPanel(null);
    expect(screen.queryByText('Portfolio Impact')).toBeNull();
  });
});
