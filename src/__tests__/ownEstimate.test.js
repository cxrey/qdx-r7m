// @vitest-environment jsdom
/** The sizer: starts at the market price, bets only on the user's own estimate, and saves every estimate. */
import { createElement as h } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import KellyCalculator from '../components/KellyCalculator';
import { calculateKellyAtExecution, getKellySettings, saveKellySettings, getJournalEntries, applyPortfolioConstraints } from '../KellyEngine';
import { getEstimates, listEstimates, recordOutcome } from '../estimates';
import { compareWithMarket } from '../estimateScoring';

const ASK = 'Enter your own estimate to get a bet size.';
const NOW = Date.parse('2026-06-01T12:00:00Z');
const FEES = { feeRate: 0.07, exponent: 1, makerRebatePct: 0.2, enabled: true };
/** The market below has ended by then: only then does it count. */
const AFTER_THE_END = Date.parse('2026-06-11T00:00:00.000Z');
const market = (over = {}) => ({
  id: '101', question: 'Will A win?', slug: 'a-vs-b', outcomes: ['Yes', 'No'], yesPrice: 0.4, noPrice: 0.6, spread: 0.02, bestBid: 0.39, bestAsk: 0.41, priceStale: false,
  endDateIso: '2026-06-10T00:00:00.000Z', daysLeft: 9, closed: false, feeParams: FEES, ...over,
});
const el = (m, props) => h(KellyCalculator, { market: m, ...props });
const open = (m = market(), props = {}) => { const view = render(el(m, props)); fireEvent.click(screen.getByText('expand')); return { ...view, update: (next, p = props) => view.rerender(el(next, p)) }; };
const slider = () => screen.getByRole('slider');
const enter = (pct) => fireEvent.change(slider(), { target: { value: String(pct) } });
const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const pick = (side) => fireEvent.click(screen.getByText(new RegExp(`^Buy ${side} @`)));
const text = () => document.body.textContent;
const versions = (id = '101') => getEstimates(id)?.versions ?? [];
const bet = () => Number(screen.queryByText(/^\$\d+$/, { selector: '.text-2xl' })?.textContent.slice(1) ?? NaN);

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ now: NOW }); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('before an estimate is entered', () => {
  it('starts on Yes at the market price and suggests no bet, at any price', () => {
    for (const yes of [0.03, 0.4, 0.5, 0.9]) {
      render(el(market({ yesPrice: yes, noPrice: 1 - yes })));
      expect(text()).toContain(ASK);
      expect(text()).not.toContain('suggested');
      fireEvent.click(screen.getByText('expand'));
      expect(Number(slider().value)).toBeCloseTo(yes * 100, 9);
      expect(text()).toContain('Your probability estimate for YES');
      expect(text()).toContain(ASK);
      expect(text()).not.toMatch(/Suggested Position Size|Sensitivity Analysis|No Detectable Edge/);
      pick('No');
      expect(Number(slider().value)).toBeCloseTo((1 - yes) * 100, 9);
      expect(text()).toContain(ASK);
      cleanup();
    }
  });

  it('follows the market price until then, and shows it unrounded', () => {
    const view = open(market({ yesPrice: 0.4215, noPrice: 0.5785 }));
    expect(screen.getByText('42.1%')).toBeTruthy();
    view.update(market({ yesPrice: 0.7, noPrice: 0.3 }));
    expect(slider().value).toBe('70');
  });

  it('says what else is stopping a bet, as well as asking for an estimate', () => {
    open(market(), { bookProblem: 'The order book is loading.' });
    expect(text()).toContain(ASK);
    expect(text()).toContain('The order book is loading.');
    enter(80);
    expect(text()).not.toContain(ASK);
    expect(text()).toContain('The order book is loading.');
    expect(bet()).toBeNaN();
  });

  it('saves nothing: opening, reading, switching sides and price moves are not estimates', async () => {
    const view = open();
    pick('No'); pick('Yes');
    view.update(market({ yesPrice: 0.5, noPrice: 0.5 }));
    await pass(5000);
    fireEvent.blur(slider());
    view.unmount();
    expect(listEstimates().records).toEqual([]);
  });

  it('opens the same way on a market that already has a saved estimate, and shows that estimate', async () => {
    open(); enter(75); await pass(2000); cleanup();
    vi.setSystemTime(NOW + 86400000);
    open(market({ yesPrice: 0.5, noPrice: 0.5 }));
    expect(slider().value).toBe('50');
    expect(text()).toContain(ASK);
    expect(text()).toMatch(/last saved estimate/i);
    expect(text()).toContain('75.0%');
    pick('No');
    expect(text()).toMatch(/last saved estimate[^.]*25\.0%/i);
  });
});

