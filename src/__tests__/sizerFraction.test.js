// @vitest-environment jsdom
/** What the sizer shows next to the suggested bet: the Kelly fraction used, and why. */
import { createElement as h } from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, screen } from '@testing-library/react';
import KellyCalculator from '../components/KellyCalculator';

const deep = (ask) => ({ bids: [{ price: ask - 0.02, size: 1e6 }], asks: [{ price: ask, size: 1e6 }] });
const THIN = { bids: [{ price: 0.38, size: 1000 }], asks: [{ price: 0.4, size: 25 }, { price: 0.74, size: 100000 }] };

/** Open the sizer on a Yes bet, with the slider at `estimate` percent. */
const sizer = (yesPrice, estimate, bookData, settings = {}, props = {}) => {
  localStorage.setItem('pm_kelly_settings', JSON.stringify({ bankroll: 10000, defaultFraction: 0.5, maxPositionPct: 100, maxTotalExposure: 100, ...settings }));
  const market = { id: 'm', question: '?', yesPrice, noPrice: 1 - yesPrice, flb: { bestSide: 'YES' } };
  render(h(KellyCalculator, { market, bookData, ...props }));
  fireEvent.click(screen.getByText('expand'));
  fireEvent.change(screen.getByRole('slider'), { target: { value: String(estimate) } });
  return document.body.textContent;
};
const collapsed = () => { fireEvent.click(screen.getByText('collapse')); return document.body.textContent; };

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('the fraction next to the suggested bet', () => {
  it('the $10,000 example: $94, a quarter because the edge is small, open or collapsed', () => {
    const text = sizer(0.39, 75, THIN);
    expect(text).toContain('$940.9% of bankroll1/4 Kelly used instead of your 1/2 because the edge is small.');
    expect(text).toContain('Full Kelly on these offers is $376 (3.8% of bankroll) at 72.37c all-in, an edge of 2.6pp.');
    expect(collapsed()).toContain('~$94 suggested1/4 Kelly used instead of your 1/2 because the edge is small.');
  });

  it.each([
    [0.74, 75, {}, '1/8 Kelly used instead of your 1/2 because the edge is very small.'],
    [0.68, 75, {}, '1/4 Kelly used instead of your 1/2 because the edge is under 10 points.'],
    [0.4, 60, {}, '1/4 Kelly used instead of your 1/2 because your estimate is between 30% and 70%.'],
    [0.6, 80, {}, '1/2 Kelly used (your setting).'],
    [0.6, 80, { defaultFraction: 0.15 }, '0.15 Kelly used (your setting).'],
    [0.6, 80, { defaultFraction: 1 }, '1/2 Kelly used instead of your 1 because it is the most the app uses.'],
  ])('offers at %f, estimate %i%%, settings %o: "%s"', (ask, estimate, settings, note) => {
    expect(sizer(ask - 0.01, estimate, deep(ask), settings)).toContain(note);
  });

  it('the "(you)" row of the sensitivity table shows the suggested bet', () => {
    sizer(0.39, 75, THIN);
    expect(screen.getByText('(you)').closest('tr').textContent).toMatch(/0\.9%\$94$/);
  });
});

describe('limits', () => {
  it('the exposure limit applies without any holdings', () => {
    const text = sizer(0.59, 80, deep(0.6), { maxTotalExposure: 5 });
    expect(text).toContain('$5005.0% of bankroll');
    expect(text).toContain('Total exposure limit: $500 remaining of $500 max');
  });

  it('no bet when the best full bet is $0: no edge on any offer, or no bankroll', () => {
    expect(sizer(0.39, 40, THIN)).toContain('No Detectable Edge');
    expect(collapsed()).not.toContain('suggested');
    cleanup();
    expect(sizer(0.39, 75, THIN, { bankroll: 0 })).toContain('No Suggested BetYour bankroll is $0.');
    expect(collapsed()).not.toContain('suggested');
  });
});
