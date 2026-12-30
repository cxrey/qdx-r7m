import { useCallback, useEffect, useRef, useState } from 'react';
import { getEstimates, saveEstimate } from '../estimates';
import { lostEstimateText } from '../messageText';
import { messages } from '../messages';

/** How long the slider must rest before its value counts as an estimate. */
const REST_MS = 1000;

/**
 * Saves the user's estimates for a market as they are entered.
 *
 * `enter` notes each new slider value with the market as shown at that moment.
 * `rest` says the user has let go of the slider: the last value is saved a
 * second later. `flush` saves it straight away, as do closing the panel and
 * leaving the page. Values passed while dragging are not estimates.
 */
export function useSavedEstimate(marketId) {
  const [saved, setSaved] = useState(() => ({ record: getEstimates(marketId), failed: false, now: false }));
  const entered = useRef(null);
  const timer = useRef(null);

  /** `closing`: nobody will see here that it failed, so a message says it. */
  const save = useCallback((closing) => {
    clearTimeout(timer.current);
    if (!entered.current) return;
    const { market, ...estimate } = entered.current;
    entered.current = null;
    const record = saveEstimate(market, estimate, (reason) => {
      if (closing) messages.now({ kind: 'estimate-lost', market: market.id, text: lostEstimateText(market, estimate, reason), reason, pop: true, stays: true });
    });
    setSaved((prev) => ({ record: record ?? prev.record, failed: !record, now: true }));
  }, []);
  const flush = useCallback(() => save(false), [save]);

  const rest = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, REST_MS);
  }, [flush]);

  /** @param {boolean} moving — still being dragged: wait for `rest` */
  const enter = useCallback((market, yes, side, moving) => {
    entered.current = { market, yes, side, at: Date.now() };
    if (moving) clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHidden);
      save(true);
    };
  }, [flush, save]);

  return { ...saved, enter, rest, flush };
}
