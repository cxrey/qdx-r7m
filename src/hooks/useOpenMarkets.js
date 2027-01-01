import { useEffect, useState } from 'react';
import { OpenMarketList } from '../OpenMarketList';

/** One letter says too little to download a list of 100,000 markets for. */
export const MIN_LETTERS = 2;

/**
 * The open markets that the app has not loaded, for the text search. Their list
 * is downloaded only while somebody searches for words, or asked for it.
 *
 * @param {object} opts
 * @param {object[]} opts.loaded — the markets the app has loaded
 * @param {string} opts.words — the words searched for, '' when there are none
 * @param {boolean} opts.all — somebody asked for all of them, without words
 * @returns {{ list: OpenMarketList, open: OpenMarketList['current'] }}
 */
export function useOpenMarkets({ loaded, words, all }) {
  const [list] = useState(() => new OpenMarketList());
  const [open, setOpen] = useState(list.current);

  useEffect(() => list.listen(setOpen), [list]);

  useEffect(() => list.setLoaded(loaded), [list, loaded]);

  // Not before the app has markets of its own: they are the ones searched at once
  const wanted = loaded.length > 0 && (words.length >= MIN_LETTERS || all) ? words || 'all' : '';
  useEffect(() => {
    if (wanted) list.search();
    else list.pause();
  }, [list, wanted]);

  return { list, open };
}
