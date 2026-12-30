import { useEffect, useState } from 'react';
import { clobPauseEnds, onClobRateLimitChange } from '../ApiHealthManager';
import { gammaPauseEnds, onGammaPause } from '../gammaPause';

const now = () => {
  const until = { booksUntil: clobPauseEnds(), listUntil: gammaPauseEnds() };
  return { ...until, any: Math.max(until.booksUntil, until.listUntil) > Date.now() };
};

/** Until when the website is left alone because it asked for fewer requests: { booksUntil, listUntil } in ms, and `any`: whether it is now. */
export function usePauses() {
  const [pauses, setPauses] = useState(now);
  useEffect(() => {
    const renew = () => setPauses(now());
    const stops = [onClobRateLimitChange(renew), onGammaPause(renew)];
    return () => stops.forEach((stop) => stop());
  }, []);
  // One more look when it ends
  useEffect(() => {
    if (!pauses.any) return undefined;
    const timer = setTimeout(() => setPauses(now()), Math.max(pauses.booksUntil, pauses.listUntil) - Date.now() + 1);
    return () => clearTimeout(timer);
  }, [pauses]);
  return pauses;
}
