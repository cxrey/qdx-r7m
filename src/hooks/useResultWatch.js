import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { fetchClosedMarkets, fetchMarketsNow } from '../api';
import { onEstimatesChange } from '../estimates';
import { onJournalChange } from '../KellyEngine';
import { createMarketFacts } from '../marketFacts';
import { messages } from '../messages';
import { onManualPositionsChange } from '../PortfolioEngine';
import { createResultWatch } from '../resultWatch';
import { findYours, namesOf, yourMarkets } from '../yourMarkets';

const CHECK_EVERY_MS = 5 * 60_000;
const TICK_MS = 5_000;
const SLEPT_MS = 2 * 60_000;    // hidden tabs tick once a minute
const NEW_ONE_MS = 5_000;       // what is entered at once is asked about together
const OTHER_TAB_MS = 3_000;     // what a hidden tab sees change, a visible one takes note of first

/**
 * Finds out how the user's markets resolved and what the website changed about
 * them (see marketFacts.js), tells the user, and records it for the estimates: when the app starts, every five minutes, after the computer
 * slept, and when `check` is called. Sends nothing while there is nothing to ask.
 *
 * @param {object} portfolio — from usePortfolio
 * @param {object[]} loaded — the loaded markets
 * @returns {{ checking, failed, checkedAt, any, check, resolvedLive, facts, seen }}
 *   facts: what the website says about each, for `factOf`; seen(id): the panel that showed its changes has been closed
 */
export function useResultWatch({ allPositions, heldMarketIds, walletAddress, noBetReason, error, refreshPositions }, loaded) {
  const [{ watch, about }] = useState(() => {
    const about = createMarketFacts({ messages, ask: fetchMarketsNow, isSettled: (mine) => watch.knows(mine) });
    const watch = createResultWatch({ messages, lookup: fetchClosedMarkets, onSettled: (mine) => namesOf(mine).forEach(about.settled) });
    return { watch, about };
  });
  const state = useSyncExternalStore(watch.listen, watch.getState);
  const facts = useSyncExternalStore(about.listen, about.getState);
  const [checking, setChecking] = useState(false);

  // The wallet's list is complete when nothing speaks against sizing a bet by it
  const nowRef = useRef(null);
  nowRef.current = { positions: allPositions, wallet: walletAddress && noBetReason ? undefined : walletAddress ?? null };
  const loadedRef = useRef(null);
  loadedRef.current = loaded;
  const checkedRef = useRef(null);
  const lookForChanges = useCallback((onlyNew) => {
    const mine = yourMarkets(nowRef.current.positions);
    const control = loadedRef.current.find((m) => !m.closed && !findYours(mine, m));
    return about.check({ ...nowRef.current, control, onlyNew });
  }, [about]);

  const check = useCallback(async () => {
    checkedRef.current = Date.now();
    setChecking(true);
    await watch.check(nowRef.current);
    setChecking(false);
    await lookForChanges(false);
  }, [watch, lookForChanges]);

  // First when the wallet's positions are there, or could not be downloaded
  const ready = !walletAddress || !noBetReason || Boolean(error);
  useEffect(() => { if (ready && checkedRef.current == null) check(); }, [ready, check]);

  // After the computer slept, once the positions downloaded then are in `nowRef`:
  // React takes in changes in their order, so they are when `wokenAt` has changed
  const [wokenAt, setWokenAt] = useState(null);
  useEffect(() => { if (wokenAt != null) check(); }, [wokenAt, check]);

  useEffect(() => {
    let last = Date.now();
    const lookAgain = async () => {
      watch.woke();
      await refreshPositions();
      setWokenAt(Date.now());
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
    let newOnes = null;
    let imported = false;
    const note = () => { timer ??= setTimeout(() => {
      timer = null;
      newOnes ??= setTimeout(() => { newOnes = null; lookForChanges(true); }, NEW_ONE_MS);
      if (imported) watch.imported();
      imported = false;
      watch.note(nowRef.current.positions);
    }, document.hidden ? OTHER_TAB_MS : 0); };
    const onImport = (e) => { if (e.key === null) { imported = true; note(); } };
    window.addEventListener('storage', onImport);
    const stops = [onEstimatesChange, onJournalChange, onManualPositionsChange].map((on) => on(note));
    return () => { clearTimeout(timer); clearTimeout(newOnes); window.removeEventListener('storage', onImport); stops.forEach((stop) => stop()); };
  }, [watch, lookForChanges]);
  // Not before the first check, which knows whether the wallet's list is complete
  useEffect(() => { if (checkedRef.current != null) watch.note(nowRef.current.positions); }, [watch, heldMarketIds]);

  const resolvedLive = useCallback((marketId, result) => watch.live(nowRef.current.positions, marketId, result), [watch]);
  return { ...state, checking, check, resolvedLive, facts, seen: about.seen };
}
