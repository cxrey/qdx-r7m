import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { fetchClosedMarkets } from '../api';
import { onEstimatesChange } from '../estimates';
import { onJournalChange } from '../KellyEngine';
import { messages } from '../messages';
import { onManualPositionsChange } from '../PortfolioEngine';
import { createResultWatch } from '../resultWatch';

const CHECK_EVERY_MS = 5 * 60_000;
const TICK_MS = 5_000;
const SLEPT_MS = 2 * 60_000;    // hidden tabs tick once a minute
const OTHER_TAB_MS = 3_000;     // what a hidden tab sees change, a visible one takes note of first

/**
 * Finds out how the user's markets resolved, tells the user, and records it for
 * the estimates: when the app starts, every five minutes, after the computer
 * slept, and when `check` is called. Sends nothing while there is nothing to ask.
 *
 * @param {object} portfolio — from usePortfolio
 * @returns {{ checking, failed, checkedAt, any, check, resolvedLive }}
 */
export function useResultWatch({ allPositions, heldMarketIds, walletAddress, noBetReason, error, refreshPositions }) {
  const [watch] = useState(() => createResultWatch({ messages, lookup: fetchClosedMarkets }));
  const state = useSyncExternalStore(watch.listen, watch.getState);
  const [checking, setChecking] = useState(false);

  // The wallet's list is complete when nothing speaks against sizing a bet by it
  const nowRef = useRef(null);
  nowRef.current = { positions: allPositions, wallet: walletAddress && noBetReason ? undefined : walletAddress ?? null };
  const checkedRef = useRef(null);

  const check = useCallback(async () => {
    checkedRef.current = Date.now();
    setChecking(true);
    await watch.check(nowRef.current);
    setChecking(false);
  }, [watch]);

  // First when the wallet's positions are there, or could not be downloaded
  const ready = !walletAddress || !noBetReason || Boolean(error);
  useEffect(() => {
    if (!ready || checkedRef.current != null) return undefined;
    const first = setTimeout(check, 0);
    return () => clearTimeout(first);
  }, [ready, check]);

  useEffect(() => {
    let last = Date.now();
    const lookAgain = async () => {
      watch.woke();
      await refreshPositions();
      setTimeout(check, 0); // the positions are in the state by then
    };
    const tick = () => {
      const slept = Date.now() - last > SLEPT_MS;
      last = Date.now();
      if (slept) lookAgain();
    };
    const timers = [setInterval(check, CHECK_EVERY_MS), setInterval(tick, TICK_MS)];
    document.addEventListener('visibilitychange', tick);
    return () => { timers.forEach(clearInterval); document.removeEventListener('visibilitychange', tick); };
  }, [watch, check, refreshPositions]);

  // Take note of what the user enters, buys or imports
  useEffect(() => {
    let timer = null;
    let imported = false;
    const note = () => { timer ??= setTimeout(() => {
      timer = null;
      if (imported) watch.imported();
      imported = false;
      watch.note(nowRef.current.positions);
    }, document.hidden ? OTHER_TAB_MS : 0); };
    const onImport = (e) => { if (e.key === null) { imported = true; note(); } };
    window.addEventListener('storage', onImport);
    const stops = [onEstimatesChange, onJournalChange, onManualPositionsChange].map((on) => on(note));
    return () => { clearTimeout(timer); window.removeEventListener('storage', onImport); stops.forEach((stop) => stop()); };
  }, [watch]);
  // Not before the first check, which knows whether the wallet's list is complete
  useEffect(() => { if (checkedRef.current != null) watch.note(nowRef.current.positions); }, [watch, heldMarketIds]);

  const resolvedLive = useCallback((marketId, result) => watch.live(nowRef.current.positions, marketId, result), [watch]);
  return { ...state, checking, check, resolvedLive };
}
