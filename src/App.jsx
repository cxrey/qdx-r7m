import { useState, useMemo, useCallback, useEffect, useRef, lazy, Suspense } from 'react';
import { flushSync } from 'react-dom';
import { OwnServerBar, PauseBar } from './components/Bars';
import { ListStatus, OldPrices, PriceStatus } from './components/DataStatus';
import ExportReminder from './components/ExportReminder';
import FilterPanel from './components/FilterPanel';
import ResultsTable from './components/ResultsTable';
import SearchStatus, { PartlyInside } from './components/SearchStatus';
import History from './components/History';
import LeftLine, { LeftMarket } from './components/LeftLine';
import LookupMessage from './components/LookupMessage';
import NotSaved from './components/NotSaved';
import PopUps from './components/PopUps';

// Code-split heavy tab components
const PortfolioDashboard = lazy(() => import('./components/PortfolioDashboard'));
const EstimatesPage = lazy(() => import('./components/EstimatesPage'));
import { useMarkets } from './hooks/useMarkets';
import { useAutoRefresh } from './hooks/useAutoRefresh';
import { AUTO_KEY } from './keptSettings';
import { useDebounce } from './hooks/useDebounce';
import { useDirectLookup } from './hooks/useDirectLookup';
import { useOpenMarkets } from './hooks/useOpenMarkets';
import { usePortfolio } from './hooks/usePortfolio';
import { useBackup } from './hooks/useBackup';
import { useListWatch } from './hooks/useListWatch';
import { useMessages } from './hooks/useMessages';
import { useNow } from './hooks/useNow';
import { usePauses } from './hooks/usePauses';
import { useResultWatch } from './hooks/useResultWatch';
import { factOf } from './marketFacts';
import { messages } from './messages';
import { forgetMissingBooks } from './orderBooks';
import { whenText } from './formatters';
import { PortfolioProvider } from './contexts/PortfolioContext';
import { ALL_CATEGORIES } from './processMarket';
import { applyPrices, buildIndexMap, closeMarket, diffPriceSnapshot, shouldRefilter } from './utils/priceSnapshot';
import { fetchLeaderboard, buildLeaderboardIndex, pruneWalletHistories } from './TradeFlowEngine';
import { isPartlyInside, makeFilter, sortMarkets, splitAndSort } from './utils/filterAndSort';
import { notePrices } from './priceMemory';
import { searchMarkets } from './utils/marketSearch';
import { noMatchText } from './utils/noMatchText';
import { detectMarketLink } from './utils/detectMarketLink';
import ErrorBoundary from './components/ErrorBoundary';
import { PRICE_THROTTLE_MS, THROTTLE_LOG_EVERY } from './uiConfig';
import { DEFAULT_FILTERS, limitsKey, withoutLimits } from './filterDefaults';

const NO_FLASHES = {};
const isEmpty = (obj) => Object.keys(obj).length === 0;
const NO_MARKETS = [];

/** What to say above the table when the search found something else than was asked for. */
const LOOKUP_NOTES = {
  closest: 'No market has exactly this link. This is the one with the closest link.',
  nothing: 'No market has this number as its ID. It is searched for as a word.',
  limited: 'This number could not be looked up as an ID: Polymarket asked for fewer requests. It is searched for as a word.',
  failed: 'This number could not be looked up as an ID. It is searched for as a word.',
};

/** Remember the reliable prices in a list of markets. */
function useNotedPrices(markets) {
  const noted = useRef(NO_MARKETS);
  useEffect(() => { notePrices(markets, noted.current); noted.current = markets; }, [markets]);
}

