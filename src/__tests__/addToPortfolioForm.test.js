// @vitest-environment jsdom
/** Rows are keyed by position: a re-sort hands an open row a different market. */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { createElement as h } from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import MarketRow from '../components/MarketRow';
import { PortfolioProvider } from '../contexts/PortfolioContext';

vi.mock('../components/MarketDetailPanel', () => ({ default: () => null }));
afterEach(cleanup);

const market = (id, yesPrice) => ({ id, question: `Will ${id} win?`, yesPrice, noPrice: 1 - yesPrice, clobTokenIds: [`${id}-yes`, `${id}-no`] });
const add = vi.fn();
const ctx = { hasPortfolio: false, isMarketHeld: () => false, getHeldPosition: () => null, addManualPosition: add };
const row = (m) => h(PortfolioProvider, { value: ctx, details: null },
  h(MarketRow, { market: m, expanded: false, onToggle: () => {}, gridColumns: '1fr', filters: {} }));
const form = () => document.querySelector('form');

describe('the "Add to Portfolio" form', () => {
  it('names its market and keeps it when another market takes the row', () => {
    const { rerender } = render(row(market('Alice', 0.8)));
    fireEvent.click(screen.getByTitle('Add to portfolio'));
    expect(form().parentElement.textContent).toContain('Will Alice win?');
    rerender(row(market('Bob', 0.2)));
    expect(form().parentElement.textContent).toContain('Will Alice win?');
    fireEvent.click(screen.getByText('No'));
    fireEvent.submit(form());
    expect(add.mock.calls[0][0]).toMatchObject({ marketId: 'Alice', tokenId: 'Alice-no', side: 'NO' });
    expect(add.mock.calls[0][0].entryPrice).toBeCloseTo(0.2, 6);
    expect(form()).toBeNull();
  });

  it('"+" on the row\'s new market opens a fresh form for that market', () => {
    const { rerender } = render(row(market('Alice', 0.8)));
    fireEvent.click(screen.getByTitle('Add to portfolio'));
    rerender(row(market('Bob', 0.2)));
    fireEvent.click(screen.getByTitle('Add to portfolio'));
    expect(form().parentElement.textContent).toContain('Will Bob win?');
    expect(form().querySelectorAll('input')[1].value).toBe('20.0');
    fireEvent.click(screen.getByTitle('Add to portfolio'));
    expect(form()).toBeNull();
  });

  // react-window places rows with a CSS transform. Inside one, `position: fixed`
  // is relative to the row and every later row is drawn on top.
  it('opens outside the row, next to its "+", and stays there while the table scrolls', () => {
    const toggle = vi.fn();
    render(h(PortfolioProvider, { value: ctx, details: null }, h(MarketRow, { market: market('Alice', 0.8), expanded: false, onToggle: toggle, gridColumns: '1fr', filters: {} })));
    const plus = screen.getByTitle('Add to portfolio');
    const at = (top) => { plus.getBoundingClientRect = () => ({ top, bottom: top + 20, left: 480, right: 500, width: 20, height: 20 }); };
    at(300);
    fireEvent.click(plus);
    const box = form().parentElement;
    expect(box.closest('.market-row')).toBeNull();
    expect(box.style).toMatchObject({ position: 'fixed', top: '324px', left: '280px' });
    at(260); fireEvent.scroll(document.body);
    expect(form().parentElement.style.top).toBe('284px');
    at(700); fireEvent.scroll(document.body); // no room below: above the button
    expect(form().parentElement.style).toMatchObject({ top: '', bottom: `${window.innerHeight - 700 + 4}px` });
    fireEvent.click(screen.getByText('No'));
    expect(toggle).not.toHaveBeenCalled(); // a click in the form does not open the market
  });
});
