/** A link to the market website: its path and what follows "?". */
const SITE_URL = /(?:^|[^\w.-])(?:[\w-]+\.)*polymarket\.com(\/[^\s?#"']*)?(?:\?([^\s#"']*))?/i;
/** Any other link. Words can have a point or a slash too: "O/U 2.5". */
const ANY_URL = /^(https?:|www\.)\S*$|:\/\/|^[\w-]+(\.[\w-]+)*\.[a-z]{2,}\/\S*$/i;
const SLUG = /^[a-z0-9][a-z0-9-]*[a-z0-9]$/;
/** A name in a link. One that was cut off can end in a hyphen; none that is complete does. */
const NAME = /^[a-z0-9][a-z0-9-]*$/;
/** The dots that a program puts at the end of a link it shortened. */
const DOTS = /(?:\.{2,}|\u2026|%e2%80%a6)$/i;

/**
 * What a link to the market website opens: { event, market? }, { market }, or
 * null for a page with many events or none.
 *   /event/<event>[/<market>], /market/<market>
 *   /sports/<league>/<event>, /esports/<game>/<tournament>/<event>. Lists of
 *   games have an address of the same form, but of single words: /sports/nfl/games
 * with a language (/de/…) or other sections (/combos/sports/…) in front, and
 * ?marketSlug=<market> to name one market of an event.
 */
function openedBy(path, query) {
  const parts = path.replace(DOTS, '').toLowerCase().split('/').filter(Boolean);
  const named = new URLSearchParams(query ?? '').get('marketSlug')?.toLowerCase();
  const of = (event, market = named) => (NAME.test(event) ? { event, ...(market && SLUG.test(market) && { market }) } : null);
  const after = (section) => { const at = parts.indexOf(section); return at < 0 ? null : parts.slice(at + 1); };

  const event = after('event');
  if (event) return event[0] ? of(event[0], event[1] ?? named) : null;
  const market = after('market');
  if (market) return NAME.test(market[0] ?? '') ? { market: market[0] } : null;

  const sports = after('sports');
  const names = sports ?? after('esports');
  if (!names || names[0] === 'futures') return null;
  const last = names.at(-1);
  const before = names.at(-2);
  if (names.length < 2 || !last.includes('-')) return null;
  // /esports/<game>/<tournament> is a list. An event's name there begins with the game and has a date.
  if (!sports && names.length === 2 && !/-\d{4}-\d{2}-\d{2}/.test(last)) return null;
  return names.length > 2 && last.startsWith(`${before}-`) ? of(before, last) : of(last);
}

/**
 * Detects if a search input is a Polymarket URL, slug, or ID.
 * Returns detection result with type and extracted identifier.
 *
 * @param {string} input - Raw search input value
 * @returns {{ type: string, extracted: string, outcomeId: string|null, marketSlug?: string }}
 *   marketSlug: the market a link inside an event points to (/event/<event>/<market>)
 *   type OTHER_URL: a link that names no event and no market
 */
export function detectMarketLink(input) {
  const RESULT_TEXT = { type: 'TEXT', extracted: null, outcomeId: null };

  if (!input || typeof input !== 'string') return RESULT_TEXT;

  const trimmed = input.trim().replace(/^["']+|["']+$/g, '');
  if (!trimmed) return RESULT_TEXT;

  // 1, 2. A LINK TO POLYMARKET: event, market or sports page
  const site = trimmed.match(SITE_URL);
  if (site) {
    const [, path = '', query] = site;
    const opened = openedBy(path, query);
    if (!opened) return { type: 'OTHER_URL', extracted: null, outcomeId: null };
    const params = new URLSearchParams(query ?? '');
    const outcomeId = params.get('tid') || params.get('outcome') || null;
    if (!opened.event) return { type: 'MARKET_URL', extracted: opened.market, outcomeId };
    return { type: 'EVENT_URL', extracted: opened.event, outcomeId, ...(opened.market && { marketSlug: opened.market }) };
  }

  // 3. POLYMARKETSCAN URL
  const scanUrlMatch = trimmed.match(/polymarketscan\.org\/(event|market)\/([a-z0-9][a-z0-9-]*[a-z0-9])/i);
  if (scanUrlMatch) {
    return { type: 'SCAN_URL', extracted: scanUrlMatch[2].toLowerCase(), outcomeId: null };
  }

  // Only check non-URL patterns if the input doesn't look like a URL
  if (ANY_URL.test(trimmed)) return { type: 'OTHER_URL', extracted: null, outcomeId: null };
  if (trimmed.includes('.')) return RESULT_TEXT;

  // 4. MARKET ID (4-8 digits), except years, which are words of many titles
  if (/^(19|20)\d{2}$/.test(trimmed)) return RESULT_TEXT;
  if (/^\d{4,8}$/.test(trimmed)) {
    return { type: 'MARKET_ID', extracted: trimmed, outcomeId: null };
  }

  // 5. CONDITION ID: 0x + 64 hex digits (a bytes32)
  if (/^0x[0-9a-f]{64}$/i.test(trimmed)) {
    return { type: 'CONDITION_ID', extracted: trimmed.toLowerCase(), outcomeId: null };
  }

  // 6. TOKEN ID: a long decimal number (CTF token ID, or a Protocol V2 position ID)
  if (/^\d{10,}$/.test(trimmed)) {
    return { type: 'TOKEN_ID', extracted: trimmed, outcomeId: null };
  }

  // 7. RAW SLUG (20+ chars, lowercase alphanumeric with hyphens, no spaces)
  if (/^[a-z0-9]([a-z0-9-]{18,})[a-z0-9]$/.test(trimmed) && trimmed.includes('-') && !trimmed.includes(' ')) {
    return { type: 'SLUG', extracted: trimmed, outcomeId: null };
  }

  // 8. Normal text search
  return RESULT_TEXT;
}

/**
 * Strips trailing numeric segments from a slug.
 * e.g., "my-market-slug-962-364-677" → "my-market-slug"
 */
export function truncateSlugNumerics(slug) {
  // Remove trailing segments that are purely numeric
  const parts = slug.split('-');
  let i = parts.length - 1;
  while (i > 0 && /^\d+$/.test(parts[i])) {
    i--;
  }
  const truncated = parts.slice(0, i + 1).join('-');
  // Only return truncated if it's meaningfully shorter
  return truncated !== slug && truncated.length >= 5 ? truncated : null;
}
