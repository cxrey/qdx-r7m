// @vitest-environment jsdom
// The study's bet for a market must be the one the real sizer component shows.
// Runs only on commit 6868c8a, the app that was studied: the sizer has no default bet any more (REPORT.md, section 7).
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { createElement as h } from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import KellyCalculator from '../../../src/components/KellyCalculator';
import { processMarket } from '../../../src/processMarket';
import { defaultBet, resolveFeeParams } from '../app.mjs';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const schedules = [null, { rate: 0.05, exponent: 1, rebateRate: 0.25 }, { rate: 0.03, exponent: 1, rebateRate: 0.15 }, { rate: 0.25, exponent: 2, rebateRate: 0.2 }];

describe('defaultBet matches the rendered sizer', () => {
  it('for prices 0.5c to 99.5c, four spreads and four fee schedules', () => {
    let bets = 0, compared = 0;
    for (const feeSchedule of schedules) for (const spread of [0.001, 0.01, 0.02, 0.04]) {
      for (let i = 1; i <= 199; i += 6) {
        const yes = i / 200;
        const market = processMarket({
          id: `m${i}`, question: 'Will it happen?', outcomePrices: JSON.stringify([String(yes), String(1 - yes)]),
          bestBid: yes - spread / 2, bestAsk: yes + spread / 2, volume: '20000',
          feesEnabled: Boolean(feeSchedule), feeSchedule, endDate: '2027-06-01T00:00:00Z',
        });
        const mine = defaultBet({ yesPrice: yes, spread: market.spread, feeParams: resolveFeeParams({ feesEnabled: Boolean(feeSchedule), feeSchedule }) });
        render(h(KellyCalculator, { market, portfolio: null }));
        const label = screen.queryByText(/suggested$/)?.textContent ?? null;
        fireEvent.click(screen.getByText('expand'));
        const shown = parseFloat(screen.getAllByText(/^\d+\.\d%$/)[0].textContent); // the slider's value
        expect(shown, `estimate at ${yes}`).toBeCloseTo(100 * (mine.side === 'YES' ? mine.estYes : 1 - mine.estYes), 1);
        expect(screen.getByText(/Your probability estimate for/).textContent).toContain(mine.side);
        // Below the $5 minimum the header still shows the size, but the panel recommends no bet
        const big = screen.queryByText(/of bankroll$/)?.previousElementSibling?.textContent ?? null;
        expect(big, `bet at ${yes}, spread ${spread}`).toBe(mine.dollars > 0 ? `$${mine.dollars.toFixed(0)}` : null);
        if (mine.dollars > 0) { bets++; expect(label).toBe(`~$${mine.dollars.toFixed(0)} suggested`); }
        compared++;
        cleanup();
      }
    }
    console.log(`${compared} markets compared, ${bets} with a bet`);
    expect(bets).toBeGreaterThan(50);
  });
});
