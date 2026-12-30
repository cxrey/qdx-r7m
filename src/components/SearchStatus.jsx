/** SearchStatus.jsx — above the table during a text search: what was searched, and what the filters hide. */
import { useEffect, useState } from 'react';
import { whenText } from '../formatters';
import { MIN_LETTERS } from '../hooks/useOpenMarkets';

const count = (n) => n.toLocaleString();

export function Button({ children, ...props }) {
  return <button {...props} className="px-2 py-0.5 rounded bg-gray-700 hover:bg-gray-600 text-gray-100 font-medium whitespace-nowrap disabled:opacity-50 disabled:hover:bg-gray-700">{children}</button>;
}

/** Seconds until `until`, counting down. */
function useSecondsLeft(until) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const count = () => setLeft(until == null ? 0 : Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    count();
    const timer = setInterval(count, 1000);
    return () => clearInterval(timer);
  }, [until]);
  return left;
}

/** The button that goes on with the download of all open markets after it stopped. */
export function DownloadAgain({ open: { state, until }, onRetry }) {
  const wait = useSecondsLeft(state === 'limited' ? until : null);
  if (state === 'failed') return <Button onClick={onRetry}>Try again</Button>;
  if (state === 'limited') return <Button onClick={onRetry} disabled={wait > 0}>{wait > 0 ? `Continue in ${wait} s` : 'Continue'}</Button>;
  return null;
}

/**
 * How many markets the price limits leave out only because it is not known
 * where in their possible range the price is.
 * @param {number} count
 * @param {boolean} shown — whether those are shown all the same
 */
export function PartlyInside({ count: n, shown, onShow }) {
  if (n === 0) return null;
  return (
    <div role="status" data-partly-inside className="shrink-0 flex flex-wrap items-center gap-2 px-4 py-1.5 bg-gray-900 border-b border-gray-800 text-xs text-amber-200">
      <span title="These markets have no reliable price. Their offers to buy and to sell say only between which prices it can be.">
        {shown
          ? `${count(n)} of the markets below ${n === 1 ? 'is' : 'are'} only partly inside your price limits: ${n === 1 ? 'its' : 'their'} price can be outside.`
          : `${count(n)} market${n === 1 ? ' is' : 's are'} hidden because only a part of ${n === 1 ? 'its' : 'their'} possible price range is inside your price limits.`}
      </span>{' '}
      <Button onClick={() => onShow(!shown)}>{shown ? `Hide ${n === 1 ? 'it' : 'them'}` : `Show ${n === 1 ? 'it' : 'them'}`}</Button>
    </div>
  );
}

/**
 * @param {string} words — what is searched for
 * @param {object} open — OpenMarketList's `current`
 * @param {number} searched — how many markets were searched
 * @param {number} hidden — how many of the matching ones the filters leave out
 * @param {boolean} showHidden — whether those are shown all the same
 */
export default function SearchStatus({ words, open, searched, hidden, showHidden, onShowHidden, onRetry }) {
  const { state, listedAt } = open;
  const tooShort = words.length < MIN_LETTERS;
  const looking = !tooShort && (state === 'none' || state === 'paused' || state === 'downloading');

  let text = `Searched ${count(searched)} markets.`;
  if (tooShort) text = `Searched ${count(searched)} markets. Type ${MIN_LETTERS} or more characters to search all open markets.`;
  else if (looking) text = listedAt == null ? `Searched ${count(searched)} markets so far. Downloading the list of all other open markets…` : `Searched ${count(searched)} markets. Looking for new ones…`;
  else if (state === 'complete') text = `Searched ${count(searched)} markets. That includes all that were open at ${whenText(listedAt)}.`;
  else if (listedAt != null) text = `Searched ${count(searched)} markets. The list is from ${whenText(listedAt)} and could not be renewed.`;
  else text = `Searched only ${count(searched)} markets. The list of all other open markets could not be downloaded.`;
  if (state === 'limited' && !tooShort) text += ' Polymarket asked for fewer requests, so the download has stopped.';

  return (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-1.5 bg-gray-900 border-b border-gray-800 text-xs text-gray-400 shrink-0">
      <span className="flex items-center gap-2" {...(looking && { 'data-search-looking': '' })}>
        {looking && <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />}
        {text}
        {!tooShort && <DownloadAgain open={open} onRetry={onRetry} />}
      </span>
      {hidden > 0 && (
        <span className="flex items-center gap-2 text-amber-200">
          {showHidden
            ? `${count(hidden)} of the markets below do not pass your filters.`
            : `Your filters hide ${count(hidden)} matching market${hidden === 1 ? '' : 's'}.`}
          <Button onClick={() => onShowHidden(!showHidden)} {...(!showHidden && { 'data-search-show-hidden': '' })}>
            {showHidden ? 'Hide them' : `Show ${hidden === 1 ? 'it' : 'them'}`}
          </Button>
        </span>
      )}
    </div>
  );
}
