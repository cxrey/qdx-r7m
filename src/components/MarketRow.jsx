import { useState, useCallback, useRef, useReducer, useEffect, useLayoutEffect, memo } from 'react';
import { createPortal } from 'react-dom';
import { usePortfolioContext } from '../contexts/PortfolioContext';
import { usePriceFlash } from '../hooks/usePriceFlash';
import { useExecutionStyle } from '../contexts/ExecutionContext';
import { RulesCell } from './ResolutionCard';
import { VolPriceCell } from './VolumeEfficiencyCard';
import { BaseRateCell } from './BaseRateCard';
import { SpreadCell } from './SpreadFrictionCard';
import { ConjunctionCell } from './ConjunctionCard';
import { FlowCell } from './TradeFlowPanel';
import { ROW_HEIGHT, CYAN, PINK, AMBER } from '../uiConfig';
import { formatVolume, formatPrice } from '../formatters';
import { FEE_DISPLAY_YELLOW_PCT, FEE_DISPLAY_RED_PCT } from '../scoringConfig';
import { marketYield, formatYield } from '../yieldUtils';
import { STALE_PRICE } from '../utils/quotePrice';

function EdgeBadge({ score, failures }) {
  let color = 'bg-red-900 text-red-300';
  if (score >= 70) color = 'bg-emerald-900 text-emerald-300';
  else if (score >= 40) color = 'bg-yellow-900 text-yellow-300';

  const hasFailures = failures && failures.length > 0;
  const title = hasFailures ? `Partial score — failed engines: ${failures.join(', ')}` : undefined;

  return (
    <span className={`inline-block px-2 py-0.5 rounded text-xs font-bold ${color}`} title={title}>
      {score}{hasFailures ? '*' : ''}
    </span>
  );
}


function FeeCell({ market }) {
  const { isMaker } = useExecutionStyle();
  if (market.feeFree) {
    return <span className="text-emerald-400 text-[9px] font-bold uppercase">Fee-Free</span>;
  }
  if (market.effectiveTakerFee == null || market.effectiveTakerFee === 0) {
    return <span className="text-gray-600 text-xs">&mdash;</span>;
  }
  if (isMaker && market.flb?.makerRebatePP > 0) {
    return <span className="text-emerald-400 text-xs">+{market.flb.makerRebatePP.toFixed(1)}pp</span>;
  }
  const pct = market.effectiveTakerFee * 100;
  let colorClass = 'text-emerald-400';
  if (pct > FEE_DISPLAY_RED_PCT) colorClass = 'text-red-400';
  else if (pct >= FEE_DISPLAY_YELLOW_PCT) colorClass = 'text-yellow-400';
  return <span className={`text-xs ${colorClass}`}>{pct.toFixed(2)}%</span>;
}

function YieldCell({ market }) {
  const y = marketYield(market);
  if (!y) return <span className="text-gray-600 text-xs">&mdash;</span>;
  const title = `${y.side} at ${(y.price * 100).toFixed(1)}c — buying at ~${(y.buyPrice * 100).toFixed(1)}c, `
    + `${(y.cost * 100).toFixed(2)}c with fee: `
    + `+${(y.simpleReturn * 100).toFixed(1)}% in ${y.days.toFixed(1)} days if ${y.side} wins — `
    + `about a ${((1 - y.price) * 100).toFixed(0)}% chance it doesn't, at this price.`;
  return <span className="text-xs text-gray-400" title={title}>{formatYield(y.annualized)}</span>;
}