describe('sides', () => {
  it('says which side an estimate is for, by name when the outcomes are not Yes and No', () => {
    open(market({ outcomes: ['Over', 'Under'] }));
    expect(text()).toContain('Your probability estimate for YES (Over)');
    expect(text()).toContain('Buy Yes (Over) @ 40.0c');
    fireEvent.click(screen.getByText(/^Buy No \(Under\) @/));
    expect(text()).toContain('Your probability estimate for NO (Under)');
  });

  it('converts the estimate when the side changes: 75% for Yes becomes 25% for No, and back', () => {
    open(); enter(75);
    pick('No');
    expect(slider().value).toBe('25');
    expect(text()).toContain('Your probability estimate for NO');
    expect(screen.getByText('25.0%')).toBeTruthy();
    pick('Yes');
    expect(slider().value).toBe('75');
    pick('No'); enter(33.5); pick('Yes');
    expect(slider().value).toBe('66.5');
  });

  it('switching sides neither creates an estimate nor changes the saved one or its score', async () => {
    const score = () => {
      const [record] = listEstimates().records;
      const settled = { ...record, outcome: { result: 'YES', closedAt: '2026-06-10T00:00:00.000Z', recordedAt: '2026-06-10T00:00:00.000Z', eventId: '1', tags: [] } };
      return compareWithMarket([settled], AFTER_THE_END).summary;
    };
    open(); enter(75); await pass(2000);
    const [before, scoreBefore] = [localStorage.getItem('pm_estimates:101'), score()];
    expect(scoreBefore.mine).toBeCloseTo(0.0625, 12);
    for (const side of ['No', 'Yes', 'No', 'No', 'Yes', 'No']) { pick(side); await pass(2000); }
    fireEvent.blur(slider());
    cleanup();
    expect(localStorage.getItem('pm_estimates:101')).toBe(before);
    expect(score()).toEqual(scoreBefore);
  });

  it('an estimate entered on No is saved and scored exactly like its mirror image on Yes', async () => {
    open(); pick('No'); enter(25); await pass(2000); cleanup();
    open(market({ id: '102' })); enter(75); await pass(2000);
    const [[a], [b]] = [versions('101'), versions('102')];
    expect(a).toMatchObject({ side: 'NO', yes: 0.75, yesPrice: 0.4, noPrice: 0.6 });
    expect(b).toMatchObject({ side: 'YES', yes: 0.75, yesPrice: 0.4, noPrice: 0.6 });
    const raw = { closed: true, outcomePrices: '["1","0"]', closedTime: '2026-06-10 00:00:00+00', events: [{ id: '1', slug: 'x' }], tags: [] };
    recordOutcome('101', raw); recordOutcome('102', raw);
    const [x, y] = ['101', '102'].map((id) => compareWithMarket([getEstimates(id)], AFTER_THE_END).summary);
    expect(x).toEqual(y); expect(x.mine).toBeCloseTo(0.0625, 12);
  });

  it('a No estimate gives the bet the engine works out for No', () => {
    open(market({ yesPrice: 0.4, noPrice: 0.6 })); enter(20); pick('No');
    const s = getKellySettings();
    const { kelly } = calculateKellyAtExecution({ estProb: 0.2, side: 'NO', marketPrice: 0.6, feeParams: FEES, spread: 0.02, bankroll: s.bankroll, maxFraction: s.defaultFraction });
    const { adjustedDollars } = applyPortfolioConstraints(kelly.fractionalKelly * s.bankroll, market(), undefined, s, 'NO');
    expect(adjustedDollars).toBeGreaterThan(0);
    expect(bet()).toBe(Number(adjustedDollars.toFixed(0)));
  });
});

