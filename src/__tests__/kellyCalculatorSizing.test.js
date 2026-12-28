// @vitest-environment jsdom
/** When the sizer suggests a bet, and when it says why it does not. */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { createElement as h } from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import KellyCalculator from '../components/KellyCalculator';
import { analyzeFLB } from '../FLBEngine';

beforeEach(() => localStorage.clear()); // default Kelly settings: $1,000 bankroll
afterEach(cleanup);

const at = (yesPrice) => {
  const m = { id: 'm', question: 'Will it?', yesPrice, noPrice: 1 - yesPrice, spread: 0 };
  return { ...m, flb: analyzeFLB(m) };
};
const open = (props) => {
  const view = render(h(KellyCalculator, props));
  fireEvent.click(screen.getByText('expand'));
  return { ...view, update: (next) => view.rerender(h(KellyCalculator, { ...props, ...next })) };
};
const slider = () => Number(screen.getByRole('slider').value);
const setEstimate = (pct) => fireEvent.change(screen.getByRole('slider'), { target: { value: String(pct) } });

describe('the starting estimate follows the price', () => {
  it('in a sizer that is already open, a price move alone does not create an edge', () => {
    const { update } = open({ market: at(0.85) });
    expect(slider()).toBeCloseTo(87.2, 6); // 85c + the model's 2.2 points
    update({ market: at(0.7) });
    expect(slider()).toBeCloseTo(70.5, 6); // it stayed at 87.2: a $143 bet nobody had a view on
  });

  it('an estimate you entered stays yours when the price moves', () => {
    const { update } = open({ market: at(0.85) });
    setEstimate(90);
    update({ market: at(0.7) });
    expect(slider()).toBe(90);
  });

  it('changing side goes back to the model\'s estimate for that side', () => {
    open({ market: at(0.85) });
    setEstimate(90);
    fireEvent.click(screen.getByText(/^Buy No/));
    expect(slider()).toBeCloseTo(12.8, 6);
  });
});

describe('no suggested bet, with the reason', () => {
  it('when the market has no price', () => {
    open({ market: { id: 'm', question: '?', yesPrice: null, noPrice: null } });
    setEstimate(80);
    expect(screen.getByText('This market has no current price.')).toBeTruthy();
    expect(screen.queryByText('Suggested Position Size')).toBeNull();
    fireEvent.click(screen.getByText('collapse'));
    expect(screen.queryByText(/\$\d+ suggested/)).toBeNull();
    expect(screen.getByText(/^no bet:/)).toBeTruthy();
  });
});
