import { useState, useCallback, useRef, useReducer, useEffect, useLayoutEffect, memo } from 'react';
import { createPortal } from 'react-dom';
import { usePortfolioContext } from '../contexts/PortfolioContext';
import { usePriceFlash } from '../hooks/usePriceFlash';
import { SpreadCell } from './SpreadFrictionCard';
import { FlowCell } from './TradeFlowPanel';
import { ROW_HEIGHT, CYAN, PINK } from '../uiConfig';
import { formatVolume, formatPrice } from '../formatters';
import { feeCents } from '../feeCalculator';
import { sideLabel } from '../estimates';
import { STALE_PRICE } from '../utils/quotePrice';
import { daysLeftText, endDateText, END_PASSED } from '../utils/daysLeft';

function FeeCell({ market }) {
  const cents = feeCents(market.yesPrice, market.feeParams);
  if (cents == null) return <span title="Polymarket did not say what this market charges, or it has no price">&mdash;</span>;
  if (cents === 0) return <span>0&cent;</span>;
  return <span title={`Taker fee per share when buying at ${formatPrice(market.yesPrice)}`}>{cents.toFixed(2)}&cent;</span>;
}

/** A share price for the entry box, in cents: exact on markets with ticks of 0.01c too. */
const inCents = (price) => (price == null ? '' : String(Number((price * 100).toFixed(4))).replace(/^\d+$/, '$&.0'));

