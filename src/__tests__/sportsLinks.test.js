/** Links of the kinds the market website uses, and what a pasted one opens. */
import { describe, it, expect } from 'vitest';
import { detectMarketLink } from '../utils/detectMarketLink';

const SITE = 'https://polymarket.com';
const eventOf = (link) => { const { type, extracted, marketSlug } = detectMarketLink(link); return [type, extracted, ...(marketSlug ? [marketSlug] : [])]; };

describe('sports links', () => {
  it.each([
    ['/sports/nfl/nfl-was-jax-2027-01-03', 'nfl-was-jax-2027-01-03'],
    ['/sports/nfl/bo-nix-passing-yards-2026-27', 'bo-nix-passing-yards-2026-27'], // no date
    ['/sports/games/week/3/nfl-was-jax-2027-01-03', 'nfl-was-jax-2027-01-03'], // an older form
    ['/esports/cs2/united21/cs2-toobis-balute-2026-12-30', 'cs2-toobis-balute-2026-12-30'],
    ['/esports/cs2/cs2-lvg-wxm-2026-12-29', 'cs2-lvg-wxm-2026-12-29'], // without the tournament
    ['/combos/sports/cfb/cfb-okst-clmsn-2026-12-29', 'cfb-okst-clmsn-2026-12-29'],
    ['/de/sports/epl/epl-ars-che-2026-12-30', 'epl-ars-che-2026-12-30'],
    ['/zh-hant/sports/epl/epl-ars-che-2026-12-30', 'epl-ars-che-2026-12-30'],
  ])('%s opens its event', (path, slug) => {
    expect(eventOf(SITE + path)).toEqual(['EVENT_URL', slug]);
    for (const link of [`${SITE}${path}/`, `${SITE}${path}?tid=1767000000000`, `${SITE}${path}#comments`, `"${SITE}${path}"`, ` ${SITE}${path} `, `www.polymarket.com${path}`, `polymarket.com${path}`, `https://m.polymarket.com${path}`, SITE + path.toUpperCase()]) {
      expect(eventOf(link), link).toEqual(['EVENT_URL', slug]);
    }
  });

  it('a link to one market of a game opens that market', () => {
    expect(eventOf(`${SITE}/sports/nfl/nfl-was-jax-2027-01-03?marketSlug=nfl-was-jax-2027-01-03-spread-home-3pt5&outcomeIndex=0`)).toEqual(['EVENT_URL', 'nfl-was-jax-2027-01-03', 'nfl-was-jax-2027-01-03-spread-home-3pt5']);
    expect(eventOf(`${SITE}/event/nfl-was-jax-2027-01-03?marketSlug=nfl-was-jax-2027-01-03-total-44pt5`)).toEqual(['EVENT_URL', 'nfl-was-jax-2027-01-03', 'nfl-was-jax-2027-01-03-total-44pt5']);
    expect(eventOf(`${SITE}/sports/nfl/nfl-was-jax-2027-01-03/nfl-was-jax-2027-01-03-total-44pt5`)).toEqual(['EVENT_URL', 'nfl-was-jax-2027-01-03', 'nfl-was-jax-2027-01-03-total-44pt5']);
  });

  it('the outcome that a link names is kept', () => {
    expect(detectMarketLink(`${SITE}/sports/nfl/nfl-was-jax-2027-01-03?tid=123`).outcomeId).toBe('123');
  });
});

describe('links that name no market', () => {
  it.each([
    '/sports', '/sports/live', '/sports/nfl', '/sports/nfl/games', '/sports/nfl/props', '/sports/nfl/games/week/3', '/sports/futures/nfl', '/sports/futures/la-liga', '/sports/nfl/hub', '/sports/nfl?tab=props', '/esports', '/esports/live', '/esports/cs2', '/esports/cs2/united21', '/esports/cs2/pgl-major', '/esports/cs2/props',
    '/', '', '/crypto', '/profile/0xabc', '/leaderboard',
  ])('%s is a link to a page without a market of its own, not words to search for', (path) => {
    expect(detectMarketLink(SITE + path).type).toBe('OTHER_URL');
  });

  it('so is a link to another website', () => {
    for (const link of ['https://example.com/sports/nfl/x', 'http://example.com', 'www.example.com/a']) expect(detectMarketLink(link).type).toBe('OTHER_URL');
  });

  it('words with a point or a slash in them are still words', () => {
    for (const text of ['O/U 2.5', 'U.S. Iran', 'vs. Lakers', '49ers vs. Rams', 'A/B', 'sports/nfl', 'Amazon.com', 'St. Louis O/U 5.5', '1.5', 'com/net', '/sports/nfl/x']) expect(detectMarketLink(text).type, text).toBe('TEXT');
  });
});

describe('links that worked before', () => {
  it.each([
    [`${SITE}/event/fed-decision-in-january`, ['EVENT_URL', 'fed-decision-in-january']],
    [`${SITE}/event/fed-decision-in-january/no-change-in-january`, ['EVENT_URL', 'fed-decision-in-january', 'no-change-in-january']],
    [`${SITE}/de/event/fed-decision-in-january`, ['EVENT_URL', 'fed-decision-in-january']],
    [`${SITE}/market/will-it-rain-in-paris`, ['MARKET_URL', 'will-it-rain-in-paris']],
    ['https://polymarketscan.org/event/fed-decision-in-january', ['SCAN_URL', 'fed-decision-in-january']],
  ])('%s', (link, expected) => expect(eventOf(link)).toEqual(expected));
});
