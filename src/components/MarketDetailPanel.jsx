import { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import { fetchMarketById } from '../api';
import {
  TIMEFRAMES, DEFAULT_TIMEFRAME, fetchTimeframeHistory,
  priceCacheKey, bookCacheKey, PRICE_CACHE_TTL, BOOK_CACHE_TTL,
} from '../detailPanelData';
import { useFetchWithCache } from '../hooks/useFetchWithCache';
import { calculateSpread, mirrorBook } from '../SpreadFrictionEngine';
import PriceChart from './PriceChart';
import DepthChart from './DepthChart';
import OrderBookTable from './OrderBookTable';
import SpreadFrictionCard from './SpreadFrictionCard';
import TradeFlowPanel from './TradeFlowPanel';
import { formatVolume, formatPrice, formatCents } from '../formatters';
import { computeRoundTripCostPP, computeEffectiveFeeRate, feeCents, isFeeFree, isFeeKnown } from '../feeCalculator';
import { usePortfolioDetails } from '../contexts/PortfolioContext';
import { downloadBook, useNoBook, MISSING_BOOK } from '../orderBooks';
import Price from './Price';
import { priceNow } from '../priceMemory';
import { orderBookProblem, BOOK_MAX_AGE, NO_BOOK } from '../utils/orderBookStatus';
import { usePauses } from '../hooks/usePauses';
import { endDateText, timeLeftText } from '../utils/daysLeft';
import { closedNotice } from '../utils/listReasons';
import { endMovedText, finalPrices, statusText } from '../messageText';

// Code-split heavy components
const KellyCalculator = lazy(() => import('./KellyCalculator'));
const LazyFallback = <div className="text-gray-500 text-xs p-2">Loading...</div>;

const CYAN = '#00d4aa';
const PINK = '#ff4d6a';

function Skeleton({ className }) {
  return <div className={`animate-pulse bg-gray-800 rounded ${className}`} />;
}

// True once `fetchedAt` is more than maxAge ago. Checked every second, not with
// one long timer: those stop while a computer sleeps.
function useExpired(fetchedAt, maxAge) {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const check = () => setExpired(fetchedAt != null && Date.now() - fetchedAt > maxAge);
    check();
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, [fetchedAt, maxAge]);
  return expired;
}

const NO_NEWS = {};

/**
 * @param {object} [news] — what to say at the top:
 *   place: a sentence about its place in the list, or null
 *   status: 'proposed' or 'disputed' while a result is
 *   prices, changes: from marketFacts.js, for a market of the user's
 */