// ── Add to Portfolio Popover ──
// Rendered in <body>: the table places its rows with a CSS transform, which
// would make `position: fixed` relative to the row and put later rows on top.
function AddToPortfolioPopover({ market, onAdd, onClose, anchorRef }) {
  const [side, setSide] = useState('YES');
  const [shares, setShares] = useState('10');
  const [entryPrice, setEntryPrice] = useState(inCents(market.yesPrice));
  const [error, setError] = useState(null);

  const handleSubmit = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const size = parseFloat(shares);
    const cents = entryPrice === '' ? null : parseFloat(entryPrice);
    if (!(size > 0)) { setError('Enter how many shares you hold.'); return; }
    if (cents != null && !(cents >= 0 && cents <= 100)) { setError('Enter a price from 0 to 100 cents, or leave it empty.'); return; }
    const added = onAdd({
      marketId: market.id,
      conditionId: market.conditionId,
      tokenId: side === 'YES' ? market.clobTokenIds?.[0] : market.clobTokenIds?.[1],
      side,
      size,
      entryPrice: cents == null ? null : cents / 100,
      currentPrice: side === 'YES' ? market.yesPrice : market.noPrice,
      market,
    });
    if (added === false) setError('Not saved: this browser refused to store the position. Its storage may be full or turned off.');
    else onClose();
  };

  // Stay next to the "+" while the table scrolls or the window changes size
  const [, reposition] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
    };
  }, []);

  const rect = anchorRef?.current?.getBoundingClientRect();
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  // In the lower half of the window the form opens upwards, so it always fits
  const vertical = rect && rect.bottom > window.innerHeight / 2
    ? { bottom: window.innerHeight - rect.top + 4 }
    : { top: rect?.bottom + 4 };
  const fixedStyle = rect
    ? { position: 'fixed', ...vertical, left: Math.min(Math.max(8, rect.right - 220), vw - 228), zIndex: 9999 }
    : { position: 'fixed', top: 100, right: 20, zIndex: 9999 };

  return createPortal(
    <div
      className="rounded-lg border border-gray-700 p-3 shadow-xl"
      style={{ ...fixedStyle, background: '#1a1f2e', width: 220 }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="text-xs text-gray-400 font-semibold">Add to Portfolio</div>
      <div className="text-xs text-gray-200 mb-2 truncate" title={market.question}>{market.question}</div>
      <form onSubmit={handleSubmit} className="space-y-2">
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => {
              setSide('YES');
              setEntryPrice(inCents(market.yesPrice));
            }}
            className={`flex-1 px-2 py-1 rounded text-xs font-semibold transition-colors ${
              side === 'YES' ? 'border text-white' : 'text-gray-500 border border-transparent'
            }`}
            style={side === 'YES' ? { borderColor: CYAN, background: 'rgba(0,212,170,0.1)', color: CYAN } : {}}
          >
            Yes
          </button>
          <button
            type="button"
            onClick={() => {
              setSide('NO');
              setEntryPrice(inCents(market.noPrice));
            }}
            className={`flex-1 px-2 py-1 rounded text-xs font-semibold transition-colors ${
              side === 'NO' ? 'border text-white' : 'text-gray-500 border border-transparent'
            }`}
            style={side === 'NO' ? { borderColor: PINK, background: 'rgba(255,77,106,0.1)', color: PINK } : {}}
          >
            No
          </button>
        </div>
        <div>
          <label className="text-[10px] text-gray-500">Shares</label>
          <input
            type="number"
            min="0"
            step="1"
            value={shares}
            onChange={(e) => setShares(e.target.value)}
            className="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-gray-100 focus:outline-none focus:border-emerald-500"
          />
        </div>
        <div>
          <label className="text-[10px] text-gray-500">Entry Price (cents)</label>
          <input
            type="number"
            min="0"
            max="100"
            step="any"
            value={entryPrice}
            onChange={(e) => setEntryPrice(e.target.value)}
            className="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-gray-100 focus:outline-none focus:border-emerald-500"
          />
        </div>
        {error && <div className="text-[10px] text-amber-400">{error}</div>}
        <div className="flex gap-2">
          <button
            type="submit"
            className="flex-1 px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white transition-colors"
          >
            Add
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 text-xs text-gray-300 transition-colors"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

// ── Portfolio indicator dot ──
function PortfolioDot({ market, heldShares }) {
  const { yes, no } = heldShares(market);
  const held = [[yes, 'YES'], [no, 'NO']].filter(([shares]) => shares > 0)
    .map(([shares, side]) => `${shares.toFixed(1)} ${sideLabel(market, side)} shares`).join(' and ');
  return (
    <span
      className="inline-block w-2 h-2 rounded-full shrink-0"
      style={{ background: CYAN }}
      title={`You hold ${held}`}
    />
  );
}

// ── Place for the open market's panel ──
// ResultsTable renders the panel into `openPanel.node`; the row that holds the
// market shows that node. When the market moves to another row the node moves
// along, with everything entered in it. The browser drops the cursor from a
// node that moves, so it is put back. `rowRect`: where the row was on screen.
function OpenPanelSlot({ openPanel }) {
  const slotRef = useRef(null);
  useLayoutEffect(() => {
    const slot = slotRef.current;
    slot.appendChild(openPanel.node);
    if (document.activeElement === document.body) openPanel.focused?.focus({ preventScroll: true });
    return () => {
      openPanel.focused = openPanel.node.contains(document.activeElement) ? document.activeElement : null;
      openPanel.rowRect = slot.closest('.market-row').getBoundingClientRect();
    };
  }, [openPanel]);
  return <div ref={slotRef} />;
}

// ── MarketRow with React.memo ──
const SHOWN = ['id', 'question', 'eventTitle', 'slug', 'yesPrice', 'noPrice', 'priceStale', 'volume', 'volume24hr', 'endDateIso', 'spread', 'bestBid', 'bestAsk', 'conditionId'];
const SHOWN_OBJECTS = ['categories', 'feeParams', 'outcomes', 'clobTokenIds'];

const MarketRow = memo(function MarketRow({ market, expanded, onToggle, detailWidth, highlighted, cachedSpread, openPanel, cachedFlow, filters, showEvent, gridColumns, priceFlash, days = daysLeftText(market) }) {
  const { hasPortfolio, isMarketHeld, heldShares, addManualPosition } = usePortfolioContext();
  // The market the add form was opened for. Rows are keyed by position, so a
  // re-sort can put another market in this row while the form is open.
  const [addFor, setAddFor] = useState(null);
  const addBtnRef = useRef(null);

  // Price flash animation via direct DOM class toggling (see usePriceFlash)
  const { yesCellRef: yesPriceCellRef, noCellRef: noPriceCellRef } = usePriceFlash(priceFlash, market.id);

  const categories = (market.categories ?? []).join(', ');
  const polymarketUrl = market.slug
    ? `https://polymarket.com/event/${encodeURIComponent(market.slug)}`
    : `https://polymarket.com`;

  const isHeld = hasPortfolio && isMarketHeld(market.id);
  const showHighlightHeld = filters?.highlightHeld !== false && isHeld;

  const rowStyle = {};
  if (highlighted) {
    rowStyle.borderLeft = `3px solid ${CYAN}`;
  } else if (showHighlightHeld) {
    rowStyle.borderLeft = '3px solid rgba(0, 212, 170, 0.4)';
  }

  const handleAddToPortfolio = useCallback((pos) => {
    return addManualPosition?.(pos);
  }, [addManualPosition]);

  return (
    <div className="border-b border-gray-800 market-row" style={rowStyle}>
      <div
        className={`grid gap-2 px-3 cursor-pointer items-center text-sm transition-colors ${
          expanded ? 'bg-gray-800/70' : 'hover:bg-gray-800/50'
        }`}
        style={{ gridTemplateColumns: gridColumns, height: ROW_HEIGHT, overflow: 'hidden' }}
        onClick={onToggle}
      >
        <div className="truncate pr-2 flex items-center gap-1.5 whitespace-nowrap overflow-hidden">
          {isHeld && <PortfolioDot market={market} heldShares={heldShares} />}
          <div className="min-w-0">
            <a
              href={polymarketUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="block text-gray-100 hover:text-[#00d4aa] transition-colors truncate"
              onClick={(e) => e.stopPropagation()}
            >
              {market.question}
            </a>
            {showEvent && market.eventTitle && market.eventTitle !== market.question && (
              <div className="text-[11px] leading-tight text-gray-500 truncate" title={market.eventTitle}>{market.eventTitle}</div>
            )}
          </div>
          <div className="shrink-0">
            <button
              ref={addBtnRef}
              onClick={(e) => { e.stopPropagation(); setAddFor(addFor?.id === market.id ? null : market); }}
              className="w-5 h-5 flex items-center justify-center rounded text-gray-600 hover:text-emerald-400 hover:bg-gray-700/50 transition-colors text-xs"
              title="Add to portfolio"
            >
              +
            </button>
            {addFor && (
              <AddToPortfolioPopover
                key={addFor.id}
                market={addFor.id === market.id ? market : addFor}
                onAdd={handleAddToPortfolio}
                onClose={() => setAddFor(null)}
                anchorRef={addBtnRef}
              />
            )}
          </div>
        </div>
        <div
          ref={yesPriceCellRef}
          className="text-gray-300"
          title={sideLabel(market, 'YES')}
        >
          {formatPrice(market.yesPrice)}
          {market.priceStale && <span className="ml-1 text-[9px] text-amber-400" title={STALE_PRICE}>old</span>}
        </div>
        <div
          ref={noPriceCellRef}
          className="text-gray-300"
          title={sideLabel(market, 'NO')}
        >
          {formatPrice(market.noPrice)}
        </div>
        <div className="text-gray-400">{formatVolume(market.volume)}</div>
        <div className="text-gray-400">{formatVolume(market.volume24hr)}</div>
        <div className="text-gray-400" title={market.endDateIso ? `Scheduled end: ${endDateText(market)}${days === END_PASSED ? ', which has passed' : ''}` : undefined}>
          {days}
        </div>
        <div className="truncate text-xs text-gray-500" title={categories}>{categories || '\u2014'}</div>
        <div className="text-xs text-gray-400"><SpreadCell market={market} cachedSpread={cachedSpread} /></div>
        <div className="text-xs text-gray-400"><FeeCell market={market} /></div>
        <div className="hidden md:block text-xs text-gray-400">
          <FlowCell flowData={cachedFlow} />
        </div>
      </div>

      {expanded && (
        <div className="sticky left-0" style={{ width: detailWidth || '100%' }}>
          <OpenPanelSlot openPanel={openPanel} />
        </div>
      )}
    </div>
  );
}, (prevProps, nextProps) => {
  // Custom comparator: return true if props are EQUAL (skip re-render)
  if (prevProps.expanded !== nextProps.expanded) return false;
  if (prevProps.highlighted !== nextProps.highlighted) return false;
  if (prevProps.cachedSpread !== nextProps.cachedSpread) return false;
  if (prevProps.cachedFlow !== nextProps.cachedFlow) return false;
  if (prevProps.priceFlash !== nextProps.priceFlash) return false;
  // Portfolio comes from context now — useContext bypasses memo when context changes.
  if (prevProps.filters?.highlightHeld !== nextProps.filters?.highlightHeld) return false;
  if (prevProps.days !== nextProps.days) return false;
  if (prevProps.showEvent !== nextProps.showEvent) return false;
  const prev = prevProps.market;
  const next = nextProps.market;
  // Everything the row shows, links to or saves. Lists and fees are new objects after a refresh.
  return prev === next || (SHOWN.every((key) => prev[key] === next[key])
    && SHOWN_OBJECTS.every((key) => prev[key] === next[key] || JSON.stringify(prev[key]) === JSON.stringify(next[key])));
});

// Re-export for any consumers that imported ROW_HEIGHT_PX
export { ROW_HEIGHT as ROW_HEIGHT_PX };

export default MarketRow;
