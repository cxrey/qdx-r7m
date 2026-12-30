import { useEffect, useState } from 'react';
import { OpenMarketList } from '../OpenMarketList';

/** One letter says too little to download a list of 100,000 markets for. */
export const MIN_LETTERS = 2;

/**
 * The open markets that the app has not loaded, for the text search. Their list
 * is downloaded only while somebody searches for words.
 *
 * @param {object} opts
 * @param {object[]} opts.loaded — the markets the app has loaded
 * @param {Date|null} opts.refreshedAt — when `loaded` was last downloaded
 * @param {string} opts.words — the words searched for, '' when there are none
 * @returns {{ list: OpenMarketList, open: OpenMarketList['current'] }}
 */
export function useOpenMarkets({ loaded, refreshedAt, words }) {
  const [list] = useState(() => new OpenMarketList());
  const [open, setOpen] = useState(list.current);

  useEffect(() => list.listen(setOpen), [list]);

  // Only when markets were added or removed: a price tick makes a new array too
  const count = loaded.length;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => list.setLoaded(loaded), [list, count, refreshedAt]);

  // Not before the app has markets of its own: they are the ones searched at once
  const wanted = count > 0 && words.length >= MIN_LETTERS ? words : '';
  useEffect(() => {
    if (wanted) list.search();
    else list.pause();
  }, [list, wanted]);

  return { list, open };
}
