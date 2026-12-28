// @vitest-environment jsdom
import { createElement as h } from 'react';
import { it, expect, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import FilterPanel from '../components/FilterPanel';
import { DEFAULT_FILTERS } from '../filterDefaults';
import { ExecutionProvider } from '../contexts/ExecutionContext';

afterEach(cleanup);

it('does not offer "FLB Opportunities Only": no market can match it (PRO-05), so it would empty the list', () => {
  render(h(ExecutionProvider, null, h(FilterPanel, { filters: DEFAULT_FILTERS, setFilters: () => {}, categories: ['Politics'], hasPortfolio: false })));
  expect(screen.getByText('Politics')).toBeTruthy();
  expect(screen.queryByText(/FLB Opportunities Only/)).toBeNull();
  expect(DEFAULT_FILTERS.flbOnly).toBe(false);
});
