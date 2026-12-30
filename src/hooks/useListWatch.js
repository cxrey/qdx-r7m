import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ListWatch } from '../ListWatch';
import { UNKNOWN_REASON } from '../storageFailure';
import { closedReason, filterReason } from '../utils/listReasons';
import { useClosedMarkets } from './useClosedMarkets';

const NOTHING = { narrow: false, left: [], last: null, open: null, away: '', unlisted: '' };

/**
 * What to say about the markets that left the list, and about the open one that
 * does not pass any more. See ListWatch.
 *
 * @param {object} list — what ListWatch.see gets
 * @param {string|null} openId — the open market
 * @param {function} find — (marketId) => the market as it was when the list was made, or undefined when the app does not have it any more
 * @param {function} keptOutBy — (market) => what keeps it out of the list: a code of makeFilter, 'words', or null
 * @param {object} filters
 * @returns {{ narrow, left, last, open, away, answers, dismiss }}
 *   left, last: { id, question, at, reason }; open: a sentence for its panel, or null;
 *   away: the IDs of all that are not in the list, from the moment they left, as one text;
 *   answers: what the website says of the open market and of those the app does not have any more
 */
export function useListWatch({ key, markets, open }, { openId, find, keptOutBy, filters }) {
  const [watch] = useState(() => new ListWatch());
  const [said, setSaid] = useState(NOTHING);
  const answers = useClosedMarkets(openId, said.unlisted);
  const logged = useRef(new Set());

  /** { short, full, closed? }, or null while it is looked up */
  const reasonFor = ({ id, market }) => {
    const now = find(id);
    const answer = answers.get(id);
    const closed = now?.closed ? now : answer?.closed ? { ...market, result: answer.result } : null;
    if (closed) return { short: closedReason(closed), closed: true };
    const code = now && keptOutBy(now);
    if (code === 'words') return { short: 'its question and its event do not have your search words any more', full: 'This market no longer matches your search.' };
    if (code) {
      const { short, full } = filterReason(now, code, filters);
      return { short, full: `This market no longer passes your filters: ${full}.` };
    }
    if (!now && !answer) return null;
    if (!now && answer.failed) return { short: 'the reason could not be looked up yet', full: 'This market is no longer in the list. The reason could not be looked up yet.' };
    if (!logged.current.has(id)) {
      logged.current.add(id);
      console.error('[useListWatch] A market is not in the list any more, for an unknown reason:', id, { before: market, now, answer, filters, key });
    }
    return { short: UNKNOWN_REASON, full: `This market is no longer in the list. ${UNKNOWN_REASON}` };
  };
  const reasonRef = useRef(reasonFor);
  reasonRef.current = reasonFor;

  const [again, setAgain] = useState(0);
  useLayoutEffect(() => {
    watch.see({ key, markets, open });
    let timer = null;
    const say = () => {
      const state = watch.state();
      const item = (left) => ({ id: left.id, question: left.market.question, at: left.at, reason: reasonRef.current(left)?.short ?? 'looking up why…' });
      const openReason = state.open && reasonRef.current(state.open);
      const next = {
        narrow: state.narrow,
        left: state.left.map(item),
        last: markets.length === 0 && !open && state.last ? item(state.last) : null,
        open: openReason && !openReason.closed ? `${openReason.full} It stays here until you close it.` : null,
        away: watch.ids().join(),
        unlisted: watch.ids().filter((id) => !find(id)).join(),
      };
      setSaid((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      clearTimeout(timer);
      if (state.next != null) timer = setTimeout(say, Math.max(0, state.next - Date.now()));
    };
    say();
    return () => clearTimeout(timer);
  // `find` reads what the list was made of, which changes with `markets`
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watch, key, markets, open, answers, again]);

  const dismiss = useCallback(() => { watch.dismiss(); setAgain((n) => n + 1); }, [watch]);
  return { ...said, answers, dismiss };
}
