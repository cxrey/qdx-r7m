/** LookupMessage.jsx — in place of the table while a pasted link or ID has no market to show. */
import { useMemo } from 'react';
import { eventsBeginning } from '../utils/linkSuggestions';
import { Button, DownloadAgain } from './SearchStatus';

const MOST_SHOWN = 10;
const IDS = ['MARKET_ID', 'CONDITION_ID', 'TOKEN_ID'];

/**
 * @param {object} lookup — from useDirectLookup
 * @param {object[]} loaded — the markets the app has loaded
 * @param {object} open — OpenMarketList's `current`
 * @param {boolean} all — whether all open markets were asked for
 * @param {function} onOpenEvent — (slug) => void
 */
export default function LookupMessage({ lookup: { detection, lookupLoading, lookupProblem }, loaded, open, all, onOpenEvent, onCheckAll, onDownloadAgain, onRetry }) {
  const what = IDS.includes(detection.type) ? 'ID' : 'link';
  if (lookupLoading) return `Looking up this ${what}…`;
  if (lookupProblem === 'other-link') return 'This link is not to an event or a market. Open the one you want on Polymarket and copy its link.';
  if (lookupProblem !== 'nothing') {
    return (
      <>
        <p className="mb-3">This {what} could not be looked up{lookupProblem === 'limited' ? ': Polymarket asked for fewer requests.' : '.'}</p>
        <Button onClick={onRetry}>Try again</Button>
      </>
    );
  }
  if (what === 'ID') return 'Polymarket has no market with this ID.';
  return <Suggestions {...{ detection, loaded, open, all, onOpenEvent, onCheckAll, onDownloadAgain }} />;
}

function Suggestions({ detection, loaded, open, all, onOpenEvent, onCheckAll, onDownloadAgain }) {
  // Not again for every new price: which events there are does not depend on it
  const counts = `${loaded.length} ${open.markets.length}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const events = useMemo(() => eventsBeginning([...loaded, ...open.markets], detection), [detection, counts]);
  const checked = (loaded.length + open.markets.length).toLocaleString();
  const complete = all && open.state === 'complete';
  const found = events.length === 0 ? `No ${complete ? 'open' : 'loaded'} event has a link that begins this way.`
    : events.length === 1 ? '1 open event has a link that begins this way:'
      : `${events.length.toLocaleString()} open events have links that begin this way:`;

  let progress = `Checked ${checked} loaded markets.`;
  if (complete) progress = `Checked all ${checked} open markets.`;
  else if (all && (open.state === 'failed' || open.state === 'limited')) progress = `Checked only ${checked} markets. ${open.state === 'limited' ? 'Polymarket asked for fewer requests, so the download has stopped.' : 'The list of all open markets could not be downloaded.'}`;
  else if (all) progress = `Checked ${checked} markets so far. Downloading the list of all open markets…`;

  return (
    <>
      <p>Polymarket has nothing at this link. It may be cut off. {loaded.length > 0 ? found : 'The list of open events is still loading.'}</p>
      <ul className="my-3 space-y-1">
        {events.slice(0, MOST_SHOWN).map(({ slug, title }) => (
          <li key={slug} data-suggested-event><button onClick={() => onOpenEvent(slug)} title={slug} className="text-emerald-400 hover:underline">{title}</button></li>
        ))}
        {events.length > MOST_SHOWN && <li>and {(events.length - MOST_SHOWN).toLocaleString()} more</li>}
      </ul>
      {loaded.length > 0 && (
        <p className="flex items-center justify-center gap-3 text-xs">
          <span>{progress}</span>
          {all ? <DownloadAgain open={open} onRetry={onDownloadAgain} />
            : <Button onClick={onCheckAll} title="Downloads the list of all open markets, about 55 MB">Check all open markets</Button>}
        </p>
      )}
    </>
  );
}