function FLBEdgeCell({ flb }) {
  const { isMaker } = useExecutionStyle();
  if (!flb || flb.bestEdge == null) return <span className="text-gray-600 text-xs">--</span>;
  const netEdge = isMaker ? flb.netEdgeMaker : flb.netEdgeTaker;
  const edgePp = (netEdge ?? flb.bestEdgeAfterSpread) * 100;
  const rawPp = flb.bestEdge * 100;
  let colorClass = 'text-gray-500';
  if (edgePp > 3) colorClass = 'text-emerald-400';
  else if (edgePp > 1.5) colorClass = 'text-yellow-400';
  else if (edgePp <= 0) colorClass = 'text-red-400';

  if (flb.spreadKillsEdge && !isMaker) {
    return (
      <span className="text-gray-500 text-xs line-through" title="Spread eats edge">
        {rawPp.toFixed(1)}pp
      </span>
    );
  }

  return (
    <span className={`text-xs font-semibold ${colorClass}`}>
      {edgePp.toFixed(1)}pp
    </span>
  );
}

function ThetaCell({ theta }) {
  if (!theta || theta.bestTheta == null) return <span className="text-gray-600 text-xs">--</span>;
  const cents = Math.abs(theta.bestTheta) * 100;
  const sign = theta.bestTheta >= 0 ? '+' : '-';
  let color = '#4b5563';
  if (cents > 0.5) color = CYAN;
  else if (cents > 0.2) color = AMBER;
  else if (cents > 0.05) color = '#9ca3af';

  return (
    <span
      className="text-xs font-semibold"
      style={{ color }}
      title={`Time decay moves this market ~${cents.toFixed(2)} cents/day toward ${theta.bestSide === 'YES' ? 'Yes' : 'No'}`}
    >
      {sign}{cents.toFixed(1)}&cent;/d
    </span>
  );
}

function FLBSideCell({ flb }) {
  if (!flb || flb.recommendation === 'NO_EDGE' || flb.recommendation === 'SPREAD_EATS_EDGE') {
    return <span className="text-gray-600 text-xs">--</span>;
  }
  if (flb.bestSide === 'YES') {
    return <span className="text-xs font-semibold" style={{ color: CYAN }}>Buy Yes</span>;
  }
  if (flb.bestSide === 'NO') {
    return <span className="text-xs font-semibold" style={{ color: PINK }}>Buy No</span>;
  }
  return <span className="text-gray-600 text-xs">--</span>;
}

