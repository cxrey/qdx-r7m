/**
 * Text search over markets. A market matches when every word that was typed is
 * somewhere in its question or in its event's title, in any order, or when its
 * description has the text as it was typed.
 */

/** Letters that Unicode does not split into a plain letter and a mark. */
const PLAIN = { ł: 'l', ø: 'o', đ: 'd', ð: 'd', þ: 'th', ß: 'ss', æ: 'ae', œ: 'oe', ı: 'i', ς: 'σ' };

/** Text as it is compared: without capitals, accents, and the marks that people leave out or type in another way. */
export function plainText(text) {
  return String(text ?? '')
    .toLowerCase().normalize('NFKD')
    .replace(/[\p{M}\p{Cf}'’‘ʼ`´]/gu, '') // accents, invisible characters, apostrophes
    .replace(/[łøđðþßæœıς]/g, (c) => PLAIN[c])
    .replace(/[\p{Pd}−]/gu, '-')
    .replace(/(\d),(?=\d)/g, '$1') // 7,500
    .replace(/(\p{L})\./gu, '$1'); // U.S., vs.
}

/** The words that were typed, without the punctuation around them. A sign or $ in front counts: +10.5 is not -10.5. */
function wordsOf(plain) {
  return plain.split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}$+-]+|[^\p{L}\p{N}%]+$/gu, ''))
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
}

/**
 * The typed text as it is, ignoring case. One regex instead of lowercasing
 * every description (many MB). 'u' gives Unicode case folding; only regex
 * syntax characters are escaped (escaping anything else is an error in 'u' mode).
 */
function phraseOf(text) {
  return new RegExp(text.toLowerCase().replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
    // The one letter whose lower case is two characters, which 'i' doesn't undo
    .replaceAll('i\u0307', '(?:i\u0307|\u0130)'), 'iu');
}

// Kept beside the markets and not in them: markets are saved with positions.
// A changed price makes a new market object, which is looked at anew.
const titles = new WeakMap(); // market → plainText of its question and event title

const titleOf = (market) => `${market.question}\n${market.eventTitle ?? ''}`;
export const plainTitle = (market) => plainText(titleOf(market));

/** Note a market's plainTitle, worked out elsewhere (in a Worker). */
export function notePlainTitle(market, text) { titles.set(market, text); }

function titleFor(market) {
  let text = titles.get(market);
  if (text === undefined) titles.set(market, text = plainTitle(market));
  return text;
}

let last = null; // the latest search: { query, words, phrase, inDescription: WeakMap(market → boolean) }

/** The markets that the text finds, in their order; all of them when nothing was typed. */
export function searchMarkets(markets, query) {
  const text = query.trim();
  if (!text) return markets;
  if (last?.query !== text) {
    const words = wordsOf(plainText(text));
    last = { query: text, words: words.length > 0 ? words : null, phrase: phraseOf(text), inDescription: new WeakMap() };
  }
  const { words, phrase, inDescription } = last;
  return markets.filter((market) => {
    // Text without a letter or number is looked for as it is
    if (words ? words.every((word) => titleFor(market).includes(word)) : phrase.test(titleOf(market))) return true;
    if (!market.description) return false;
    let found = inDescription.get(market);
    if (found === undefined) inDescription.set(market, found = phrase.test(market.description));
    return found;
  });
}
