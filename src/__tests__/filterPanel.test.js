// @vitest-environment jsdom
import { createElement as h, useEffect, useState } from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent, screen } from '@testing-library/react';
import FilterPanel from '../components/FilterPanel';
import { DEFAULT_FILTERS, DAYS_FILTER_MAX, VOLUME_FILTER_MAX } from '../filterDefaults';
import { filterAndSort } from '../utils/filterAndSort';

afterEach(cleanup);

it('does not offer "FLB Opportunities Only": the price correction is for research only', () => {
  render(h(FilterPanel, { filters: DEFAULT_FILTERS, setFilters: () => {}, categories: ['Politics'], hasPortfolio: false }));
  expect(screen.getByText('Politics')).toBeTruthy();
  expect(screen.queryByText(/FLB Opportunities Only/)).toBeNull();
  expect(DEFAULT_FILTERS).not.toHaveProperty('flbOnly');
});

describe('the top of the volume and days-left sliders means no upper limit', () => {
  const DAY = 86_400_000;
  const market = (id, over) => ({ id, question: id, volume: 1e6, yesPrice: 0.5, noPrice: 0.5, endDateIso: new Date(Date.now() + 10 * DAY).toISOString(), categories: [], ...over });
  const markets = [market('huge', { volume: VOLUME_FILTER_MAX * 20 }), market('far', { endDateIso: new Date(Date.now() + 9_000 * DAY).toISOString() }), market('usual')];
  const now = { filters: DEFAULT_FILTERS };
  function Panel() {
    const [filters, setFilters] = useState(DEFAULT_FILTERS);
    useEffect(() => { now.filters = filters; }, [filters]);
    return h(FilterPanel, { filters, setFilters, categories: [], hasPortfolio: false });
  }
  const slider = (label) => {
    const part = screen.getByText(label, { selector: 'label' }).closest('.mb-4') ?? screen.getByText(label, { selector: 'label' }).parentElement.parentElement;
    const [, top] = part.querySelectorAll('input[type="range"]');
    const [, box] = part.querySelectorAll('input[type="text"]');
    return { top, box, move: (value) => { fireEvent.change(top, { target: { value: String(value) } }); fireEvent.mouseUp(top); }, write: (text) => { fireEvent.focus(box); fireEvent.change(box, { target: { value: text } }); fireEvent.blur(box); } };
  };
  const shown = () => filterAndSort({ markets, filters: now.filters, lookupState: { isLookupActive: false, fetchedMarkets: [], foundInLoadedId: null }, portfolio: {} }).map((m) => m.id).sort();

  it.each([['Volume', '$50.0M+', 'huge', '$2.0M'], ['Days Left', '365+', 'far', '30']])('%s says %s there, hides nothing, and hides again below it', (label, atTop, id, lower) => {
    render(h(Panel));
    expect(slider(label).box.value).toBe(atTop);
    expect(shown()).toEqual(['far', 'huge', 'usual']);

    slider(label).write(lower);
    expect(slider(label).box.value).not.toContain('+');
    expect(shown()).not.toContain(id);

    slider(label).move(slider(label).top.max); // back to the top with the thumb
    expect(slider(label).box.value).toBe(atTop);
    expect(shown()).toEqual(['far', 'huge', 'usual']);

    slider(label).write(lower);
    slider(label).write(label === 'Volume' ? '$900M' : '4000'); // or by writing more than the top
    expect(slider(label).box.value).toBe(atTop);
    expect(shown()).toEqual(['far', 'huge', 'usual']);
  });

  it('the top is where the slider ends', () => {
    expect([VOLUME_FILTER_MAX, DAYS_FILTER_MAX]).toEqual([50_000_000, 365]);
  });
});