describe('fees', () => {
  const costOf = () => /costs (\d+\.\d+)c a share \((\d+\.\d+)c fill \+ (\d+\.\d+)c fee/.exec(text())?.slice(1).map(Number);

  it('are shown whether or not there is an estimate or a bet, for the side chosen', () => {
    open(market({ yesPrice: 0.4, noPrice: 0.6 }));
    const fee = (p) => 7 * p * (1 - p); // cents a share at 7%
    const check = (fill) => { const got = costOf(); expect(got[1]).toBeCloseTo(fill * 100, 2); expect(got[2]).toBeCloseTo(fee(fill), 2); expect(got[0]).toBeCloseTo(fill * 100 + fee(fill), 2); };
    check(0.41); // the best offer
    pick('No'); check(0.61);
    enter(61); expect(text()).toContain('No Suggested Bet'); check(0.61);
    enter(90); expect(bet()).toBeGreaterThan(0); check(0.61);
  });

  it('make the bet smaller, and can remove it', () => {
    saveKellySettings({ ...getKellySettings(), bankroll: 100_000 }); // large enough for a small edge to pass the minimum bet
    const size = (feeParams, pct) => { open(market({ feeParams })); enter(pct); const b = bet(); cleanup(); return b; };
    const free = { ...FEES, feeRate: 0 };
    expect(size(FEES, 50)).toBeGreaterThan(0);
    expect(size(FEES, 50)).toBeLessThan(size(free, 50));
    expect(size(free, 42)).toBeGreaterThan(0); // 42% beats 41c, but not 41c plus a 1.7c fee
    expect(size(FEES, 42)).toBeNaN();
  });

  it('are named as none on a fee-free market', () => {
    open(market({ feeParams: null }));
    expect(text()).toMatch(/costs 41\.00c a share \(41\.00c fill, no fee/);
  });
});

describe('saving', () => {
  it('saves the estimate, the price on screen and the moment it was set, once it comes to rest', async () => {
    open(); enter(70);
    await pass(500);
    expect(versions()).toEqual([]);
    await pass(1000);
    expect(versions()).toEqual([{
      at: new Date(NOW).toISOString(), side: 'YES', yes: 0.7, yesPrice: 0.4, noPrice: 0.6, reliablePrice: true, endDate: '2026-06-10T00:00:00.000Z', closed: false,
    }]);
    expect(text()).toMatch(/Saved/);
    expect(text()).toContain('70.0%');
    await pass(60000);
    expect(versions()).toHaveLength(1);
  });

  it('keeps every change, each with the market price of its own moment', async () => {
    const view = open(); enter(70); await pass(2000);
    view.update(market({ yesPrice: 0.45, noPrice: 0.55 })); await pass(2000); // a price move is not a change of mind
    enter(65); await pass(2000);
    enter(70); await pass(2000);
    expect(versions().map((v) => [v.yes, v.yesPrice])).toEqual([[0.7, 0.4], [0.65, 0.45], [0.7, 0.45]]);
  });

  it('does not save the values passed on the way, by keyboard or while the mouse button is held', async () => {
    open();
    for (const pct of [41, 41.5, 42]) { enter(pct); await pass(200); }
    // While dragging the browser sends "input"; "change" follows when the button is released
    fireEvent.input(slider(), { target: { value: '50' } });
    await pass(10_000); // held still
    expect(versions()).toEqual([]);
    fireEvent.input(slider(), { target: { value: '55' } });
    slider().dispatchEvent(new Event('change', { bubbles: true }));
    await pass(2000);
    expect(versions().map((v) => v.yes)).toEqual([0.55]);
  });

  it('saves an estimate dragged away and back to where the slider started', async () => {
    // The browser then sends no "change": the value is the same as before the drag
    const dragBack = () => { fireEvent.input(slider(), { target: { value: '55' } }); fireEvent.input(slider(), { target: { value: '40' } }); };
    open(); dragBack();
    await pass(5000);
    expect(versions()).toEqual([]); // still held
    fireEvent.pointerUp(document.body); // released with the mouse off the slider
    await pass(1000);
    expect(versions().map((v) => v.yes)).toEqual([0.4]);
    expect(text()).toContain('Saved: 40.0% for Yes');
    cleanup();
    open(market({ id: '102' })); dragBack(); fireEvent.blur(slider());
    expect(versions('102').map((v) => v.yes)).toEqual([0.4]);
    await pass(5000);
    fireEvent.pointerUp(document.body); await pass(5000);
    expect(versions('102')).toHaveLength(1); // once
  });

  it('loses nothing when the panel closes, the page is left or the side changes straight away', () => {
    const saved = (id) => versions(id).map((v) => [v.yes, v.side]);
    open(); enter(70); cleanup();
    expect(saved('101')).toEqual([[0.7, 'YES']]);
    // The rest are checked before the panel closes, which would save them anyway
    open(market({ id: '102' })); enter(60); window.dispatchEvent(new Event('pagehide'));
    expect(saved('102')).toEqual([[0.6, 'YES']]); cleanup();
    open(market({ id: '103' })); enter(55); pick('No');
    expect(saved('103')).toEqual([[0.55, 'YES']]); cleanup();
    open(market({ id: '104' })); enter(52); fireEvent.click(screen.getByText('collapse'));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(saved('104')).toEqual([[0.52, 'YES']]); cleanup();
    open(market({ id: '105' })); enter(51); fireEvent.blur(slider());
    expect(saved('105')).toEqual([[0.51, 'YES']]); cleanup();
    open(market({ id: '106' })); enter(53);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(saved('106')).toEqual([[0.53, 'YES']]);
  });

  it('an estimate belongs to the market it was entered on, even if the sizer is given another one', async () => {
    const view = open(); enter(70);
    view.update(market({ id: '102', yesPrice: 0.1, noPrice: 0.9 }));
    await pass(2000);
    expect(versions('101').map((v) => [v.yes, v.yesPrice])).toEqual([[0.7, 0.4]]);
    expect(versions('102')).toEqual([]);
  });

  it('says so when it could not be saved', async () => {
    open();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    enter(70); await pass(2000);
    expect(text()).toMatch(/Not saved/);
    expect(bet()).toBeGreaterThan(0);
  });

  it('says when an estimate comes too late to be scored', async () => {
    open(market({ endDateIso: '2026-06-01T11:00:00.000Z', daysLeft: 0 })); enter(70); await pass(2000);
    expect(text()).toMatch(/will not be scored/);
    expect(versions()).toHaveLength(1);
    cleanup();
    open(market({ id: '102' })); enter(70); await pass(2000);
    expect(text()).not.toMatch(/will not be scored/);
  });

  it('the decision journal still works, and is separate', async () => {
    open(); enter(70);
    fireEvent.click(screen.getByText('Record in Decision Journal'));
    expect(getJournalEntries()).toHaveLength(1);
    expect(getJournalEntries()[0]).toMatchObject({ marketId: '101', side: 'YES', estProb: 0.7, marketPrice: 0.4 });
    await pass(2000);
    expect(versions()).toHaveLength(1);
  });
});
