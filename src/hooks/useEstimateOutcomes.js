import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchClosedMarkets } from '../api';
import { updateOutcomes } from '../estimates';

const CHECK_EVERY_MS = 5 * 60_000;

/**
 * Records how the markets the user estimated turned out: when the app starts,
 * every five minutes, and when `check` is called. Sends nothing while no
 * estimate is waiting for an outcome.
 */
export function useEstimateOutcomes() {
  const [state, setState] = useState({ checking: false, failed: false });
  const running = useRef(false);

  const check = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setState((prev) => ({ ...prev, checking: true }));
    const { failed } = await updateOutcomes(fetchClosedMarkets);
    running.current = false;
    setState({ checking: false, failed });
  }, []);

  useEffect(() => {
    const first = setTimeout(check, 0);
    const timer = setInterval(check, CHECK_EVERY_MS);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [check]);

  return { ...state, check };
}
