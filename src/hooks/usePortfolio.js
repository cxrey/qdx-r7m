import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  fetchPositions,
  normalizePosition,
  matchPositionsToMarkets,
  getStoredWallet,
  setStoredWallet,
  getManualPositions,
  addManualPosition as addManualPosStorage,
  removeManualPosition as removeManualPosStorage,
  getCachedPositions,
  setCachedPositions,
  onManualPositionsChange,
  onStoredWalletChange,
  pricesFromGammaMarket,
  isSettled,
  shareLimit,
  unloadedManualMarketIds,
  unloadedWalletConditions,
  priceManualPosition,
  findHeldMarkets,
  sameHeldMarkets,
  holdingsKey,
  repriceWalletPosition,
} from '../PortfolioEngine';
import { fetchMarketById, fetchMarketsNow } from '../api';
import { notePrice } from '../priceMemory';
import { whyNotStored } from '../storageFailure';

const REFRESH_INTERVAL = 5 * 60 * 1000; // 5 minutes
const MARKETS_PER_REQUEST = 50; // condition IDs are long, and so is the address

export function usePortfolio(loadedMarkets) {
  const [walletAddress, setWalletAddress] = useState(getStoredWallet);
  const [walletPositions, setWalletPositions] = useState([]);
  const [manualPositions, setManualPositions] = useState(getManualPositions);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [lastRefresh, setLastRefresh] = useState(null); // last complete one, for this wallet
  // False until this wallet's positions are fully loaded, and from a failed
  // refresh until the next complete one
  const [positionsCurrent, setPositionsCurrent] = useState(false);
  const refreshTimerRef = useRef(null);
  const loadedMarketsRef = useRef(loadedMarkets);
  loadedMarketsRef.current = loadedMarkets;

  const walletRef = useRef(walletAddress);
  walletRef.current = walletAddress;

  // The wallet that another tab uses now, null when it disconnected this one,
  // undefined while it is the same
  const [otherWallet, setOtherWallet] = useState(undefined);
  useEffect(() => onStoredWalletChange(() => {
    const stored = getStoredWallet();
    setOtherWallet(stored?.toLowerCase() === walletRef.current?.toLowerCase() ? undefined : stored);
  }), []);

  // Positions, errors and refresh state belong to one wallet
  const switchWallet = useCallback((address) => {
    setStoredWallet(address);
    setWalletAddress(address);
    setOtherWallet(undefined);
    setWalletPositions([]);
    setPositionsCurrent(false);
    setLastRefresh(null);
    setLoading(false);
    setError(null);
  }, []);

  // Connect wallet
  const connectWallet = switchWallet;

  // Disconnect wallet
  const disconnectWallet = useCallback(() => switchWallet(null), [switchWallet]);

  // Fetch positions from API. When it fails, the last known positions stay:
  // an empty list would read as $0 of exposure.
  const refreshPositions = useCallback(async () => {
    if (!walletAddress) return;
    setLoading(true);
    setError(null);
    const failed = (message) => { setError(message); setPositionsCurrent(false); };
    try {
      const result = await fetchPositions(walletAddress);
      // Another wallet was connected meanwhile: these are not its positions
      if (walletRef.current !== walletAddress) return;
      if (result.error) {
        failed(result.error);
      } else {
        const normalized = result.positions.map(normalizePosition);
        const matched = matchPositionsToMarkets(normalized, loadedMarketsRef.current);
        if (result.incomplete) {
          failed(result.incomplete);
          setWalletPositions((prev) => (prev.length > 0 ? prev : matched));
        } else {
          setWalletPositions(matched);
          setCachedPositions(matched, walletAddress);
          setPositionsCurrent(true);
          setLastRefresh(new Date());
        }
      }
    } catch (e) {
      if (walletRef.current === walletAddress) failed(e.message || 'Failed to fetch positions');
    } finally {
      if (walletRef.current === walletAddress) setLoading(false);
    }
  }, [walletAddress]);

  // Each time markets are added or removed, look the positions up in the new
  // list. Until the wallet's own have arrived, the cached ones stand in.
  useEffect(() => {
    if (!walletAddress || loadedMarkets.length === 0) return;
    setWalletPositions((prev) => {
      const known = prev.length > 0 ? prev : getCachedPositions(walletAddress) ?? [];
      return known.length > 0 ? matchPositionsToMarkets(known.map((p) => ({ ...p })), loadedMarketsRef.current) : prev;
    });
  }, [walletAddress, loadedMarkets.length]);

  // Download them once the first markets are there
  const hasMarkets = loadedMarkets.length > 0;
  useEffect(() => {
    if (hasMarkets) refreshPositions();
  }, [hasMarkets, refreshPositions]);

  // Auto-refresh timer
  useEffect(() => {
    if (!walletAddress) return;
    refreshTimerRef.current = setInterval(() => {
      refreshPositions();
    }, REFRESH_INTERVAL);
    return () => clearInterval(refreshTimerRef.current);
  }, [walletAddress, refreshPositions]);

  useEffect(() => onManualPositionsChange(() => setManualPositions(getManualPositions())), []);

  // Both return whether the browser stored the change. `onFailure` gets the
  // reason, a sentence for the user, if it did not.
  const addManualPosition = useCallback((position, onFailure) => {
    try {
      setManualPositions(addManualPosStorage(position));
      return true;
    } catch (e) {
      onFailure?.(whyNotStored(e));
      return false;
    }
  }, []);

  /** `position`: one of `manualPositions` */
  const removeManualPosition = useCallback((position, onFailure) => {
    try {
      setManualPositions(removeManualPosStorage(position));
      return true;
    } catch (e) {
      onFailure?.(whyNotStored(e));
      return false;
    }
  }, []);

  // The CURRENT objects of just the markets positions are in. Price ticks
  // (at most once a second) replace changed market objects (Immer), so this
  // is re-found whenever the markets array changes — one pass, and no work
  // at all without positions.
  // Keeps the previous lookup while no held market changed, so a tick on a
  // market nobody holds leaves allPositions untouched.
  // A ref, not state adjusted during render: that loops forever if a caller
  // passes a fresh markets array each render. Worst case for the ref (a
  // discarded render) is reusing an equivalent lookup.
  const heldLookupRef = useRef(null);
  const heldLookup = useMemo(() => {
    const found = findHeldMarkets(walletPositions, manualPositions, loadedMarkets);
    const prev = heldLookupRef.current;
    heldLookupRef.current = prev && sameHeldMarkets(prev, found) ? prev : found;
    return heldLookupRef.current;
  }, [walletPositions, manualPositions, loadedMarkets]);

  // Positions whose market isn't in the catalog (resolved, or in an event under
  // the volume floor) would show the price saved when they were added, or the
  // one in the wallet's list, which is the middle of any two offers. Look those
  // markets up directly instead: by ID, which finds closed ones too, or for the
  // wallet by condition ID. What a market paid is final, so it is fetched once;
  // the others are fetched again on the portfolio refresh interval.
  const [lookedUpPrices, setLookedUpPrices] = useState(() => new Map());
  const lookedUpRef = useRef(lookedUpPrices);
  lookedUpRef.current = lookedUpPrices;
  const [lookupTick, setLookupTick] = useState(0);
  const keepLookedUp = useCallback((found) => {
    if (found.length === 0) return;
    const pricedAt = Date.now();
    const next = new Map(lookedUpRef.current);
    for (const [id, prices] of found) {
      next.set(id, { ...prices, pricedAt });
      if (!prices.closed) notePrice(id, prices.yesPrice, pricedAt);
    }
    lookedUpRef.current = next;
    setLookedUpPrices(next);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setLookupTick((n) => n + 1), REFRESH_INTERVAL);
    return () => clearInterval(timer);
  }, []);

  // A string, so only a change in WHICH markets are unloaded re-runs the
  // lookup effect below
  const unloadedIdsKey = useMemo(
    () => unloadedManualMarketIds(manualPositions, heldLookup).join('\n'),
    [manualPositions, heldLookup],
  );
  const catalogSize = loadedMarkets.length;

  useEffect(() => {
    // Before the catalog loads, every market would look unloaded
    if (catalogSize === 0 || !unloadedIdsKey) return;
    const ids = unloadedIdsKey.split('\n').filter((id) => !isSettled(lookedUpRef.current.get(id)));
    if (ids.length === 0) return;

    const ctrl = new AbortController();
    Promise.allSettled(ids.map((id) => fetchMarketById(id, ctrl.signal)))
      .then((results) => {
        if (ctrl.signal.aborted) return;
        const failed = results.find((r) => r.status === 'rejected');
        if (failed) console.warn('[usePortfolio] Could not look up every price:', failed.reason.message);
        const found = results.map((r, i) => [ids[i], pricesFromGammaMarket(r.value?.markets?.[0])]).filter(([, prices]) => prices);
        keepLookedUp(found);
      });
    return () => ctrl.abort();
  }, [unloadedIdsKey, catalogSize, lookupTick, keepLookedUp]);

  const unloadedConditionsKey = useMemo(
    () => unloadedWalletConditions(walletPositions, heldLookup).join('\n'),
    [walletPositions, heldLookup],
  );

  useEffect(() => {
    if (catalogSize === 0 || !unloadedConditionsKey) return undefined;
    const ctrl = new AbortController();
    (async () => {
      let left = unloadedConditionsKey.split('\n').filter((id) => !isSettled(lookedUpRef.current.get(id)));
      const answered = new Set();
      for (const closed of [false, true]) {
        for (let i = 0; i < left.length; i += MARKETS_PER_REQUEST) {
          const raws = await fetchMarketsNow({ conditionIds: left.slice(i, i + MARKETS_PER_REQUEST), closed }, ctrl.signal);
          if (ctrl.signal.aborted) return;
          const found = raws.map((raw) => [String(raw.conditionId).toLowerCase(), pricesFromGammaMarket(raw)]);
          for (const [id] of found) answered.add(id);
          keepLookedUp(found);
        }
        left = left.filter((id) => !answered.has(id));
      }
    })().catch((e) => { if (!ctrl.signal.aborted) console.warn('[usePortfolio] Could not look up every market of the wallet:', e.message); });
    return () => ctrl.abort();
  }, [unloadedConditionsKey, catalogSize, lookupTick, keepLookedUp]);

  // Everything held, each priced from its market's current object. One entered
  // by hand on a side the wallet holds too is the same holding: the wallet's
  // counts, and the other is only listed, so that it can be removed.
  const [allPositions, countedInWallet] = useMemo(() => {
    const sideKey = (p) => `${p.market.id}|${p.side}`;
    const listed = (p) => ({ ...p, inList: heldLookup.byId.has(String(p.market.id)) }); // for positionPriceText
    const wallet = walletPositions.map((p) => listed(repriceWalletPosition(p, heldLookup, lookedUpPrices)));
    const inWallet = new Set(wallet.map(sideKey));
    const byHand = manualPositions.map((mp) => ({ ...listed(priceManualPosition(mp, heldLookup, lookedUpPrices)), stored: mp }));
    return [
      [...wallet, ...byHand.filter((p) => !inWallet.has(sideKey(p)))],
      byHand.filter((p) => inWallet.has(sideKey(p))),
    ];
  }, [walletPositions, manualPositions, heldLookup, lookedUpPrices]);

  // Holdings as table rows see them: market, side, size. Keyed by content, so
  // the row-facing values below keep their identity across price ticks —
  // rows re-render when what you hold changes, not when its price moves.
  const holdingsJson = useMemo(() => holdingsKey(allPositions), [allPositions]);
  const holdings = useMemo(
    () => JSON.parse(holdingsJson).map(([marketId, side, size, source]) => ({ marketId, side, size, source })),
    [holdingsJson],
  );

  // O(1) set of held market IDs for fast filter checks
  const heldMarketIds = useMemo(() => new Set(holdings.map((h) => h.marketId)), [holdings]);

  // A held market's side and size (not prices — use allPositions for those)
  const getHeldPosition = useCallback((marketId) => {
    return holdings.find((h) => h.marketId === String(marketId)) || null;
  }, [holdings]);

  // The shares held on each side of a market. Shares whose side is not known count on both.
  const heldShares = useCallback((market) => {
    const held = holdings.filter((h) => h.marketId === String(market.id));
    const on = (side) => held.reduce((sum, h) => sum + (h.side === side || h.side == null ? h.size || 0 : 0), 0);
    return { yes: on('YES'), no: on('NO') };
  }, [holdings]);

  // O(1) check — use this in hot paths (filtering)
  const isMarketHeld = useCallback((marketId) => {
    return heldMarketIds.has(String(marketId));
  }, [heldMarketIds]);

  const hasPortfolio = allPositions.length > 0;

  // What table rows read from PortfolioContext. Stable across price ticks
  // (see holdings above); the full portfolio, which does change with
  // prices, goes to the detail panel through its own context.
  const rowContext = useMemo(() => ({
    hasPortfolio, isMarketHeld, getHeldPosition, heldShares, addManualPosition,
  }), [hasPortfolio, isMarketHeld, getHeldPosition, heldShares, addManualPosition]);

  // Summary stats
  const summary = useMemo(() => {
    // Holdings without a reliable price are left out of value and P&L, and
    // listed separately for the exposure limit, with what a share counts as
    // there (see applyPortfolioConstraints). One without an entry price is left
    // out of P&L.
    const priced = allPositions.filter((p) => !p.priceUnavailable);
    const unpriced = allPositions.filter((p) => p.priceUnavailable)
      .map((p) => ({ question: p.market.question, shares: p.size || 0, at: shareLimit(p) }));
    const sum = (positions, field) => positions.reduce((s, p) => s + (p[field] || 0), 0);
    const withPnl = priced.filter((p) => p.entryPrice != null);
    const largestPosition = priced.reduce((a, p) => ((p.currentValue || 0) > (a?.currentValue || 0) ? p : a), null);

    return {
      totalPositions: allPositions.length,
      unpriced,
      totalValue: sum(priced, 'currentValue'),
      yesValue: sum(priced.filter((p) => p.side === 'YES'), 'currentValue'),
      noValue: sum(priced.filter((p) => p.side === 'NO'), 'currentValue'),
      totalPnl: sum(withPnl, 'unrealizedPnl'),
      withPnl: withPnl.length,
      inProfit: withPnl.filter((p) => p.unrealizedPnl > 0).length,
      largestPosition,
    };
  }, [allPositions]);

  // Why no bet can be sized against this portfolio right now (null = it can).
  // Without a wallet there is nothing to load.
  let noBetReason = null;
  if (walletAddress && !positionsCurrent) {
    noBetReason = error
      ? `Your portfolio is out of date: ${error} Refresh it in the Portfolio tab.`
      : 'Your portfolio is still loading.';
  }

  // Memoize the return object so PortfolioContext consumers don't re-render
  // when the parent re-renders but no portfolio data actually changed.
  // Every field below is already reference-stable (useState, useCallback, useMemo).
  return useMemo(() => ({
    walletAddress,
    otherWallet,
    connectWallet,
    disconnectWallet,
    loading,
    error,
    lastRefresh,
    refreshPositions,
    allPositions,
    countedInWallet,
    walletPositions,
    manualPositions,
    addManualPosition,
    removeManualPosition,
    summary,
    noBetReason,
    heldShares,
    getHeldPosition,
    isMarketHeld,
    heldMarketIds,
    hasPortfolio,
    rowContext,
  }), [
    walletAddress, otherWallet, connectWallet, disconnectWallet, loading, error,
    lastRefresh, refreshPositions, allPositions, countedInWallet, walletPositions,
    manualPositions, addManualPosition, removeManualPosition, summary, noBetReason,
    heldShares, getHeldPosition, isMarketHeld, heldMarketIds, hasPortfolio, rowContext,
  ]);
}
