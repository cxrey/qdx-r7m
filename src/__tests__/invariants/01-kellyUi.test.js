// @vitest-environment jsdom
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement as h } from 'react';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import KellyCalculator from '../../components/KellyCalculator';
import CalibrationTracker from '../../components/CalibrationTracker';
import { getJournalEntries } from '../../KellyEngine';
import { tested } from '../helpers/invariant';

vi.mock('../../api', () => ({ fetchMarketById: vi.fn(async () => null), fetchPriceHistory: vi.fn(async () => null) }));

beforeEach(() => { localStorage.clear(); globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const marketA = { id: 'a', question: 'A?', yesPrice: 0.3, noPrice: 0.7, flb: { bestSide: 'YES', adjustedYesProb: 0.3, adjustedNoProb: 0.7 } };
const marketB = { id: 'b', question: 'B?', yesPrice: 0.1, noPrice: 0.9, flb: { bestSide: 'YES', adjustedYesProb: 0.1, adjustedNoProb: 0.9 } };
const expand = () => fireEvent.click(screen.getByText('expand'));
const setEstimate = (pct) => fireEvent.change(screen.getByRole('slider'), { target: { value: String(pct) } });

describe('Position sizer UI', () => {
  tested('KEL-26', 'a settled price (0 or 1) or a missing price renders without crashing', () => {
    for (const [y, n] of [[0, 1], [1, 0], [null, null]]) {
      render(h(KellyCalculator, { market: { id: 'x', question: '?', yesPrice: y, noPrice: n } }));
      expand();
      expect(screen.getByText(/It assumes your estimate is right/)).toBeTruthy();
      cleanup();
    }
  });

  tested('KEL-27', 'a market with no price gets no suggested size', () => {
    render(h(KellyCalculator, { market: { id: 'x', question: '?', yesPrice: null, noPrice: null } }));
    expand();
    setEstimate(80); // sized against an invented 50c price
    expect(screen.queryByText('Suggested Position Size')).toBeNull();
  });

  tested('KEL-28', 'one sizer instance only ever shows one market (the estimate resets when the market changes)', () => {
    const { rerender } = render(h(KellyCalculator, { market: marketA }));
    expand();
    setEstimate(60); // your view on market A
    rerender(h(KellyCalculator, { market: marketB }));
    expect(screen.getByRole('slider').value).toBe('10');
  });

  tested('KEL-29', 'all open sizers use the same saved settings', () => {
    render(h('div', null,
      h('section', { 'data-testid': 'one' }, h(KellyCalculator, { market: marketA })),
      h('section', { 'data-testid': 'two' }, h(KellyCalculator, { market: marketB }))));
    screen.getAllByText('expand').forEach((b) => fireEvent.click(b));
    const one = within(screen.getByTestId('one'));
    fireEvent.click(one.getByText('Settings'));
    fireEvent.change(one.getAllByRole('spinbutton')[0], { target: { value: '50' } });
    fireEvent.click(one.getByText('Save'));
    expect(one.getByText(/Bankroll: \$50\./)).toBeTruthy();
    expect(within(screen.getByTestId('two')).queryByText(/Bankroll: \$50\./)).toBeTruthy();
  });

  tested('KEL-30', 'one decision is recorded once, even on a double click', () => {
    render(h(KellyCalculator, { market: marketA }));
    expand();
    setEstimate(60);
    const button = screen.getByText('Record in Decision Journal');
    fireEvent.click(button);
    fireEvent.click(button);
    expect(getJournalEntries()).toHaveLength(1);
  });

  tested('KEL-31', 'a journal entry that could not be stored is reported to the user', () => {
    render(h(KellyCalculator, { market: marketA }));
    expand();
    setEstimate(60);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    const before = document.body.textContent;
    fireEvent.click(screen.getByText('Record in Decision Journal'));
    expect(getJournalEntries()).toHaveLength(0);
    expect(document.body.textContent).not.toBe(before);
  });

  tested('KEL-32', 'the size recorded in the journal is the size on screen', () => {
    render(h(KellyCalculator, { market: marketA }));
    expand();
    setEstimate(60);
    const shown = Number(screen.getByText('Suggested Position Size').parentElement.parentElement.querySelector('.text-2xl').textContent.replace('$', ''));
    fireEvent.click(screen.getByText('Record in Decision Journal'));
    expect(Math.round(getJournalEntries()[0].betSize)).toBe(shown);
  });
});

describe('Decision journal UI', () => {
  tested('KEL-33', 'a damaged journal still renders', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.setItem('pm_kelly_journal', '{}');
    expect(() => render(h(CalibrationTracker))).not.toThrow();
  });

  tested('KEL-34', 'a re-evaluated probability is between 0% and 100%', () => {
    localStorage.setItem('pm_kelly_journal', JSON.stringify([{
      id: 'j', marketQuestion: 'A?', side: 'YES', estProb: 0.6, marketPrice: 0.5, gapPp: 10, betSize: 10,
      createdAt: '2026-12-01T00:00:00Z', reEvaluations: [], resolved: false, outcome: null, endDate: '2099-01-01T00:00:00Z',
    }]));
    render(h(CalibrationTracker));
    fireEvent.click(screen.getByText('A?'));
    fireEvent.click(screen.getByText('Re-evaluate'));
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '500' } });
    fireEvent.click(screen.getByText('Save Re-evaluation'));
    const stored = getJournalEntries()[0].reEvaluations[0]?.newEstProb;
    expect(stored === undefined || (stored >= 0 && stored <= 1)).toBe(true);
  });
});
