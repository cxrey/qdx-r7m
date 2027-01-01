/**
 * Who traded a market in the last 24 hours and who holds the most of it, for
 * the expanded market view, plus the table's "Wallets 24h" cell. Counts and
 * dollar amounts only.
 */
import { useState, useEffect, useEffectEvent } from 'react';
import {
  fetchMarketTrades, fetchMarketHolders, getLeaderboardIndex, analyzeTradeFlow,
  getCachedTradeFlow, setCachedTradeFlow, LEADERBOARD_SIZE,
  formatUsdcSize, formatTimeAgo, truncateWallet,
} from '../TradeFlowEngine';
import { isDataApiRateLimited } from '../dataApi';
import { reportTrades } from '../priceReports';
import { CYAN, PINK } from '../uiConfig';
import { formatPrice } from '../formatters';

const LIMITED = 'Polymarket is limiting requests for trades \u2014 try again shortly';
const FAILED = 'Failed to load trade flow data';

/** Load a market's trades and holders, or explain why not. */
async function loadFlow(market) {
  if (!market.conditionId) return { error: 'Polymarket gave no ID to look up this market\u2019s trades' };
  // A result from the table's background batch has no holders: not the full picture
  const complete = () => { const cached = getCachedTradeFlow(market.id); return cached?.holderConcentration ? cached : null; };
  const cached = complete();
  if (cached) return { flow: cached };

  // Trades and holders come from the Data API, so its own rate-limit pause
  // applies — not the CLOB breaker
  if (isDataApiRateLimited()) return { error: LIMITED };
  try {
    const [trades, holders] = await Promise.all([fetchMarketTrades(market.conditionId), fetchMarketHolders(market.conditionId)]);
    // null = the trades request failed. Counting it as "no trades" would show
    // (and cache for 5 min) zeros, so show an error to retry instead.
    if (trades === null) return { error: FAILED };
    reportTrades(market, trades);
    const flow = analyzeTradeFlow(trades, holders ?? [], getLeaderboardIndex(), market);
    // A cut-short trade window (a later page failed) is shown but not cached,
    // so the next open fetches the full 24h
    if (!trades.incomplete) setCachedTradeFlow(market.id, flow);
    return { flow };
  } catch (err) {
    if (err?.status === 429 || err?.status === 403) return { error: LIMITED }; // dataApiGet has started the pause
    console.warn('[TradeFlowPanel] Error:', err);
    return { error: FAILED };
  }
}

export default function TradeFlowPanel({ market, onLoaded }) {
  const [loaded, setLoaded] = useState(null); // { request, flow } or { request, error }
  const [attempt, setAttempt] = useState(0);
  const request = `${market.id}|${market.conditionId}|${attempt}`;
  const state = loaded?.request === request ? loaded : null; // null while loading

  // A price change makes a new market object: only another market loads again
  const load = useEffectEvent(() => loadFlow(market));
  const tellLoaded = useEffectEvent(() => onLoaded?.());
  useEffect(() => {
    let current = true; // a late reply for another market is dropped
    load().then((result) => {
      if (!current) return;
      setLoaded({ request, ...result });
      if (result.flow) tellLoaded();
    });
    return () => { current = false; };
  }, [request]);

  return (
    <div className="rounded-lg border border-[#1f2937] p-4" style={{ background: '#111827' }}>
      <div className="text-xs font-semibold text-gray-400 uppercase mb-3">Trades &amp; Holders</div>
      {!state ? (
        <div className="space-y-3">
          {['h-16', 'h-24'].map((height) => <div key={height} className={`animate-pulse bg-gray-800 rounded w-full ${height}`} />)}
        </div>
      ) : state.error ? (
        <>
          <div className="text-xs text-gray-500">{state.error}</div>
          <button onClick={() => setAttempt((n) => n + 1)} className="mt-2 text-xs text-emerald-400 hover:text-emerald-300">Retry</button>
        </>
      ) : (
        <>
          {state.flow.tradeCount24h > 0
            ? <Trades flow={state.flow} />
            : <div className="text-xs text-gray-500">No trades in the last 24 hours.</div>}
          <Holders data={state.flow.holderConcentration} />
        </>
      )}
    </div>
  );
}