// ── Add to Portfolio Popover ──
// Rendered in <body>: the table places its rows with a CSS transform, which
// would make `position: fixed` relative to the row and put later rows on top.
function AddToPortfolioPopover({ market, onAdd, onClose, anchorRef }) {
  const [side, setSide] = useState('YES');
  const [shares, setShares] = useState('10');
  const [entryPrice, setEntryPrice] = useState(
    market.yesPrice != null ? (market.yesPrice * 100).toFixed(1) : ''
  );

  const handleSubmit = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onAdd({
      marketId: market.id,
      conditionId: market.conditionId,
      tokenId: side === 'YES' ? market.clobTokenIds?.[0] : market.clobTokenIds?.[1],
      side,
      size: parseFloat(shares) || 0,
      entryPrice: entryPrice ? parseFloat(entryPrice) / 100 : null,
      currentPrice: side === 'YES' ? market.yesPrice : market.noPrice,
      market,
    });
    onClose();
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
              setEntryPrice(market.yesPrice != null ? (market.yesPrice * 100).toFixed(1) : '');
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
              setEntryPrice(market.noPrice != null ? (market.noPrice * 100).toFixed(1) : '');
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
            step="0.1"
            value={entryPrice}
            onChange={(e) => setEntryPrice(e.target.value)}
            className="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-gray-100 focus:outline-none focus:border-emerald-500"
          />
        </div>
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
function PortfolioDot({ marketId, hasPortfolio, isMarketHeld, getHeldPosition }) {
  if (!hasPortfolio) return null;

  const isHeld = isMarketHeld(marketId);
  if (!isHeld) return null;

  const held = getHeldPosition(marketId);
  return (
    <span
      className="inline-block w-2 h-2 rounded-full shrink-0"
      style={{ background: CYAN }}
      title={`Held: ${held?.side || '?'} ${held?.size?.toFixed(1) || ''} shares`}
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
const MarketRow = memo(function MarketRow({ market, expanded, onToggle, detailWidth, highlighted, cachedSpread, openPanel, cachedFlow, filters, gridColumns, priceFlash }) {
  const { hasPortfolio, isMarketHeld, getHeldPosition, addManualPosition } = usePortfolioContext();
  // The market the add form was opened for. Rows are keyed by position, so a
  // re-sort can put another market in this row while the form is open.
  const [addFor, setAddFor] = useState(null);
  const addBtnRef = useRef(null);

  // Price flash animation via direct DOM class toggling (see usePriceFlash)
  const { yesCellRef: yesPriceCellRef, noCellRef: noPriceCellRef } = usePriceFlash(priceFlash);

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
    if (addManualPosition) {
      addManualPosition(pos);
    }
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
          <PortfolioDot marketId={market.id} hasPortfolio={hasPortfolio} isMarketHeld={isMarketHeld} getHeldPosition={getHeldPosition} />
          <a
            href={polymarketUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-gray-100 hover:text-[#00d4aa] transition-colors truncate"
            onClick={(e) => e.stopPropagation()}
          >
            {market.question}
          </a>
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
          className={market.yesPrice != null && market.yesPrice > 0.5 ? 'text-[#00d4aa]' : 'text-gray-400'}
        >
          {formatPrice(market.yesPrice)}
          {market.priceStale && <span className="ml-1 text-[9px] text-amber-400" title={STALE_PRICE}>old</span>}
        </div>
        <div
          ref={noPriceCellRef}
          className={market.noPrice != null && market.noPrice > 0.5 ? 'text-[#ff4d6a]' : 'text-gray-400'}
        >
          {formatPrice(market.noPrice)}
        </div>
        <div className="text-gray-400">{formatVolume(market.volume)}</div>
        <div className="text-gray-400">{formatVolume(market.volume24hr)}</div>
        <div className="text-gray-400">{market.daysLeft ?? '\u2014'}</div>
        <div><YieldCell market={market} /></div>
        <div className="truncate text-xs text-gray-500">{market.category || '\u2014'}</div>
        <div><EdgeBadge score={market.edgeScore} failures={market._engineFailures} /></div>
        <div>
          <FLBEdgeCell flb={market.flb} />
        </div>
        <div>
          <ThetaCell theta={market.theta} />
        </div>
        <div>
          <RulesCell resolution={market.resolutionAnalysis} />
        </div>
        <div>
          <VolPriceCell ve={market.volumeEfficiency} />
        </div>
        <div>
          <BaseRateCell baseRate={market.baseRate} />
        </div>
        <div>
          <SpreadCell market={market} cachedSpread={cachedSpread} />
        </div>
        <div>
          <FeeCell market={market} />
        </div>
        <div>
          <ConjunctionCell conjunction={market.conjunction} />
        </div>
        <div className="hidden md:block">
          <FLBSideCell flb={market.flb} />
        </div>
        <div className="hidden md:block">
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
  const prev = prevProps.market;
  const next = nextProps.market;
  if (prev === next) return true; // same object reference

  return (
    prev.yesPrice === next.yesPrice &&
    prev.noPrice === next.noPrice &&
    prev.priceStale === next.priceStale &&
    prev.edgeScore === next.edgeScore &&
    prev.volume === next.volume &&
    prev.volume24hr === next.volume24hr &&
    prev.daysLeft === next.daysLeft &&
    prev.category === next.category &&
    prev.question === next.question &&
    prev.flb?.bestEdge === next.flb?.bestEdge &&
    prev.flb?.bestSide === next.flb?.bestSide &&
    prev.theta?.bestTheta === next.theta?.bestTheta &&
    prev.resolutionAnalysis?.strictness?.score === next.resolutionAnalysis?.strictness?.score &&
    prev.volumeEfficiency?.priority === next.volumeEfficiency?.priority &&
    prev.baseRate?.absGapCents === next.baseRate?.absGapCents &&
    prev.conjunction?.type === next.conjunction?.type
  );
});

// Re-export for any consumers that imported ROW_HEIGHT_PX
export { ROW_HEIGHT as ROW_HEIGHT_PX };

export default MarketRow;