export default function MarketDetailPanel({ market, news = NO_NEWS, onBookData, onFlowData }) {
  // Full portfolio (hasPortfolio, summary) for the sizer's limits. Read from its own context: MarketRow used to
  // pass a copy with hasPortfolio stripped out, which silently disabled both.
  const portfolio = usePortfolioDetails();
  const [side, setSide] = useState('yes'); // 'yes' or 'no'
  const [timeframe, setTimeframe] = useState(DEFAULT_TIMEFRAME);

  const yesTokenId = market.clobTokenIds?.[0];
  const noTokenId = market.clobTokenIds?.[1];
  const tokenId = side === 'yes' ? yesTokenId : noTokenId;
  const marketId = market.id;
  const bookSide = side === 'yes' ? 'YES' : 'NO';

  const polymarketUrl = market.slug
    ? `https://polymarket.com/event/${market.slug}`
    : 'https://polymarket.com';

  // Fetch price history via shared hook (keys/fetchers shared with the hover
  // prefetch). It comes from the Data API, so it neither waits on nor trips
  // the CLOB rate-limit breaker. Its points are only for the chart: they are the
  // middle of whatever offers there were, so none of them is taken as a price.
  const priceFetcher = useCallback(async () => {
    if (!tokenId) return null;
    return fetchTimeframeHistory(tokenId, timeframe);
  }, [tokenId, timeframe]);

  const {
    data: priceData, fetchedAt: priceFetchedAt, loading: priceLoading, error: priceError, refetch: loadPriceHistory,
  } = useFetchWithCache({
    cacheKey: tokenId ? priceCacheKey(tokenId, timeframe) : null,
    cacheTtl: PRICE_CACHE_TTL,
    fetcher: priceFetcher,
    clobProtected: false,
  });

  // Fetch order book via shared hook
  const bookOnSuccess = useCallback((data) => {
    if (data && onBookData) onBookData(market.id, side === 'yes' ? data : mirrorBook(data));
  }, [market.id, side, onBookData]);

  const bookFetcher = useCallback(async () => (
    tokenId ? downloadBook({ id: marketId, clobTokenIds: [yesTokenId, noTokenId] }, bookSide) : null
  ), [tokenId, yesTokenId, noTokenId, marketId, bookSide]);

  const {
    data: loadedBook, fetchedAt: bookFetchedAt, loading: bookLoading, error: bookError, refetch: loadOrderBook,
  } = useFetchWithCache({
    cacheKey: tokenId ? bookCacheKey(tokenId) : null,
    cacheTtl: BOOK_CACHE_TTL,
    fetcher: bookFetcher,
    onSuccess: bookOnSuccess,
  });

  useEffect(() => { loadPriceHistory(); }, [loadPriceHistory]);

  // Not asked for while there is none, which ends at the next refresh of the list if the market is still open
  const noBook = useNoBook(market);
  const bookData = noBook ? MISSING_BOOK : loadedBook;
  const hadNoBookRef = useRef(false);
  useEffect(() => {
    if (!noBook) loadOrderBook({ force: hadNoBookRef.current });
    hadNoBookRef.current = noBook;
  }, [loadOrderBook, noBook]);

  // The costs below are the same whichever side is selected: the No token's
  // book is the Yes token's seen from the other side
  const yesBook = useMemo(() => (side === 'yes' ? bookData : mirrorBook(bookData)), [bookData, side]);
  // From the order book once it is loaded, else as Polymarket lists it
  const spread = useMemo(() => (yesBook ? calculateSpread(yesBook)?.absoluteSpread ?? null : market.spread), [yesBook, market.spread]);

  // ↻ must fetch a new book: a plain load serves the cache (up to 30 s old,
  // possibly filled by the hover prefetch)
  const refreshBook = useCallback(() => loadOrderBook({ force: true }), [loadOrderBook]);

  const bookFailed = !noBook && (Boolean(bookError) || (tokenId != null && bookFetchedAt != null && !bookData));
  const booksPaused = usePauses().booksUntil > 0;
  const bookExpired = useExpired(bookFetchedAt, BOOK_MAX_AGE);
  const bookProblem = orderBookProblem({
    book: bookData, price: side === 'yes' ? market.yesPrice : market.noPrice,
    loading: bookLoading, error: bookError, fetchedAt: bookFetchedAt, expired: bookExpired,
  });

  // The change over the selected chart. The price above it is the one of the
  // table: the history's last point can be minutes old, or no price at all.
  const history = priceData?.history || [];
  const delta = history.length > 0 ? (history[history.length - 1].p - history[0].p) * 100 : null;
  const [yesName, noName] = market.outcomes ?? [];
  const otherNames = yesName && noName && !(/^yes$/i.test(yesName) && /^no$/i.test(noName));

  const sideColor = side === 'yes' ? CYAN : PINK;
  const closed = closedNotice(market);
  const said = closed && !market.result ? `${closed}${finalPrices(news)}` : closed ?? news.place;
  const { rules, end, question } = news.changes ?? NO_NEWS;

  return (
    <div className="border-t border-[#1f2937]" style={{ background: '#0a0e17' }}>
      {/* Top Bar */}
      <div className="px-5 py-4 border-b border-[#1f2937]">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-3 mb-2">
              <h2 className="text-lg font-bold text-white truncate">{market.question}</h2>
              <span className={`shrink-0 px-2 py-0.5 rounded-full text-xs font-semibold ${
                market.active && !market.closed
                  ? 'bg-emerald-900/50 text-emerald-400 border border-emerald-700/50'
                  : 'bg-gray-800 text-gray-400 border border-gray-700'
              }`}>
                {market.active && !market.closed ? 'Active' : 'Closed'}
              </span>
            </div>
            <div className="flex items-center gap-4 text-xs text-[#9ca3af] flex-wrap">
              <span>Scheduled end: <span className="text-gray-300">{endDateText(market)}</span></span>
              <span>Yes: <Price market={market} side="YES" style={{ color: CYAN }} /></span>
              <span>No: <Price market={market} side="NO" style={{ color: PINK }} /></span>
              <span>Volume: <span className="text-gray-300">{formatVolume(market.volume)}</span></span>
              <span>Time left: <span className="text-gray-300">{timeLeftText(market)}</span></span>
            </div>
            {otherNames && <div className="text-xs text-gray-300 mt-1">Yes means {yesName}, No means {noName}</div>}
          </div>
          <a href={polymarketUrl} target="_blank" rel="noopener noreferrer"
            className="shrink-0 text-xs hover:text-white transition-colors" style={{ color: CYAN }}>
            View on Polymarket →
          </a>
        </div>
        {said && <div role="status" data-panel-notice className="mt-3 px-3 py-2 rounded border border-amber-700/50 bg-amber-900/20 text-sm text-amber-200">{said}</div>}
        {!closed && news.status && <News>{statusText(news)}</News>}
        {question && <News>Polymarket changed the question. It was: “{question.before}”</News>}
        {end && <News>Polymarket moved {endMovedText(end).replace(' moved', '')}.</News>}
        {rules && <News>Polymarket changed the rules of this market. The old and the new text are under “Description & Resolution”.</News>}
      </div>

      {/* Two Column Layout */}
      <div className="flex flex-col md:flex-row">
        {/* LEFT COLUMN */}
        <div className="flex-[3] min-w-0 p-5 space-y-5 border-r border-[#1f2937]">
          {/* Price Chart Section */}
          <div className="rounded-lg border border-[#1f2937]" style={{ background: '#111827' }}>
            <div className="px-4 pt-4 pb-2">
              {/* Yes/No Toggle + Timeframe */}
              <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
                <div className="flex gap-1">
                  <button onClick={() => setSide('yes')}
                    className={`px-3 py-1 rounded text-xs font-semibold transition-colors ${
                      side === 'yes'
                        ? 'text-white border' : 'text-gray-500 border border-transparent hover:text-gray-300'
                    }`} style={side === 'yes' ? { borderColor: CYAN, background: 'rgba(0,212,170,0.1)', color: CYAN } : {}}>
                    Yes
                  </button>
                  <button onClick={() => setSide('no')}
                    className={`px-3 py-1 rounded text-xs font-semibold transition-colors ${
                      side === 'no'
                        ? 'text-white border' : 'text-gray-500 border border-transparent hover:text-gray-300'
                    }`} style={side === 'no' ? { borderColor: PINK, background: 'rgba(255,77,106,0.1)', color: PINK } : {}}>
                    No
                  </button>
                </div>
                <div className="flex gap-1">
                  {TIMEFRAMES.map((tf) => (
                    <button key={tf.label} onClick={() => setTimeframe(tf)}
                      className={`px-2 py-1 rounded text-xs font-medium transition-colors ${
                        timeframe.label === tf.label
                          ? 'bg-[#1f2937] text-white'
                          : 'text-gray-500 hover:text-gray-300 hover:bg-gray-800/50'
                      }`}>
                      {tf.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Current Price + Delta */}
              <div className="flex items-baseline gap-3 mb-2">
                <Price market={market} side={bookSide} className="text-2xl font-bold text-white" />
                {delta != null && !priceLoading && (
                  <span className="text-sm text-gray-400" title="The last point of this chart minus its first">
                    {delta >= 0 ? '+' : ''}{formatPrice(delta / 100)} on this chart, over {timeframe.label}
                  </span>
                )}
              </div>
              <div data-chart-note className="text-[11px] leading-snug text-gray-500 mb-2">
                The chart is the website’s own history. Its points are the middle between the best offers to buy and to sell, also at times
                when these were far apart or one was missing. It does not say when that was, so parts of the line can be prices that nobody could trade near.
              </div>
            </div>

            {/* Chart */}
            <div className="px-2 pb-3" style={{ height: 280 }}>
              {priceLoading ? (
                <div className="flex items-center justify-center h-full">
                  <Skeleton className="w-full h-full" />
                </div>
              ) : priceError || (tokenId && priceFetchedAt != null && !priceData) ? (
                <NotLoaded what="price history" onRetry={loadPriceHistory} />
              ) : (
                <PriceChart data={history} color={sideColor} />
              )}
            </div>
          </div>

          {/* Depth Chart */}
          <div className="rounded-lg border border-[#1f2937]" style={{ background: '#111827' }}>
            <div className="flex items-center justify-between px-4 pt-3 pb-2">
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold text-gray-400 uppercase">Market Depth</span>
                <span className="flex items-center gap-1 text-xs text-gray-500">
                  <span className="w-2 h-2 rounded-full" style={{ background: CYAN }} /> Bids
                </span>
                <span className="flex items-center gap-1 text-xs text-gray-500">
                  <span className="w-2 h-2 rounded-full" style={{ background: PINK }} /> Asks
                </span>
              </div>
              <button onClick={refreshBook} disabled={noBook} title={noBook ? NO_BOOK : 'Refresh'}
                className="text-gray-500 hover:text-gray-300 disabled:opacity-40 text-sm transition-colors">↻</button>
            </div>
            <div className="px-2 pb-3" style={{ height: 200 }}>
              {bookLoading ? (
                <Skeleton className="w-full h-full" />
              ) : bookFailed ? (
                <NotLoaded what="order book" onRetry={refreshBook} paused={booksPaused} />
              ) : bookData?.none ? (
                <div className="flex items-center justify-center h-full text-xs text-gray-500">{NO_BOOK}</div>
              ) : bookData ? (
                <DepthChart bids={bookData.bids || []} asks={bookData.asks || []} />
              ) : (
                <div className="flex items-center justify-center h-full text-xs text-gray-600">
                  No depth data available
                </div>
              )}
            </div>
          </div>

          <TradeFlowPanel market={market} onLoaded={onFlowData} />

          {/* Order Book Table */}
          <div className="rounded-lg border border-[#1f2937]" style={{ background: '#111827' }}>
            <div className="flex items-center justify-between px-4 pt-3 pb-2">
              <span className="text-xs font-semibold text-gray-400 uppercase">Order Book</span>
            </div>
            {bookLoading ? (
              <div className="px-4 pb-4"><Skeleton className="w-full h-40" /></div>
            ) : bookFailed ? (
              <div className="px-4 pb-4 text-xs text-gray-500">The order book could not be loaded.</div>
            ) : bookData?.none ? (
              <div className="px-4 pb-4 text-xs text-gray-500">{NO_BOOK}</div>
            ) : bookData ? (
              <OrderBookTable bids={bookData.bids || []} asks={bookData.asks || []} />
            ) : (
              <div className="px-4 pb-4 text-xs text-gray-600">No order book data</div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN */}
        <div className="flex-[2] min-w-0 p-5 space-y-4">
          {/* Share Price Card */}
          <div className="rounded-lg border border-[#1f2937] p-4" style={{ background: '#111827' }}>
            <div className="text-xs font-semibold text-gray-400 uppercase mb-3">Share Price</div>
            <div className="flex gap-6">
              {[['YES', 'Yes', CYAN], ['NO', 'No', PINK]].map(([of, name, color]) => {
                const { reliable, why } = priceNow(market, of);
                return (
                  <div key={of} className={reliable ? '' : 'flex-1 min-w-0'}>
                    <div className="text-xs text-gray-500 mb-1">{name}</div>
                    <Price market={market} side={of} className="block text-xl font-bold" style={{ color }} />
                    {!reliable && <div className="text-[11px] leading-snug text-gray-400 mt-1">{why}</div>}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Details Card */}
          <div className="rounded-lg border border-[#1f2937] p-4" style={{ background: '#111827' }}>
            <div className="text-xs font-semibold text-gray-400 uppercase mb-3">Details</div>
            <div className="space-y-2 text-sm">
              <Row label="Scheduled end" value={endDateText(market)} />
              <Row label="Spread" value={formatCents(spread)} />
              <Row label="Category" value={market.categories?.join(', ') || '—'} />
              <Row label="Volume" value={formatVolume(market.volume)} />
              <Row label="24-hour volume" value={formatVolume(market.volume24hr)} />
              <Row label="Prices in the order book" value={
                bookData
                  ? `${bookData.bids?.length || 0} bids / ${bookData.asks?.length || 0} asks`
                  : bookLoading ? 'Loading...' : '—'
              } />
            </div>
          </div>

          <SpreadFrictionCard bookData={yesBook} />
          <FeesCard market={market} spread={spread} />

          {/* Kelly Position Sizer */}
          <Suspense fallback={LazyFallback}>
            <KellyCalculator market={market} portfolio={portfolio} bookData={bookData} bookSide={bookSide} bookProblem={bookProblem} />
          </Suspense>

          {/* Description */}
          <div className="rounded-lg border border-[#1f2937] p-4" style={{ background: '#111827' }}>
            <div className="text-xs font-semibold text-gray-400 uppercase mb-2">Description & Resolution</div>
            {rules ? (
              <>
                <RulesText label="The rules now" text={rules.now} data-rules-now />
                <RulesText label="The rules before" text={rules.before} data-rules-before />
              </>
            ) : (
              <div className={RULES}><Description market={market} /></div>
            )}
          </div>

          {/* CTA */}
          <a href={polymarketUrl} target="_blank" rel="noopener noreferrer"
            className="block w-full text-center py-2.5 rounded-lg text-sm font-semibold transition-colors border"
            style={{ borderColor: CYAN, color: CYAN, background: 'rgba(0,212,170,0.08)' }}
            onMouseEnter={(e) => { e.target.style.background = 'rgba(0,212,170,0.18)'; }}
            onMouseLeave={(e) => { e.target.style.background = 'rgba(0,212,170,0.08)'; }}>
            View on Polymarket →
          </a>
        </div>
      </div>
    </div>
  );
}

const News = ({ children }) => <div role="status" data-panel-news className="mt-2 px-3 py-2 rounded border border-gray-700 bg-gray-800/60 text-sm text-gray-200">{children}</div>;

/** Row 29. `paused`: the website asked for fewer requests, and the bar at the top says when it goes on. */
const NotLoaded = ({ what, onRetry, paused = false }) => (
  <div role="status" className="flex items-center justify-center h-full gap-1 text-xs text-gray-400">
    <span>The {what} could not be loaded. <button onClick={() => onRetry()} disabled={paused} className="underline text-gray-200 hover:text-white disabled:opacity-50">Try again</button></span>
  </div>
);

const RULES = 'text-sm text-gray-300 max-h-52 overflow-y-auto whitespace-pre-wrap leading-relaxed';
const RulesText = ({ label, text, ...rest }) => (
  <div className="mb-3" {...rest}>
    <div className="text-xs text-gray-500 mb-1">{label}</div>
    <div className={RULES}>{text || 'None.'}</div>
  </div>
);

const RULES_TTL = 10 * 60_000;

/** The market's rules. A market from the list of all open markets came without them (null). */
function Description({ market: { id, description } }) {
  const missing = description == null;
  const fetcher = useCallback(async () => {
    const found = await fetchMarketById(id);
    if (!found) throw new Error('Polymarket has no market with this ID');
    return { text: found.markets[0].description };
  }, [id]);
  const { data, error, refetch } = useFetchWithCache({ cacheKey: missing ? `rules:${id}` : null, cacheTtl: RULES_TTL, fetcher, clobProtected: false });
  useEffect(() => { if (missing) refetch(); }, [missing, refetch]);
  if (missing && error) {
    return <>The rules could not be loaded: {error}. <button onClick={refetch} className="underline text-gray-200 hover:text-white">Try again</button></>;
  }
  if (missing && !data) return 'Loading...';
  return (missing ? data.text : description) || 'No description available.';
}

const FEE_PRICES = [0.05, 0.20, 0.35, 0.50, 0.65, 0.80, 0.95];

function FeesCard({ market, spread }) {
  const { yesPrice, feeParams } = market;
  const costs = yesPrice == null ? null : computeRoundTripCostPP(yesPrice, spread, feeParams);
  const cents = (value) => `${value.toFixed(2)}¢`;
  return (
    <div className="rounded-lg border border-[#1f2937] p-4" style={{ background: '#111827' }}>
      <div className="text-xs font-semibold text-gray-400 uppercase mb-2">Trading Costs per share</div>
      {!isFeeKnown(feeParams) ? (
        <div className="text-xs text-gray-400">Polymarket says this market charges a fee, but not how much.</div>
      ) : (
        <>
          {isFeeFree(feeParams) && <div className="text-xs text-gray-400 mb-2">Polymarket charges no fee on this market.</div>}
          {!costs && <div className="text-xs text-gray-400">There is no reliable price now that the costs could be calculated from.</div>}
          {costs && (
            <div className="space-y-1 text-xs">
              <Row label={`Fee to buy at ${formatPrice(yesPrice)}`} value={cents(costs.entryFeePP)} />
              <Row label={`Fee to sell at ${formatPrice(yesPrice)}`} value={cents(costs.exitFeePP)} />
              <Row label="Best offer minus best bid" value={formatCents(spread)} />
              <div className="pt-1 border-t border-gray-700">
                <Row label="Total Cost of buying and selling again" value={spread == null ? '—' : cents(costs.totalCostPP)} />
              </div>
            </div>
          )}
          {!isFeeFree(feeParams) && (
            <div className="mt-3 space-y-0.5 text-xs">
              <div className="text-[10px] text-gray-500 uppercase">Fee when buying at other prices</div>
              {FEE_PRICES.map((price) => (
                <Row key={price} label={`${(price * 100).toFixed(0)}¢`} value={`${cents(feeCents(price, feeParams))} (${(computeEffectiveFeeRate(price, feeParams) * 100).toFixed(2)}% of the cost)`} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-[#9ca3af]">{label}</span>
      <span className="text-gray-200">{value}</span>
    </div>
  );
}
