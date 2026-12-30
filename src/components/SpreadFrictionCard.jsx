import { useState, useMemo } from 'react';
import {
  normalizeOrderBook,
  calculateSpread,
  simulateFill,
  calculateDepthMetrics,
} from '../SpreadFrictionEngine';
import { formatCents, formatPct, formatPrice, formatVolume } from '../formatters';
import { isWideQuote } from '../utils/quotePrice';

const ENTRY_SIZES = [25, 50, 100, 250, 500, 1000];
const CYAN = '#00d4aa';
const PINK = '#ff4d6a';

/** Compact cell for the table column: of the same two offers that the prices beside it are made of. */
export function SpreadCell({ market }) {
  if (market.closed || market.spread == null) return <span title="There is no bid, no offer, or neither">&mdash;</span>;
  return <span title={`Best offer ${formatPrice(market.bestAsk)} minus best bid ${formatPrice(market.bestBid)}`}>{formatPrice(market.spread)}</span>;
}

/**
 * Bid, offer, depth and fills for the expanded detail panel.
 * `bookData`: the order book of the YES token.
 */
export default function SpreadFrictionCard({ bookData }) {
  const [selectedSize, setSelectedSize] = useState(100);

  // Normalize once — all downstream functions accept pre-normalized data
  const normalizedBook = useMemo(() => normalizeOrderBook(bookData), [bookData]);

  const spreadData = useMemo(() => calculateSpread(normalizedBook), [normalizedBook]);
  const depthMetrics = useMemo(() => calculateDepthMetrics(normalizedBook), [normalizedBook]);

  // Between offers far apart the middle is no price, and nothing to measure a cost from
  const hasMiddle = spreadData != null && !isWideQuote(spreadData.bestBid, spreadData.bestAsk);

  const yesFill = useMemo(
    () => simulateFill(normalizedBook, 'BUY_YES', selectedSize),
    [normalizedBook, selectedSize]
  );
  const noFill = useMemo(
    () => simulateFill(normalizedBook, 'BUY_NO', selectedSize),
    [normalizedBook, selectedSize]
  );

  return (
    <div className="rounded-lg border border-[#1f2937] p-4" style={{ background: '#111827' }}>
      <div className="text-xs font-semibold text-gray-400 uppercase mb-3">Spread &amp; Order Book Costs</div>
      {!spreadData ? (
        <div className="text-xs text-gray-500">
          {bookData ? 'The order book has no bid below an offer.' : 'No order book is loaded.'}
        </div>
      ) : (
        <>
          {/* Spread basics, for Yes */}
          <div className="grid grid-cols-4 gap-3 mb-4">
            <Figure label="Best Yes bid" value={formatCents(spreadData.bestBid)} />
            <Figure label="Best Yes offer" value={formatCents(spreadData.bestAsk)} />
            <Figure label="Spread" value={formatCents(spreadData.absoluteSpread)} />
            <Figure label="Midpoint" value={hasMiddle ? formatCents(spreadData.midpoint) : '\u2014'} title={hasMiddle ? undefined : 'The best bid and offer are more than 10¢ apart, so their middle is no price.'} />
          </div>

          {depthMetrics && (
            <div className="grid grid-cols-3 gap-3 mb-4 pb-3 border-b border-[#1f2937]">
              <Figure label="Bids within 5¢ of the best" value={formatVolume(depthMetrics.bidDepthAt5c)} />
              <Figure label="Offers within 5¢ of the best" value={formatVolume(depthMetrics.askDepthAt5c)} />
              <Figure label="Bids’ share of those" value={`${(depthMetrics.depthImbalance * 100).toFixed(0)}%`} />
            </div>
          )}

          {/* Fill simulation */}
          <div className="flex items-center justify-between mb-2">
            <div className="text-[10px] text-gray-500 uppercase">What an order would fill at, before fees</div>
            <div className="flex gap-1">
              {ENTRY_SIZES.map((size) => (
                <button
                  key={size}
                  onClick={() => setSelectedSize(size)}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                    selectedSize === size
                      ? 'bg-[#1f2937] text-white'
                      : 'text-gray-500 hover:text-gray-300'
                  }`}
                >
                  ${size}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FillResult label="Buy Yes" fill={yesFill} color={CYAN} hasMiddle={hasMiddle} />
            <FillResult label="Buy No" fill={noFill} color={PINK} hasMiddle={hasMiddle} />
          </div>
        </>
      )}
    </div>
  );
}

function Figure({ label, value, title }) {
  return (
    <div title={title}>
      <div className="text-[10px] text-gray-500 uppercase">{label}</div>
      <div className="text-sm font-semibold text-gray-300">{value}</div>
    </div>
  );
}

function FillResult({ label, fill, color, hasMiddle }) {
  if (!fill) {
    return (
      <div className="rounded border border-[#1f2937] p-2">
        <div className="text-[10px] font-semibold mb-1" style={{ color }}>{label}</div>
        <div className="text-xs text-gray-600">No data</div>
      </div>
    );
  }

  return (
    <div className="rounded border border-[#1f2937] p-2">
      <div className="text-[10px] font-semibold mb-1.5" style={{ color }}>{label}</div>
      <div className="space-y-1 text-xs">
        <div className="flex justify-between">
          <span className="text-gray-500">Avg fill</span>
          <span className="text-gray-200">{formatCents(fill.averageFillPrice)}</span>
        </div>
        {hasMiddle && (
          <div className="flex justify-between">
            <span className="text-gray-500">Above the midpoint</span>
            <span className="text-gray-400">{formatCents(fill.spreadCost)} ({formatPct(fill.frictionPct)})</span>
          </div>
        )}
        <div className="flex justify-between">
          <span className="text-gray-500">Above the best offer</span>
          <span className="text-gray-400">{formatCents(fill.slippage)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-500">Shares</span>
          <span className="text-gray-400">{fill.totalShares.toFixed(1)}</span>
        </div>
        {fill.bookExhausted && (
          <div className="text-[10px] text-amber-400 mt-1">
            Larger than everything on offer: ${fill.unfilled.toFixed(0)} unfilled
          </div>
        )}
      </div>
    </div>
  );
}
