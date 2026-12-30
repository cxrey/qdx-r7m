/**
 * PortfolioDashboard — what you hold: wallet connection, totals, the positions
 * table and the decision journal.
 */
import { useState, useCallback, useMemo } from 'react';
import MarketStatus from './MarketStatus';
import { factOf } from '../marketFacts';
import { useNow } from '../hooks/useNow';
import { positionPriceText } from '../utils/dataStatus';
import CalibrationTracker from './CalibrationTracker';
import { formatPrice } from '../formatters';
import { priceNow } from '../priceMemory';
import { daysLeftText } from '../utils/daysLeft';
import { sideLabel } from '../estimates';
import { wonText } from '../messageText';
import { unreadablePositions, WALLET_KEY } from '../PortfolioEngine';
import NotSaved from './NotSaved';

const VALID_ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const NONE = '\u2014';

function formatValue(v) {
  const size = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (size >= 999_950) return `${sign}$${(size / 1_000_000).toFixed(1)}M`;
  if (size >= 999.995) return `${sign}$${(size / 1_000).toFixed(1)}K`;
  return `${sign}$${size.toFixed(2)}`;
}
const formatChange = (v) => `${v >= 0 ? '+' : ''}${formatValue(v)}`;

/** Gain or loss in % of the entry price; null when either price is missing. */
function pnlPct(pos) {
  if (pos.priceUnavailable || !(pos.entryPrice > 0)) return null;
  return ((pos.currentPrice - pos.entryPrice) / pos.entryPrice) * 100;
}
const pnl = (pos) => (pos.priceUnavailable || pos.entryPrice == null ? null : pos.unrealizedPnl);
// Positions saved by earlier versions hold their market with a single category
const categoryText = (market) => (market?.categories ?? [market?.category]).filter(Boolean).join(', ');
const endTime = (market) => Date.parse(market?.endDateIso) || null;
const colorOf = (v) => (v > 0 ? 'text-emerald-400' : v < 0 ? 'text-red-400' : 'text-gray-300');

const byNumber = (get, order = -1) => (a, b) => {
  const [x, y] = [get(a), get(b)];
  if (x == null || y == null) return (x == null) - (y == null); // unknown values last
  return order * (x - y);
};
const SORT_OPTIONS = [
  { value: 'value', label: 'Value', compare: byNumber((p) => p.currentValue) },
  { value: 'pnl', label: 'P&L', compare: byNumber(pnl) },
  { value: 'pnlPct', label: 'P&L %', compare: byNumber(pnlPct) },
  { value: 'daysLeft', label: 'Days left', compare: byNumber((p) => endTime(p.market), 1) },
  { value: 'category', label: 'Category', compare: (a, b) => categoryText(a.market).localeCompare(categoryText(b.market)) },
];

