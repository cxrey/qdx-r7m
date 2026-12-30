/** For a link that finds nothing, because its end was cut off: the events whose links begin the same way. */

const lower = (text) => String(text ?? '').toLowerCase();

/**
 * @param {object[]} markets — those the app has
 * @param {object} detection — from detectMarketLink
 * @returns {{ slug: string, title: string }[]} in the order of their links
 */
export function eventsBeginning(markets, { extracted, marketSlug }) {
  const beginning = marketSlug ?? extracted; // the end of the link is what is missing
  const events = new Map();
  for (const m of markets) {
    if (!m.slug || m.closed || events.has(m.slug)) continue;
    if (lower(m.slug).startsWith(beginning) || lower(m.marketSlug).startsWith(beginning)) events.set(m.slug, { slug: m.slug, title: m.eventTitle || m.question });
  }
  return [...events.values()].sort((a, b) => (a.slug < b.slug ? -1 : 1));
}
