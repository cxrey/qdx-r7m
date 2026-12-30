import { useEffect, useRef, useState } from 'react';
import { fetchClosedMarkets, fetchMarketsNow } from '../api';
import { outcomeOf } from '../utils/outcomes';

const ASK_AGAIN_MS = 60_000;

/**
 * Asks the website whether markets have closed: at once, and every minute until
 * they have a result. While the open one is open, also whether a result of it
 * has been proposed. At once again when either argument changes: the open
 * market that is not in the lists any more has probably just closed.
 *
 * @param {string|null} openId — the open market
 * @param {string} unlisted — the IDs of others, joined with commas
 * @returns {Map<string, { closed: boolean, result: string|null, status?: string|null, failed?: boolean }>}
 *   the answers by ID; `status`: 'proposed' or 'disputed' while that is so; `failed`: there was none yet
 */
export function useClosedMarkets(openId, unlisted) {
  const [answers, setAnswers] = useState(() => new Map());
  const answersRef = useRef(answers);
  answersRef.current = answers;

  useEffect(() => {
    const ids = [...new Set([openId, ...unlisted.split(',')])].filter(Boolean);
    if (ids.length === 0) return undefined;
    let current = true;
    let timer = null;
    const note = (entries) => { if (current) setAnswers((prev) => new Map([...prev, ...entries])); };
    const ask = async () => {
      const waiting = ids.filter((id) => !answersRef.current.get(id)?.result).slice(0, 100); // as many as one request takes
      if (waiting.length > 0) {
        try {
          const found = new Map((await fetchClosedMarkets(waiting)).map((raw) => [String(raw.id), raw]));
          const status = waiting.includes(openId) && !found.has(openId) ? (await fetchMarketsNow({ ids: [openId], closed: false }))[0]?.umaResolutionStatus : null;
          note(waiting.map((id) => [id, { closed: found.has(id), result: outcomeOf(found.get(id)), status: id === openId ? status ?? null : null }]));
        } catch (e) {
          console.warn('[useClosedMarkets] Could not ask about', waiting.join(), e.message);
          note(waiting.filter((id) => !answersRef.current.has(id)).map((id) => [id, { closed: false, result: null, failed: true }]));
        }
      }
      if (current) timer = setTimeout(ask, ASK_AGAIN_MS);
    };
    ask();
    return () => { current = false; clearTimeout(timer); };
  }, [openId, unlisted]);

  return answers;
}
