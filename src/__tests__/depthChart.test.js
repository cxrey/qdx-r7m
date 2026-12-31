// @vitest-environment jsdom
/** The depth chart shows a new order book at the same moment as the table below it, so it must not move there slowly. */
import { createElement as h } from 'react';
import { it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

const drawn = vi.hoisted(() => ({ data: null, areas: [] }));
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }) => children,
  AreaChart: ({ data, children }) => { drawn.data = data; drawn.areas = []; return children; },
  Area: (props) => { drawn.areas.push(props); return null; },
  XAxis: () => null, YAxis: () => null, CartesianGrid: () => null, Tooltip: () => null,
}));

import DepthChart from '../components/DepthChart';

it('is not animated, and has the new book as soon as it gets it', () => {
  const book = (size) => ({ bids: [{ price: 0.4, size }], asks: [{ price: 0.42, size }] });
  const { rerender } = render(h(DepthChart, book(100)));
  expect(drawn.data.map((d) => d.bidDepth ?? d.askDepth)).toEqual([100, 100]);
  rerender(h(DepthChart, book(50)));
  expect(drawn.data.map((d) => d.bidDepth ?? d.askDepth)).toEqual([50, 50]);
  expect(drawn.areas.map((a) => a.isAnimationActive)).toEqual([false, false]);
});