// The trades fetch is capped, so on the busiest markets the figures cover
// fewer hours; say how many instead of claiming a full day.
function windowLabel(flow) {
  const h = flow.coveredHours;
  if (h == null || h >= 23.5) return '24 hours';
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} minutes`;
  return Math.round(h) === 1 ? 'hour' : `${Math.round(h)} hours`;
}

const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
const trader = (t) => t.name || truncateWallet(t.wallet);
const NAMES = { YES: 'Yes', NO: 'No' };

function Stat({ label, value, children }) {
  return (
    <div className="rounded border border-[#1f2937] p-2.5">
      <div className="text-[10px] text-gray-500 uppercase mb-1.5">{label}</div>
      <div className="text-sm text-gray-200">{value}</div>
      <div className="text-[10px] text-gray-500 mt-1 space-y-0.5">{children}</div>
    </div>
  );
}

function Trades({ flow }) {
  const loaded = getLeaderboardIndex().size > 0;
  return (
    <>
      <div className="text-xs text-gray-400 mb-3">
        In the last {windowLabel(flow)}. Selling No is counted with buying Yes, and selling Yes with buying No.
      </div>
      <div className="grid grid-cols-3 gap-3 mb-4">
        <Stat label="Trades" value={count(flow.tradeCount24h, 'trade')}>
          <div>{count(flow.largeTradeCount24h, 'trade')} of $1,000 or more</div>
          <div>{count(flow.veryLargeTradeCount24h, 'trade')} of $5,000 or more</div>
        </Stat>
        <Stat label="Wallets" value={count(flow.totalUniqueWallets, 'wallet')}>
          <div>{flow.walletCountYes} bought Yes or sold No</div>
          <div>{flow.walletCountNo} bought No or sold Yes</div>
          {flow.largeTradeCount24h > 0 && <div>For $1,000 or more: {flow.largeWalletCountYes} and {flow.largeWalletCountNo}</div>}
        </Stat>
        <Stat label="Amount traded" value={formatUsdcSize(flow.totalVolume24h)}>
          <div>{formatUsdcSize(flow.yesBuyVolume)} buying Yes or selling No</div>
          <div>{formatUsdcSize(flow.noBuyVolume)} buying No or selling Yes</div>
          {flow.coveredHours > 6 && <div>{formatUsdcSize(flow.volumeLast6h)} of it in the last 6 hours</div>}
        </Stat>
      </div>

      <div className="mb-4 text-xs text-gray-400">
        <div className="text-[10px] text-gray-500 uppercase mb-1.5">Leaderboard traders</div>
        {!loaded ? 'Polymarket\u2019s leaderboard is not loaded.'
          : flow.leaderboardTraders.length === 0
            ? `No top-${LEADERBOARD_SIZE} leaderboard trader (by all-time profit) traded here in the last ${windowLabel(flow)}.`
            : flow.leaderboardTraders.map((t) => (
              <div key={t.wallet} className="py-0.5">
                <span className="text-gray-500">#{t.rank} by all-time profit:</span> <span className="text-gray-200">{trader(t)}</span>, {count(t.trades, 'trade')},{' '}
                {formatUsdcSize(t.yesVolume)} buying Yes or selling No, {formatUsdcSize(t.noVolume)} buying No or selling Yes
              </div>
            ))}
      </div>

      <div className="mb-4">
        <div className="text-[10px] text-gray-500 uppercase mb-1.5">Largest trades of $1,000 or more</div>
        {flow.largestTrades.length === 0 ? (
          <div className="text-xs text-gray-600">None in the last {windowLabel(flow)}.</div>
        ) : (
          <div className="space-y-0.5">
            <div className={`${TRADE_COLS} text-gray-500 font-semibold pb-1 border-b border-gray-800`}>
              <div>Time</div><div>Trader</div><div>Trade</div>
              <div className="text-right">Amount</div><div className="text-right">Price</div>
            </div>
            {flow.largestTrades.map((t, i) => (
              <div key={i} className={`${TRADE_COLS} text-gray-400 py-0.5`}>
                <div>{formatTimeAgo(t.ts)}</div>
                <div className="truncate">{trader(t)}</div>
                <div>{t.action === 'SELL' ? 'Sold' : t.action === 'BUY' ? 'Bought' : ''} {NAMES[t.outcome] ?? '\u2014'}</div>
                <div className="text-right text-gray-200">{formatUsdcSize(t.usd)}</div>
                <div className="text-right">{formatPrice(t.price)}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

const TRADE_COLS = 'grid grid-cols-[55px_1fr_70px_60px_50px] gap-1 text-[10px]';

function Holders({ data }) {
  if (!data?.yes && !data?.no) return null;
  return (
    <div className="mt-3">
      <div className="text-[10px] text-gray-500 uppercase mb-2">Largest holders</div>
      <div className="grid grid-cols-2 gap-3">
        <HolderList side="Yes" color={CYAN} data={data.yes} />
        <HolderList side="No" color={PINK} data={data.no} />
      </div>
    </div>
  );
}

function HolderList({ side, color, data }) {
  return (
    <div className="text-[10px] text-gray-400">
      <div className="text-xs font-semibold mb-1.5" style={{ color }}>{side} holders</div>
      {!data ? 'None listed' : (
        <>
          {data.holders.map((h, i) => (
            <div key={i} className="flex justify-between gap-2 py-0.5">
              <span className="truncate">{i + 1}. {trader(h)}{h.rank != null && ` (#${h.rank} by all-time profit)`}</span>
              <span className="shrink-0">{formatShares(h.amount)} shares</span>
            </div>
          ))}
          {data.listed > 5 && (
            <div className="mt-1 text-gray-500">
              These 5 hold {(data.top5Share * 100).toFixed(0)}% of the shares of the {data.listed} largest holders Polymarket lists.
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ─── Table cell ─────────────────────────────────────────────────────

export function FlowCell({ flowData }) {
  if (!flowData?.dataAvailable) return <span title="No trades are loaded">&mdash;</span>;
  const label = windowLabel(flowData);
  const title = `${count(flowData.totalUniqueWallets, 'wallet')} traded in the last ${label}: ${flowData.walletCountYes} bought Yes or sold No, ${flowData.walletCountNo} bought No or sold Yes`;
  return (
    <span className="whitespace-nowrap" title={title}>
      {flowData.walletCountYes} Yes &middot; {flowData.walletCountNo} No
      {flowData.coveredHours < 23.5 && <span className="text-gray-500"> ({flowData.coveredHours < 1 ? '<1' : Math.round(flowData.coveredHours)}h)</span>}
    </span>
  );
}

function formatShares(v) {
  if (v >= 999_950) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 999.5) return `${(v / 1_000).toFixed(1)}K`;
  return v.toFixed(0);
}
