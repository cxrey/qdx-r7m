import { useCallback, useEffect, useRef, useState } from 'react';
import { plainPrice, whenText } from '../formatters';

const WAIT_MS = 10_000; // what is over by then is not said

const cents = (cost) => (cost * 100).toFixed(2);

/** What changed although nothing beside the bet shows it, or null. */
function hiddenCause(was, now) {
  if (was.settings !== now.settings) return 'Your settings changed in another tab.';
  if (was.holdings !== now.holdings) return 'Your holdings changed.';
  // It renews itself every 20 seconds, with its age beside it. So that needs words only when the bet is gone
  if (now.bet === 0 && now.book && was.book !== now.book && cents(was.cost) === cents(now.cost)) return 'The order book changed.';
  return null;
}

function costText(was, now) {
  if (cents(was) === cents(now)) return null;
  const [a, b] = [was, now].map((cost) => plainPrice(Math.round(cost * 1000) / 1000));
  return a === b ? `A share now costs ${plainPrice(now)}, it was ${plainPrice(was)}.` : `A share now costs ${b}, it was ${a}.`;
}

/**
 * What became of the suggested bet without the user's doing. A bet that is
 * another one because the price beside it is needs no words, so the last one of
 * those is what a later change is measured by.
 *
 * @param {object} now
 *   bet: whole dollars, 0 for none; cost: of a share, 0 to 1; settings, holdings: as text;
 *   book: the order book, or null while something else prevents a bet; blocked: whether the reason that there is none is said already;
 *   off: say nothing at all
 * @returns {[string|null, function]} the line, and what to call when the user changes something
 */
export function useBetChange({ bet, cost, settings, holdings, book, blocked, off }) {
  const base = useRef(null); // the bet before, and what it was made of
  const [line, setLine] = useState(null);
  const [shown, setShown] = useState(false);
  const [inputs, setInputs] = useState(0);
  const restart = useCallback(() => setInputs((n) => n + 1), []);

  useEffect(() => {
    const now = { bet, cost, settings, holdings, book, inputs };
    const was = base.current;
    const cause = was && hiddenCause(was, now);
    const isNew = !was || was.inputs !== inputs;
    if (off || isNew || bet === was.bet || (bet > 0 && !cause)) {
      base.current = !off && bet > 0 ? { ...now, at: null } : isNew || off ? null : was;
      setLine(null);
      return;
    }
    was.at ??= Date.now();
    const why = cause ?? (blocked ? null : costText(was.cost, cost));
    setLine([`Was $${was.bet.toLocaleString()} at ${whenText(was.at)}.`, why].filter(Boolean).join(' '));
  }, [bet, cost, settings, holdings, book, blocked, off, inputs]);

  const any = line != null;
  useEffect(() => {
    if (!any) return undefined;
    const timer = setTimeout(() => setShown(true), WAIT_MS);
    return () => { clearTimeout(timer); setShown(false); };
  }, [any]);

  return [shown ? line : null, restart];
}