function App() {
  const { rawMarkets, setRawMarkets, loading, error, progress, lastFetch, failures, partial, refused, refresh, noteRefreshed, noteRefreshFailed } = useMarkets();
  const listAt = lastFetch?.getTime() ?? null;
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  // Search box text lives outside `filters`: only the debounced value affects
  // results, so keystrokes must not change `filters` (which would re-run
  // filterAndSort and collapse the expanded row on every key).
  const [searchInput, setSearchInput] = useState('');

  // Ref always points to latest markets array without triggering re-renders
  const rawMarketsRef = useRef(rawMarkets);
  rawMarketsRef.current = rawMarkets;

  // Markets opened from a link are not in rawMarkets. This copy of the lookup's
  // result gets their live prices.
  const [linked, setLinked] = useState({ from: null, markets: [] });
  const linkedMarketsRef = useRef(linked.markets);
  linkedMarketsRef.current = linked.markets;

  // Each new version makes filteredMarkets again.
  // Bumped immediately on structural changes, throttled for price ticks.
  const [marketsVersion, setMarketsVersion] = useState(() => ({ at: Date.now() }));
  // The markets that the table is made of, taken over with each new version
  const [taken, setTaken] = useState({ version: marketsVersion, markets: rawMarkets });
  if (taken.version !== marketsVersion) setTaken({ version: marketsVersion, markets: rawMarkets });
  const loaded = taken.version === marketsVersion ? taken.markets : rawMarkets;
  // What passes also depends on the time, when nothing else changes
  const minute = useNow(60_000);

  // Guard against multiple version bumps in the same render commit.
  // Reset to false at the top of each render (here), checked by each
  // structural-change effect below. First effect to bump sets it true,
  // subsequent effects in the same commit skip.
  const versionBumpedRef = useRef(false);
  versionBumpedRef.current = false;
  // rawMarkets array the last filterAndSort ran on — the throttle re-filters
  // whenever the current array differs (every writer produces a new array).
  const lastFilteredSourceRef = useRef(null);
  // Live price flashes: {marketId: 'up:<seq>'|'down:<seq>'}, replaced each
  // throttle tick so they render together with the price they describe.
  const [priceFlashes, setPriceFlashes] = useState(NO_FLASHES);
  const flashSeqRef = useRef(0);
  const totalCyclesRef = useRef(0);
  const skippedCyclesRef = useRef(0);
  const [activeTab, setActiveTab] = useState('scanner'); // 'scanner' | 'portfolio' | 'estimates'
  const [leaderboardReady, setLeaderboardReady] = useState(false);

  const debouncedSearch = useDebounce(searchInput, 300);

  // Direct lookup
  const lookup = useDirectLookup(rawMarkets);
  const {
    detection, fetchedMarkets, foundInLoadedId, foundIds, lookupProblem,
    isLookupActive, runLookup, clearLookup,
  } = lookup;
  if (linked.from !== fetchedMarkets) setLinked({ from: fetchedMarkets, markets: fetchedMarkets });

  // The words to search for, '' for a link or an ID. A number that turned out
  // not to be a market's ID is a word like any other.
  const words = useMemo(() => {
    const text = debouncedSearch.trim();
    const { type } = detectMarketLink(text);
    const notAnId = type === 'MARKET_ID' && detection?.extracted === text && lookupProblem != null;
    return (type === 'TEXT' && !isLookupActive) || notAnId ? text : '';
  }, [debouncedSearch, detection, lookupProblem, isLookupActive]);

  // A link or an ID without a market to show: the table's place says so, as the
  // normal list would look like its result
  const nothingFound = isLookupActive && !words && fetchedMarkets.length === 0 && foundInLoadedId == null;
  const [checkAllFor, setCheckAllFor] = useState(null); // the link for which all open markets were asked for
  const checkAll = nothingFound && checkAllFor != null && checkAllFor === detection.extracted;

  // The open markets that are not in rawMarkets, for a search for words
  const { list: openList, open } = useOpenMarkets({ loaded: rawMarkets, words, all: checkAll });

  // Auto-refresh system
  const {
    autoRefreshEnabled, toggleAutoRefresh, wsStatus,
    handleManualRefresh, watchMarkets, restoreLivePrices, noteClosed,
    pricesDirtyRef, pendingPriceUpdatesRef, dataTimes,
  } = useAutoRefresh({ rawMarkets, setRawMarkets, refresh, onRefreshed: noteRefreshed, onRefreshFailed: noteRefreshFailed, refused, onResolved: (id, result) => { closeEverywhere(id, result); results.resolvedLive(id, result); } });
  const pauses = usePauses();
  useEffect(() => openList.whenReplaced(restoreLivePrices), [openList, restoreLivePrices]);

  useEffect(() => { if (fetchedMarkets.length > 0) restoreLivePrices?.(); }, [fetchedMarkets, restoreLivePrices]);

  // For "was 12¢ at 14:05" once a market has no reliable price any more
  useNotedPrices(rawMarkets);
  useNotedPrices(linked.markets);
  useNotedPrices(open.markets);

  // Refresh renews the other markets too, if somebody is searching them
  const wordsRef = useRef(words);
  wordsRef.current = words;
  const refreshAll = useCallback(async () => {
    openList.expire();
    await handleManualRefresh();
    if (wordsRef.current) openList.search();
  }, [openList, handleManualRefresh]);

  // Portfolio hook
  const portfolio = usePortfolio(rawMarkets);
  const backup = useBackup(portfolio.connectWallet);

  // Live prices for the markets on screen, for those you hold, and for those that
  // left a short list: whether they are back, and why not, depends on the price
  const { heldMarketIds, hasPortfolio, isMarketHeld } = portfolio;
  const onScreenRef = useRef([]);
  const awayRef = useRef(''); // IDs, from useListWatch
  const keepLive = useCallback((onScreen) => {
    onScreenRef.current = onScreen;
    const held = heldMarketIds.size > 0 ? rawMarketsRef.current.filter((m) => heldMarketIds.has(m.id)) : [];
    const awayIds = new Set(awayRef.current.split(',').filter(Boolean));
    const away = awayIds.size > 0 ? [...rawMarketsRef.current, ...openList.current.markets].filter((m) => awayIds.has(m.id)) : [];
    watchMarkets?.([...onScreen, ...held, ...away]);
  }, [heldMarketIds, watchMarkets, openList]);
  useEffect(() => keepLive(onScreenRef.current), [keepLive, rawMarkets.length]);

  // Tells you how your markets turned out, and records it for the estimates,
  // whichever tab is open
  const results = useResultWatch(portfolio, rawMarkets);
  const { popups, list: history, unread } = useMessages();
  const [historyOpen, setHistoryOpen] = useState(false);

  // The market whose panel is open: { id, listKey, market }. While the user
  // changes nothing it stays in the list, also when it does not pass any more
  // or the app does not have it any more. Then this copy gets its live prices.
  const [openId, setOpenId] = useState(null);
  const openRef = useRef(null);

  /** A market closed, with a result or null. Every copy of it is marked. */
  const closeEverywhere = useCallback((id, result) => {
    noteClosed?.(id, result);
    setRawMarkets((prev) => closeMarket(prev, id, result));
    setLinked((prev) => { const next = closeMarket(prev.markets, id, result); return next === prev.markets ? prev : { ...prev, markets: next }; });
    openList.close(id, result);
    if (openRef.current?.id === id) {
      openRef.current = { ...openRef.current, market: closeMarket([openRef.current.market], id, result)[0] };
      setMarketsVersion({ at: Date.now() });
    }
  }, [openList, setRawMarkets, noteClosed]);

  // Free the storage taken by old trader histories, and fetch the leaderboard,
  // on app load (once)
  useEffect(() => {
    pruneWalletHistories();
    fetchLeaderboard().then((data) => {
      if (data) {
        buildLeaderboardIndex(data);
        setLeaderboardReady(true);
      }
    }).catch(() => {
      console.warn('[App] Leaderboard fetch failed — trade flow ranking disabled');
    });
  }, []);

  // ── marketsVersion: immediate bumps for structural changes ────

  // Bump marketsVersion once per render commit, for structural changes.
  // Deduped by versionBumpedRef so multiple effects in the same commit don't double-bump.
  // Pending live prices (and their dirty flag) are deliberately left alone:
  // they are newer than the structural change and the throttle applies them
  // on its next tick. Clearing them here silently dropped WS updates —
  // including resolution settlements, which never re-arrive.
  const bumpVersion = useCallback(() => {
    if (versionBumpedRef.current) return;
    versionBumpedRef.current = true;
    setMarketsVersion({ at: Date.now() });
  }, []);

  // Immediate re-filter when markets are added or removed
  const prevLengthRef = useRef(0);
  useEffect(() => {
    if (rawMarkets.length !== prevLengthRef.current) {
      prevLengthRef.current = rawMarkets.length;
      bumpVersion();
    }
  }, [rawMarkets.length, bumpVersion]);

  // Immediate re-filter when a full refresh completes (Tier 3 or manual Refresh)
  const prevLastFetchRef = useRef(lastFetch);
  useEffect(() => {
    if (lastFetch && lastFetch !== prevLastFetchRef.current) {
      prevLastFetchRef.current = lastFetch;
      forgetMissingBooks();
      bumpVersion();
    }
  }, [lastFetch, bumpVersion]);

  // ── marketsVersion: throttled bump for price ticks ────────────

  // Uses a ref-based interval instead of a useEffect on rawMarkets,
  // so React doesn't run effect setup/cleanup at each price update.
  const priceThrottleRef = useRef(null);

  useEffect(() => {
    priceThrottleRef.current = setInterval(() => {
      // Persistent skip ratio logging (once per minute)
      totalCyclesRef.current++;
      if (totalCyclesRef.current % THROTTLE_LOG_EVERY === 0) {
        console.log(`[Throttle] ${skippedCyclesRef.current}/${totalCyclesRef.current} cycles skipped`);
        totalCyclesRef.current = 0;
        skippedCyclesRef.current = 0;
      }

      // Snapshot pending updates and clear the ref BEFORE calling
      // setRawMarkets — React batches the updater, so clearing afterwards
      // would hand it an empty map.
      const snapshot = pendingPriceUpdatesRef.current;
      pendingPriceUpdatesRef.current = new Map();
      pricesDirtyRef.current = false;

      const base = rawMarketsRef.current;
      let priceChanged = false;
      if (snapshot.size > 0) {
        const baseIdx = buildIndexMap(base);
        // Flashes are computed against the displayed prices and committed in
        // the same render as the new prices (one render per tick, and the
        // cell flashes on the new value, not the old one).
        const diff = diffPriceSnapshot(base, snapshot, ++flashSeqRef.current, baseIdx);
        priceChanged = diff.priceChanged;
        const { flashes } = diff;

        if (priceChanged) {
          setRawMarkets(prev => applyPrices(prev, snapshot, prev === base ? baseIdx : buildIndexMap(prev)));
        }
        const linkedDiff = diffPriceSnapshot(linkedMarketsRef.current, snapshot, flashSeqRef.current);
        if (linkedDiff.priceChanged) {
          setLinked(prev => ({ ...prev, markets: applyPrices(prev.markets, snapshot, buildIndexMap(prev.markets)) }));
          Object.assign(flashes, linkedDiff.flashes);
        }
        const openDiff = diffPriceSnapshot(openList.current.markets, snapshot, flashSeqRef.current, openList.index);
        if (openDiff.priceChanged) {
          openList.applyPrices(snapshot);
          Object.assign(flashes, openDiff.flashes);
        }
        const kept = openRef.current && !baseIdx.has(openRef.current.id) ? [openRef.current.market] : NO_MARKETS;
        const keptDiff = diffPriceSnapshot(kept, snapshot, flashSeqRef.current);
        if (keptDiff.priceChanged) {
          openRef.current = { ...openRef.current, market: applyPrices(kept, snapshot)[0] };
          priceChanged = true;
          Object.assign(flashes, keptDiff.flashes);
        }
        setPriceFlashes(prev => (isEmpty(flashes) && isEmpty(prev) ? prev : flashes));
      }

      // Re-filter only when there is something new: prices just applied, or
      // the markets array changed since the last filterAndSort (Tier 3
      // replace, resolution patch). Idle data costs nothing.
      if (shouldRefilter(priceChanged, base, lastFilteredSourceRef.current)) {
        setMarketsVersion({ at: Date.now() });
      } else {
        skippedCyclesRef.current++;
      }
    }, PRICE_THROTTLE_MS);

    return () => {
      if (priceThrottleRef.current) {
        clearInterval(priceThrottleRef.current);
        priceThrottleRef.current = null;
      }
    };
  }, [openList, pricesDirtyRef, pendingPriceUpdatesRef, setRawMarkets]);

  // Run lookup when debounced search changes (for typed input), and once
  // more when markets first load — a link pasted during the initial load
  // can then be matched against the loaded set. runLookup reads markets
  // through a ref, so price ticks don't re-trigger this effect.
  const marketsLoaded = rawMarkets.length > 0;
  useEffect(() => {
    if (debouncedSearch) {
      runLookup(debouncedSearch, false);
    } else {
      clearLookup();
    }
  }, [debouncedSearch, runLookup, clearLookup, marketsLoaded]);

  const handleSearchChange = useCallback((e) => {
    setSearchInput(e.target.value);
  }, []);

  // A pasted link replaces the text and is looked up at once. Any other text
  // goes where the cursor is, as in every text box.
  const handleSearchPaste = useCallback((e) => {
    const pasted = (e.clipboardData || window.clipboardData).getData('text');
    const cleaned = pasted.trim().replace(/^["']+|["']+$/g, '');
    e.preventDefault();
    if (detectMarketLink(cleaned).type !== 'TEXT') {
      setSearchInput(cleaned);
      runLookup(cleaned, true);
      return;
    }
    const box = e.target;
    const [from, to] = [box.selectionStart, box.selectionEnd];
    const text = pasted.replace(/\s*[\r\n]+\s*/g, ' ');
    flushSync(() => setSearchInput(box.value.slice(0, from) + text + box.value.slice(to)));
    box.setSelectionRange(from + text.length, from + text.length);
  }, [runLookup]);

  const handleClearSearch = useCallback(() => {
    clearLookup();
    setSearchInput('');
  }, [clearLookup]);

  /** As if the user had pasted `text`, a link or an ID. */
  const search = useCallback((text) => {
    setActiveTab('scanner');
    setSearchInput(text);
    runLookup(text, true);
  }, [runLookup]);
  /** Open a market that a message names. */
  const openMarket = useCallback((id) => search(String(id)), [search]);

  // "Show them" for the matches that the filters hide holds until the search is
  // cleared or the filters change
  const limits = limitsKey(filters);
  const [shownDespite, setShownDespite] = useState(null); // the filters it was clicked for
  if (shownDespite != null && (!words || shownDespite !== limits)) setShownDespite(null);
  const showHidden = shownDespite != null;
  // The same for those that are only partly inside the price limits
  const [partlyFor, setPartlyFor] = useState(null);
  if (partlyFor != null && partlyFor !== limits) setPartlyFor(null);
  const showPartly = partlyFor != null;

  // First the search, then the filters: what they hide is counted
  const unloaded = words ? open.markets : NO_MARKETS;
  // The same as long as the user changes nothing
  const listKey = JSON.stringify([limits, words, showHidden, showPartly, detection?.extracted, detection?.marketSlug]);
  const { filteredMarkets, passing, kept, hidden, partly, filteredAt, madeOf } = useMemo(() => {
    const now = Math.max(marketsVersion.at, minute);
    lastFilteredSourceRef.current = loaded;
    if (nothingFound) return { filteredMarkets: NO_MARKETS, passing: NO_MARKETS, kept: null, hidden: 0, partly: 0, filteredAt: now, madeOf: loaded.length };
    const matching = words ? [...searchMarkets(loaded, words), ...searchMarkets(unloaded, words)] : loaded;
    const pass = (by) => splitAndSort({
      markets: matching,
      filters: by,
      lookupState: { isLookupActive, fetchedMarkets: linked.markets, foundInLoadedId, foundIds },
      portfolio: { hasPortfolio, isMarketHeld },
      now,
      showPartly,
    });
    let { passing, partly } = pass(filters);
    // Those partly inside the price limits are counted apart, unless all are shown
    let count = words ? matching.length - passing.length - (showHidden || showPartly ? 0 : partly.length) : 0;
    if (showHidden) {
      partly = NO_MARKETS;
      if (count > 0) ({ passing } = pass(withoutLimits(filters)));
    }
    let partlyCount = partly.length;

    // The open market stays, wherever the order puts it
    let kept = null;
    const isOpen = (m) => m.id === openId;
    const inList = openId == null ? undefined : passing.find(isOpen);
    if (inList) openRef.current = { id: openId, listKey, market: inList };
    else if (openId == null || openRef.current?.id !== openId || openRef.current.listKey !== listKey) openRef.current = null;
    else {
      kept = loaded.find(isOpen) ?? unloaded.find(isOpen) ?? openRef.current.market;
      openRef.current = { ...openRef.current, market: kept };
      if (partly.some(isOpen)) partlyCount--;
      else if (matching.some(isOpen) && !showHidden) count--;
    }
    return { filteredMarkets: kept ? sortMarkets([...passing, kept], filters, { isLookupActive, foundInLoadedId, foundIds }, now) : passing, passing, kept, hidden: Math.max(0, count), partly: partlyCount, filteredAt: now, madeOf: loaded.length };
  }, [loaded, marketsVersion, minute, words, unloaded, showHidden, showPartly, filters, nothingFound, isLookupActive, linked.markets, foundInLoadedId, foundIds, openId, listKey, hasPortfolio, isMarketHeld]);

  // What left the list by itself, and why
  const watched = madeOf > 0 && !nothingFound && fetchedMarkets.length === 0;
  const limitsNow = showHidden ? withoutLimits(filters) : filters;
  const limitOn = (m) => { const code = makeFilter(limitsNow, portfolio, filteredAt)(m); return showPartly && isPartlyInside(code) ? null : code; };
  const gone = useListWatch({ key: watched ? listKey : null, markets: passing, open: kept }, {
    openId,
    find: (id) => lastFilteredSourceRef.current.find((m) => m.id === id) ?? unloaded.find((m) => m.id === id),
    keptOutBy: (m) => limitOn(m) ?? (words && searchMarkets([m], words).length === 0 ? 'words' : null),
    filters: limitsNow,
  });
  useEffect(() => { awayRef.current = gone.away; keepLive(onScreenRef.current); }, [gone.away, keepLive]);
  const openAnswer = gone.answers.get(openId);
  useEffect(() => { if (openAnswer?.closed) closeEverywhere(openId, openAnswer.result); }, [openAnswer, openId, closeEverywhere]);

  // What else its panel says: about its result, and what the website changed
  const openFact = openId == null ? undefined : factOf(results.facts, { id: openId });
  const openNews = useMemo(() => ({
    place: gone.open,
    status: ['proposed', 'disputed'].includes(openAnswer?.status) ? openAnswer.status : null,
    prices: openFact?.prices,
    changes: openFact?.changes,
  }), [gone.open, openAnswer, openFact]);
  const { seen } = results;
  useEffect(() => (openId == null ? undefined : () => seen(openId)), [openId, seen]);

  let empty;
  if (nothingFound) {
    empty = (
      <LookupMessage
        lookup={lookup} loaded={rawMarkets} open={open} all={checkAll}
        onOpenEvent={(slug) => search(`https://polymarket.com/event/${slug}`)}
        onCheckAll={() => setCheckAllFor(detection.extracted)}
        onDownloadAgain={() => openList.retry()}
        onRetry={() => runLookup(searchInput, true)}
      />
    );
  } else if (gone.last) {
    empty = <>No markets match your filters any more. The last one left at {whenText(gone.last.at)}: <LeftMarket market={gone.last} onOpen={openMarket} /></>;
  } else if (words) empty = noMatchText({ open, hidden: hidden + (showPartly ? 0 : partly) });
  else if (madeOf === 0) empty = loading || rawMarkets.length > 0 ? 'Loading markets…' : 'No markets are loaded.';
  // With only one gone, the empty table says all there is to say
  const left = gone.last && gone.left.length === 1 ? NO_MARKETS : gone.left;

  const handleFiltersChange = useCallback((updater) => {
    setFilters(updater);
  }, []);

  return (
    <div className="h-screen flex flex-col bg-gray-950 text-gray-100">
      {/* Top Bar */}
      <header className="flex flex-wrap xl:flex-nowrap gap-y-2 items-center justify-between px-4 py-3 bg-gray-900 border-b border-gray-800">
        {/* The status has a line of its own that is as wide as the one above, so its long texts take no room from the search box */}
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-lg leading-tight font-bold text-emerald-400">Polymarket Scanner</h1>
            <span className="text-xs text-gray-500">
              {rawMarkets.length} markets loaded
            </span>
          </div>
          <div className="flex w-0 min-w-full">
            <PriceStatus enabled={autoRefreshEnabled} ws={wsStatus} listAt={listAt} getLive={dataTimes?.live} />
          </div>
        </div>

        {/* Search Bar */}
        <div className="flex-1 min-w-64 xl:min-w-0 max-w-2xl mx-4 relative">
          <input
            type="text"
            placeholder="Search markets or paste a Polymarket link..."
            value={searchInput}
            onChange={handleSearchChange}
            onPaste={handleSearchPaste}
            className="w-full bg-gray-800 border border-gray-700 rounded px-3 py-1.5 pr-8 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-emerald-500"
          />
          {searchInput && (
            <button
              onClick={handleClearSearch}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300 text-sm leading-none"
              title="Clear search"
            >
              ✕
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 ml-auto">
          {/* Auto-refresh toggle */}
          <button
            onClick={toggleAutoRefresh}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
              autoRefreshEnabled
                ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-600/40 hover:bg-emerald-600/30'
                : 'bg-gray-800 text-gray-400 border border-gray-700 hover:text-gray-200 hover:border-gray-600'
            }`}
            title={autoRefreshEnabled ? 'Auto-refresh ON — click to disable' : 'Auto-refresh OFF — click to enable'}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2" />
            </svg>
            {autoRefreshEnabled ? 'Auto' : 'Auto off'}
          </button>
          {/* Tab switcher */}
          <div className="flex bg-gray-800 rounded-lg p-0.5">
            <button
              onClick={() => setActiveTab('scanner')}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                activeTab === 'scanner' ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-gray-200'
              }`}
            >
              Scanner
            </button>
            <button
              onClick={() => setActiveTab('portfolio')}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors flex items-center gap-1.5 ${
                activeTab === 'portfolio' ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-gray-200'
              }`}
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12V7H5a2 2 0 0 1 0-4h14v4" />
                <path d="M3 5v14a2 2 0 0 0 2 2h16v-5" />
                <path d="M18 12a2 2 0 0 0 0 4h4v-4Z" />
              </svg>
              Portfolio
              {portfolio.hasPortfolio && (
                <span className="bg-emerald-600 text-white text-[9px] px-1 rounded-full">
                  {portfolio.allPositions.length}
                </span>
              )}
            </button>
            <button
              onClick={() => setActiveTab('estimates')}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                activeTab === 'estimates' ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-gray-200'
              }`}
            >
              My Estimates
            </button>
          </div>

          <ListStatus listAt={listAt} failures={failures} partial={partial} enabled={autoRefreshEnabled} getNextAt={dataTimes?.nextRefreshAt} />
          <button
            onClick={refreshAll}
            disabled={loading}
            className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-sm font-medium disabled:opacity-50 transition-colors"
          >
            {loading ? `Loading... (${progress.toLocaleString()})` : 'Refresh'}
          </button>
          <History list={history} unread={unread} open={historyOpen} onToggle={setHistoryOpen} onRead={messages.readAll} onOpen={openMarket} results={results} />
        </div>
      </header>

      <NotSaved setting={AUTO_KEY} label="Auto" className="shrink-0 px-4 py-1.5 text-right bg-gray-900 border-b border-gray-800" />
      <OwnServerBar />
      <PauseBar pauses={pauses} refused={refused} enabled={autoRefreshEnabled} getNextAt={dataTimes?.nextRefreshAt} onTry={refreshAll} trying={loading} />
      {error && !(refused && (pauses.any || !autoRefreshEnabled)) && (
        <div className="px-4 py-2 bg-red-900/50 text-red-300 text-sm border-b border-red-800">
          Error: {error}
        </div>
      )}

      <ExportReminder reminder={backup.reminder} onExport={backup.exportNow} />

      {/* Main Content */}
      {activeTab === 'scanner' ? (
        <div className="flex flex-1 overflow-hidden">
          <FilterPanel
            filters={filters}
            setFilters={handleFiltersChange}
            categories={ALL_CATEGORIES}
            hasPortfolio={portfolio.hasPortfolio}
          />
          <PortfolioProvider value={portfolio.rowContext} details={portfolio}>
            <ErrorBoundary name="ResultsTable">
              <div className="flex-1 flex flex-col min-w-0">
                {words && (
                  <SearchStatus
                    words={words}
                    open={open}
                    searched={rawMarkets.length + open.markets.length}
                    hidden={hidden}
                    showHidden={showHidden}
                    onShowHidden={(show) => setShownDespite(show ? limits : null)}
                    onRetry={() => openList.retry()}
                  />
                )}
                <PartlyInside count={partly} shown={showPartly} onShow={(show) => setPartlyFor(show ? limits : null)} />
                {!nothingFound && LOOKUP_NOTES[lookupProblem] && (
                  <div role="status" data-lookup-note className="shrink-0 px-4 py-1.5 bg-gray-900 border-b border-gray-800 text-xs text-amber-200">{LOOKUP_NOTES[lookupProblem]}</div>
                )}
                <OldPrices enabled={autoRefreshEnabled} connected={wsStatus === 'connected'} loaded={rawMarkets.length} filters={filters} listAt={listAt} />
                {gone.narrow && <LeftLine left={left} onOpen={openMarket} onClose={gone.dismiss} />}
                <ResultsTable
                  markets={filteredMarkets}
                  lookupState={lookup}
                  onClearSearch={handleClearSearch}
                  filters={filters}
                  showEvents={Boolean(words)}
                  empty={empty}
                  openNews={openNews}
                  onOpenChange={setOpenId}
                  leaderboardReady={leaderboardReady}
                  priceFlashes={priceFlashes}
                  onVisibleMarkets={keepLive}
                />
              </div>
            </ErrorBoundary>
          </PortfolioProvider>
        </div>
      ) : activeTab === 'estimates' ? (
        <ErrorBoundary name="EstimatesPage">
          <Suspense fallback={<div className="flex-1 flex items-center justify-center text-gray-500">Loading your estimates...</div>}>
            <EstimatesPage outcomes={results} backup={backup} />
          </Suspense>
        </ErrorBoundary>
      ) : (
        <ErrorBoundary name="PortfolioDashboard">
          <Suspense fallback={<div className="flex-1 flex items-center justify-center text-gray-500">Loading portfolio...</div>}>
            <PortfolioDashboard portfolio={portfolio} facts={results.facts} listAt={listAt} priceTime={dataTimes?.priceTime} />
          </Suspense>
        </ErrorBoundary>
      )}

      <PopUps popups={popups} onOpen={openMarket} onShowHistory={() => setHistoryOpen(true)} onClose={messages.close} />
    </div>
  );
}

export default App;
