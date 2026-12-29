// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { createElement as h } from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import KellyCalculator from '../components/KellyCalculator';

beforeEach(() => localStorage.clear()); // default Kelly settings: $1,000 bankroll, 80% max exposure
afterEach(cleanup);

const market = { id: 'k1', question: 'Will it happen?', yesPrice: 0.3, noPrice: 0.7, flb: { bestSide: 'YES', adjustedYesProb: 0.35, adjustedNoProb: 0.65 } };

/** Enter an estimate for Yes (35% is 5pp above the price: a clear edge), then collapse the sizer again. */
const enterEstimate = (pct) => {
  fireEvent.click(screen.getByText('expand'));
  fireEvent.change(screen.getByRole('slider'), { target: { value: String(pct) } });
  fireEvent.click(screen.getByText('collapse'));
};

describe('KellyCalculator collapsed header', () => {
  it('shows the bet size after limits, the same number the expanded view recommends', () => {
    // $790 of the $800 max exposure is used → only $10 may be added
    const portfolio = { hasPortfolio: true, summary: { totalValue: 790 }, screenTrade: () => ({ maxCorrelation: 0 }) };
    render(h(KellyCalculator, { market, portfolio }));
    enterEstimate(35);
    expect(screen.getByText('~$10 suggested')).toBeTruthy();
  });

  it('without a portfolio, shows the unconstrained Kelly size', () => {
    render(h(KellyCalculator, { market, portfolio: null }));
    enterEstimate(35);
    const label = screen.getByText(/suggested$/).textContent;
    expect(Number(label.match(/\$(\d+)/)[1])).toBeGreaterThan(10);
  });

  it('with no model view, opens at no edge (the estimate starts at the price, not price + 5pp)', () => {
    const plain = { id: 'k2', question: 'Will it?', yesPrice: 0.3, noPrice: 0.7, flb: { bestSide: 'YES' } };
    render(h(KellyCalculator, { market: plain, portfolio: null }));
    expect(screen.queryByText(/suggested$/)).toBeNull();
  });
});