// ── Wallet Connection Panel ──
function WalletConnect({ walletAddress, connectWallet, disconnectWallet, error }) {
  const [inputAddress, setInputAddress] = useState('');
  const [inputError, setInputError] = useState('');

  const handleConnect = useCallback(() => {
    const addr = inputAddress.trim();
    if (!VALID_ADDRESS.test(addr)) {
      setInputError('Invalid Ethereum/Polygon address. Must be 0x followed by 40 hex characters.');
      return;
    }
    setInputError('');
    connectWallet(addr);
    setInputAddress('');
  }, [inputAddress, connectWallet]);

  if (walletAddress) {
    return (
      <div className="flex items-center gap-3 text-sm">
        <span className="text-gray-400">Connected:</span>
        <span className="font-mono text-xs text-gray-300">{walletAddress.slice(0, 6)}...{walletAddress.slice(-4)}</span>
        <button onClick={disconnectWallet} className="text-xs text-red-400 hover:text-red-300 underline">
          Disconnect
        </button>
        <button onClick={() => { disconnectWallet(); }} className="text-xs text-gray-500 hover:text-gray-300 underline">
          Change wallet
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-[#1f2937] p-6" style={{ background: '#111827' }}>
      <div className="text-sm text-gray-300 mb-3">
        Enter your Polymarket wallet address to see your positions
      </div>
      <div className="flex gap-2 mb-2">
        <input
          type="text"
          placeholder="0x..."
          value={inputAddress}
          onChange={(e) => { setInputAddress(e.target.value); setInputError(''); }}
          onKeyDown={(e) => { if (e.key === 'Enter') handleConnect(); }}
          className="flex-1 bg-gray-800 border border-gray-700 rounded px-3 py-2 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-emerald-500 font-mono"
        />
        <button
          onClick={handleConnect}
          className="px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-500 text-sm font-medium text-white transition-colors"
        >
          Load Portfolio
        </button>
      </div>
      {inputError && <div className="text-xs text-red-400 mb-2">{inputError}</div>}
      {error && <div className="text-xs text-amber-400 mb-2">{error}</div>}
      <div className="text-xs text-gray-500 mb-3">
        The address is stored in this browser and sent only to Polymarket, to read its positions. No private keys or signing are needed.
      </div>
      <div className="text-xs text-gray-600">
        Or add positions manually from the scanner using the + button on market rows.
      </div>
    </div>
  );
}

// ── Summary Bar ──
function SummaryBar({ summary }) {
  const { totalPositions, totalValue, yesValue, noValue, totalPnl, withPnl, inProfit, largestPosition } = summary;
  const unpriced = summary.unpriced.length;
  const nonePriced = unpriced === totalPositions;
  const excluded = unpriced > 0 ? `excludes ${unpriced} without a reliable price` : undefined;
  const noEntry = totalPositions - unpriced - withPnl;
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
      <StatCard label="Total Positions" value={totalPositions} />
      <StatCard label="Total Value" value={nonePriced ? NONE : formatValue(totalValue)} subtitle={excluded} />
      <StatCard label="Value by side" value={nonePriced ? NONE : `Yes ${formatValue(yesValue)}`} subtitle={nonePriced ? undefined : `No ${formatValue(noValue)}`} />
      <StatCard
        label="Total P&L"
        value={withPnl === 0 ? NONE : formatChange(totalPnl)}
        subtitle={[excluded, noEntry > 0 && `${excluded ? 'and' : 'excludes'} ${noEntry} without an entry price`].filter(Boolean).join(' ') || undefined}
        className={withPnl === 0 ? undefined : colorOf(totalPnl)}
      />
      <StatCard label="In profit now" value={`${inProfit} of ${withPnl}`} subtitle={`positions, at current prices${unpriced > 0 ? `. ${excluded}` : ''}`} />
      <StatCard label="Largest Position" value={largestPosition ? formatValue(largestPosition.currentValue) : NONE} subtitle={largestPosition?.market.question} />
    </div>
  );
}

function StatCard({ label, value, subtitle, className = 'text-gray-200' }) {
  return (
    <div className="rounded-lg border border-[#1f2937] p-3" style={{ background: '#111827' }}>
      <div className="text-[10px] text-gray-500 uppercase tracking-wider">{label}</div>
      <div className={`text-lg font-bold mt-0.5 ${className}`}>{value}</div>
      {subtitle && <div className="text-[10px] text-gray-500 truncate" title={subtitle}>{subtitle}</div>}
    </div>
  );
}

// ── Positions Table ──
/** In place of price, profit and value: where the price of a share can be, as far as the offers say. */
function NoPrice({ pos: { quoted, market, side } }) {
  if (!quoted || !side) return <div className="col-span-4 text-amber-400" title="Polymarket has not said what is offered in this market, so the app has no price for it.">price unavailable</div>;
  const { range, hover } = priceNow(market, side);
  return <div className="col-span-4 text-gray-300" title={hover}>{range} <span className="text-gray-500">{/\d/.test(range) ? 'a share, ' : ''}not in the totals</span></div>;
}

/** Row 19: how a settled holding in the wallet turned out, while it is worth something there. */
function notCollectedText({ source, resolved, side, currentPrice, currentValue, market }) {
  const settled = resolved || market.result;
  if (source !== 'wallet' || !settled || !(currentValue > 0)) return null;
  const how = currentPrice === 1 && side ? `Resolved: ${wonText(market, side)}.` : currentPrice === 0.5 ? 'Resolved with no winner.' : 'Resolved.';
  return `${how} Not collected yet on Polymarket.`;
}

const NO_FACTS = {};
const COLUMNS = 'grid grid-cols-[1fr_60px_60px_60px_70px_70px_60px_70px_90px_50px_60px] gap-1 px-3';

function PositionRow({ pos, onRemove, note, fact, oldPrice }) {
  const { market } = pos;
  const change = pnl(pos);
  const pct = pnlPct(pos);
  const side = pos.side ? sideLabel(market, pos.side) : 'not known';
  const notCollected = notCollectedText(pos);
  return (
    <div className="py-2 text-xs border-b border-gray-800/50">
    <div className={`${COLUMNS} items-center`}>
      <div className="truncate text-gray-200 pr-1" title={market.question}>
        {market.question}
        {pos.source === 'manual' && <span className="ml-1 text-[9px] text-gray-600 bg-gray-800 px-1 rounded">Manual</span>}
      </div>
      <div className="text-gray-300 truncate" title={side}>{side}</div>
      <div className="text-gray-400">{pos.size?.toFixed(1) ?? NONE}</div>
      <div className="text-gray-400">{formatPrice(pos.entryPrice)}</div>
      {note ? <div className="col-span-4 text-gray-400">{note}</div> : pos.priceUnavailable ? (
        <NoPrice pos={pos} />
      ) : (
        <>
          <div className="text-gray-300">
            {formatPrice(pos.currentPrice)}
          </div>
          <div className={colorOf(change)}>{change == null ? NONE : formatChange(change)}</div>
          <div className={colorOf(pct)}>{pct == null ? NONE : `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`}</div>
          <div className="text-gray-300">{formatValue(pos.currentValue)}</div>
        </>
      )}
      <div className="text-gray-500 truncate text-[10px]" title={categoryText(market)}>{categoryText(market) || NONE}</div>
      <div className="text-gray-400">{daysLeftText(market)}</div>
      <div>
        {pos.stored && (
          <button onClick={() => onRemove(pos)} className="text-[10px] text-gray-500 hover:text-red-300 underline" title={`Remove your entry for "${market.question}"`}>
            Remove
          </button>
        )}
      </div>
    </div>
    <MarketStatus fact={fact} className="px-3 pt-0.5" />
    {notCollected && <div data-not-collected className="px-3 pt-0.5 text-[11px] text-emerald-300">{notCollected}</div>}
    {oldPrice && <div data-old-price className="px-3 pt-0.5 text-[11px] text-gray-400">{oldPrice}</div>}
    </div>
  );
}

function PositionsTable({ positions, countedInWallet, onRemove, facts, oldPrice }) {
  const [sortBy, setSortBy] = useState('value');
  const sorted = [...positions].sort(SORT_OPTIONS.find((o) => o.value === sortBy).compare);

  return (
    <div className="rounded-lg border border-[#1f2937] overflow-x-auto" style={{ background: '#111827' }}>
      <div className="min-w-[900px]">
        <div className={`${COLUMNS} py-2 bg-gray-900 border-b border-gray-700 text-[10px] font-semibold text-gray-400 uppercase tracking-wider`}>
          <div>Market</div>
          <div>Side</div>
          <div>Shares</div>
          <div>Entry</div>
          <div>Current</div>
          <div>P&L</div>
          <div>P&L %</div>
          <div>Value</div>
          <div>Category</div>
          <div>Days</div>
          <div />
        </div>

        <div className="flex items-center gap-2 px-3 py-1.5 bg-gray-900/50 border-b border-gray-800 text-xs">
          <span className="text-gray-500">Sort:</span>
          {SORT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setSortBy(opt.value)}
              className={`px-2 py-0.5 rounded text-xs transition-colors ${sortBy === opt.value ? 'bg-gray-700 text-gray-200' : 'text-gray-500 hover:text-gray-300'}`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="max-h-[400px] overflow-y-auto">
          {sorted.map((pos, i) => <PositionRow key={i} pos={pos} onRemove={onRemove} fact={factOf(facts, pos.market)} oldPrice={oldPrice(pos)} />)}
          {countedInWallet.map((pos, i) => (
            <PositionRow key={`wallet-${i}`} pos={pos} onRemove={onRemove} note="also in your wallet, not counted again" />
          ))}
        </div>
      </div>
    </div>
  );
}

const UNREADABLE = { all: 'Your positions', some: 'Some of your positions', earlier: 'Some positions that you had entered earlier' };

const short = (address) => `${address.slice(0, 4)}…${address.slice(-2)}`;
/** Row 35. `other`: see usePortfolio. */
function OtherWallet({ here, other, onSwitch }) {
  if (other === undefined) return null;
  const [said, action] = other == null
    ? [`Another tab has disconnected the wallet. This tab still shows ${short(here)}.`, 'Disconnect here too']
    : here == null
      ? [`Another tab now uses the wallet ${short(other)}.`, 'Use it here too']
      : [`Another tab now uses a different wallet. This tab still shows ${short(here)}.`, 'Switch'];
  return (
    <div role="status" data-other-wallet className="text-xs text-amber-300">
      {said} <button onClick={() => onSwitch(other)} className="underline hover:text-white">{action}</button>
    </div>
  );
}

// ── Main Dashboard ──
/**
 * `facts`: what the website says about the user's markets, from useResultWatch;
 * `listAt`: when the market list was loaded; `priceTime`: from useAutoRefresh
 */
export default function PortfolioDashboard({ portfolio, facts = NO_FACTS, listAt = null, priceTime = () => 0 }) {
  const now = useNow(30_000);
  const {
    walletAddress, otherWallet, connectWallet, disconnectWallet,
    loading, error, lastRefresh, refreshPositions,
    manualPositions, allPositions, countedInWallet = [], removeManualPosition,
    summary, hasPortfolio,
  } = portfolio;
  const [notRemoved, setNotRemoved] = useState(null); // why
  // Read again whenever they may have changed: positions here or, with a new list, in another tab
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const unreadable = useMemo(unreadablePositions, [manualPositions]);

  const handleRemove = useCallback((pos) => {
    const what = `${pos.size} ${pos.side ? sideLabel(pos.market, pos.side) : ''} shares of "${pos.market.question}"`;
    if (window.confirm(`Remove your entry of ${what}? This cannot be undone.`)) {
      setNotRemoved(null);
      removeManualPosition(pos.stored, setNotRemoved);
    }
  }, [removeManualPosition]);

  return (
    <div className="flex-1 overflow-y-auto p-4 space-y-4">
      {/* Wallet connection / status */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <WalletConnect
          walletAddress={walletAddress}
          connectWallet={connectWallet}
          disconnectWallet={disconnectWallet}
          error={error}
        />
        {walletAddress && (
          <div className="flex items-center gap-3">
            {lastRefresh && (
              <span className="text-xs text-gray-500">
                Last refresh: {lastRefresh.toLocaleTimeString()}
              </span>
            )}
            <button
              onClick={refreshPositions}
              disabled={loading}
              className="px-3 py-1.5 rounded bg-gray-800 hover:bg-gray-700 text-xs text-gray-300 disabled:opacity-50 transition-colors"
            >
              {loading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
        )}
      </div>

      <NotSaved setting={WALLET_KEY} label="Wallet" />
      <OtherWallet here={walletAddress} other={otherWallet} onSwitch={connectWallet} />

      {/* Loading state */}
      {loading && !hasPortfolio && (
        <div className="text-center py-8 text-gray-500 text-sm">
          Loading portfolio positions...
        </div>
      )}

      {/* Refresh failed or incomplete (any positions below are the last known ones) */}
      {error && walletAddress && (
        <div className="rounded-lg border border-amber-700/50 p-4 text-xs text-amber-300" style={{ background: 'rgba(245, 158, 11, 0.08)' }}>
          {error}
          <div className="mt-2 text-gray-400">
            You can still add positions manually using the + button on market rows in the Scanner tab.
          </div>
        </div>
      )}
      {notRemoved && <div className="text-xs text-amber-400">Not removed. {notRemoved}</div>}
      {unreadable && <div role="status" className="text-xs text-amber-300">{UNREADABLE[unreadable]} could not be read. They are still stored, unchanged.</div>}

      {hasPortfolio && (
        <>
          <SummaryBar summary={summary} />
          <PositionsTable
            positions={allPositions} countedInWallet={countedInWallet} onRemove={handleRemove} facts={facts}
            oldPrice={(pos) => positionPriceText(pos, { listAt, liveAt: priceTime, now: Math.max(now, listAt ?? 0) })}
          />
        </>
      )}

      {/* Decision Journal (always visible, independent of wallet) */}
      <CalibrationTracker facts={facts} />

      {/* Empty state */}
      {!hasPortfolio && !loading && !error && (
        <div className="text-center py-12 text-gray-500 text-sm">
          {walletAddress
            ? 'No positions found for this wallet. Try adding positions manually from the Scanner tab.'
            : 'Connect a wallet or add positions manually to see what they are worth.'
          }
        </div>
      )}
    </div>
  );
}
