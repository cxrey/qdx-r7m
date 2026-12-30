/**
 * Which markets a search finds: every word that was typed is in the market's
 * question or in its event's title, in any order. Plus the whole text in the
 * description, as before.
 */
import { describe, it, expect } from 'vitest';
import { searchMarkets, plainText } from '../utils/marketSearch';
import { rng } from './helpers/invariant';

const m = (id, question, eventTitle = null, description = '') => ({ id, question, eventTitle, description });
const FIGHT = m('fight', 'Fight to Go the Distance?', 'UFC Fight Night: Randy Brown vs. Jacobe Smith');
const find = (query, ...markets) => searchMarkets(markets, query).map((x) => x.id);

describe('searchMarkets', () => {
  it('finds a market by words of its question that do not stand next to each other, in any order', () => {
    const nflx = m('nflx', 'Will Netflix, Inc. (NFLX) hit (HIGH) $75 in December?');
    for (const query of ['Inc NFLX HIGH', 'netflix december', 'december netflix', 'nflx 75', '(NFLX) $75']) expect(find(query, nflx)).toEqual(['nflx']);
    expect(find('netflix january', nflx)).toEqual([]);
  });

  it('finds a market by its event\'s title, and by words from both', () => {
    for (const query of ['randy brown', 'Brown Smith', 'ufc distance', 'jacobe fight distance']) expect(find(query, FIGHT)).toEqual(['fight']);
    expect(find('randy green', FIGHT)).toEqual([]);
  });

  it('ignores capitals, accents, and the kinds of quotes, dashes and commas', () => {
    expect(find('atletico', m('a', 'Will Atlético Madrid win?'))).toEqual(['a']);
    expect(find('ATLÉTICO', m('a', 'Will Atletico Madrid win?'))).toEqual(['a']);
    expect(find('malmo lodz', m('a', 'Malmö FF vs. Widzew Łódź'))).toEqual(['a']);
    expect(find('istanbul', m('a', 'İstanbul mayor'), m('b', 'Istanbul mayor'))).toEqual(['a', 'b']);
    expect(find("curry's next", m('a', 'Will Steph Curry’s next team be Miami?'))).toEqual(['a']);
    expect(find('currys obrien', m('a', "Curry's or O'Brien?"))).toEqual(['a']);
    expect(find('7500', m('a', 'Will Ethereum reach $7,500?'))).toEqual(['a']);
    expect(find('$7,5', m('a', 'Will Ethereum reach $7,500?'))).toEqual(['a']);
    expect(find('US-China', m('a', 'U.S.–China deal?'))).toEqual(['a']);
    expect(find('u.s. china', m('a', 'US China deal?'))).toEqual(['a']);
  });

  it('keeps numbers apart: a point and a sign count', () => {
    expect(find('spread -10.5', m('a', 'Spread: Bills (-10.5)'), m('b', 'Spread: Bills (+10.5)'), m('c', 'Spread: Bills (-105)'))).toEqual(['a']);
  });

  it('finds a title from its first letters on, however far it has been typed', () => {
    const titles = ['Will Netflix, Inc. (NFLX) hit (HIGH) $75,000 in December?', 'Lakers vs. Celtics: O/U 216.5', 'U.S.-China trade deal by Dec. 31, 2026?', 'Exact Score: 1. FC Köln 2 - 1 FC St. Pauli?', '29 de Diciembre: São Paulo\'s mayor out?'];
    for (const title of titles) {
      for (let from = 0; from < title.length; from++) {
        if (from > 0 && title[from - 1] !== ' ') continue;
        for (let to = from + 1; to <= title.length; to++) expect(find(title.slice(from, to), m('a', title)), title.slice(from, to)).toEqual(['a']);
      }
    }
  });

  it('still finds a phrase of the description, but not its separate words', () => {
    const market = m('d', 'Will it happen?', null, 'This market resolves according to the Federal Reserve.');
    expect(find('federal reserve', market)).toEqual(['d']);
    expect(find('reserve market', market)).toEqual([]);
  });

  it('a market whose description was not downloaded, or that has no event, is no problem', () => {
    expect(find('null', { id: 'a', question: 'Will it rain?', description: null })).toEqual([]);
    expect(find('undefined', { id: 'a', question: 'Will it rain?' })).toEqual([]);
    expect(find('rain', { id: 'a', question: 'Will it rain?' })).toEqual(['a']);
  });

  it('text without a letter or number is looked for as it is, and no text finds everything', () => {
    expect(find('?', m('a', 'Will it rain?'), m('b', 'Lakers vs. Celtics'))).toEqual(['a']);
    for (const nothing of ['', '   ']) expect(find(nothing, m('a', 'Will it rain?'))).toEqual(['a']);
  });

  it('a price change makes a new market object: it is found as before', () => {
    const before = m('a', 'Will it rain?');
    expect(searchMarkets([before], 'rain')).toEqual([before]);
    const after = { ...before, yesPrice: 0.4 };
    expect(searchMarkets([after], 'rain')[0]).toBe(after);
  });

  it('does not write anything into the markets: they are saved with positions', () => {
    const market = Object.freeze({ ...FIGHT });
    find('randy', market);
    expect(Object.keys(market)).toEqual(Object.keys(FIGHT));
  });

  it('no text can break it (20,000 random strings)', () => {
    const r = rng(3);
    for (let i = 0; i < 20_000; i++) {
      const text = Array.from({ length: 1 + Math.floor(r() * 6) }, () => String.fromCharCode(r() < 0.7 ? 32 + r() * 95 : r() * 65536)).join('');
      searchMarkets([FIGHT], text);
      plainText(text);
    }
  });
});
