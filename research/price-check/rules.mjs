// The checker: decides whether the text shown as a price follows the rules.
// Written from the rules alone, before the app was changed. It imports nothing.
//
// judge({ side, text, hover, truth, now }) → { state, errors: [{ code, message }] }
//   side: 'Yes' or 'No'
//   text: what is on screen in the place of the price
//   hover: what the browser shows when the pointer rests on it
//   truth, all in terms of Yes, from the website's own data:
//     bid, ask: the best offers to buy and to sell. Anything not between 0 and 1 is "no offer"
//     last, lastAt: the last trade; when it was (ms), if the website said so to the app
//     seen: [{ price, from, to }]: the reliable prices of this session, oldest first,
//       and when each was the current one (ms)
//     settled: 'Yes', 'No' or 'neither' once the market has paid out
//   now: ms. Times are read as UTC.

/** More than this apart, and the middle is not a price. The margin is for floating point: 0.35 − 0.25. */
const CLOSE = 0.10 + 1e-9;
/** Prices are shown to 0.01¢. */
const same = (cents, price) => Math.abs(cents - price * 100) <= 0.005 + 1e-9;

const N = String.raw`(\d+(?:\.\d+)?)\s?¢`;
const one = new RegExp(`^${N}$`);
const range = new RegExp(`^${N} to ${N}$`);
const below = new RegExp(`^below ${N}$`);
const above = new RegExp(`^above ${N}$`);
const traded = new RegExp(`^${N} last trade(?:[ ,·(]+(.+?)\\)?)?$`);
const clean = (s) => String(s ?? '').replace(/[\s\u00a0\u202f]+/g, ' ').trim();

const isOffer = (p) => Number.isFinite(p) && p > 0 && p < 1;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayOf = (ms) => Math.floor(ms / 86_400_000);

/** Whether a text with a time of day, a date or both names a moment from `from` to `to` (ms). */
function namesTime(text, from, to, now) {
  const clock = text.match(/(\d{1,2}):(\d{2})(?:\s?([AP])M)?/i);
  const date = text.match(/(\d{1,2})\s([A-Z][a-z]{2})|([A-Z][a-z]{2})\s(\d{1,2})/);
  if (!clock && !date) return false;
  let minutes = null;
  if (clock) {
    const hours = clock[3] ? (Number(clock[1]) % 12) + (clock[3].toUpperCase() === 'P' ? 12 : 0) : Number(clock[1]);
    minutes = hours * 60 + Number(clock[2]);
  }
  // Without a date it is today
  const day = date ? `${Number(date[1] ?? date[4])} ${date[2] ?? date[3]}` : null;
  for (let t = Math.floor(from / 60_000) * 60_000; t <= to; t += 60_000) {
    const at = new Date(t);
    if (minutes != null && at.getUTCHours() * 60 + at.getUTCMinutes() !== minutes) continue;
    if (day ? `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}` !== day : dayOf(t) !== dayOf(now)) continue;
    return true;
  }
  return false;
}

/** The state of a market and what the side is worth, from the website's data. */
export function expected(side, truth) {
  const turn = (p) => (side === 'No' ? 1 - p : p);
  const [low, high] = [isOffer(truth.bid) ? truth.bid : null, isOffer(truth.ask) ? truth.ask : null];
  // No's best offer to buy is the other side of Yes's best offer to sell
  const [bid, ask] = side === 'No' ? [high == null ? null : 1 - high, low == null ? null : 1 - low] : [low, high];
  const last = isOffer(truth.last) ? turn(truth.last) : null;
  const was = truth.seen?.length ? { ...truth.seen.at(-1), price: turn(truth.seen.at(-1).price) } : null;
  let state = 'none';
  if (truth.settled) state = 'settled';
  else if (bid != null && ask != null) state = Math.abs(ask - bid) <= CLOSE ? 'close' : last != null ? 'wide, traded' : 'wide';
  else if (ask != null) state = 'only sellers';
  else if (bid != null) state = 'only buyers';
  else if (last != null) state = 'none, traded';
  return { state, bid, ask, last, was, lastAt: last == null ? null : truth.lastAt ?? null, pays: truth.settled ? turn({ Yes: 1, No: 0, neither: 0.5 }[truth.settled]) : null };
}

export function judge({ side, text: shown, hover: shownOnHover, truth, now = Date.now() }) {
  const text = clean(shown);
  const hover = clean(shownOnHover);
  const want = expected(side, truth);
  const { state, bid, ask, last, was, lastAt, pays } = want;
  const errors = [];
  const wrong = (code, message) => errors.push({ code, message });
  const c = (p) => `${Number((p * 100).toFixed(2))}¢`;
  const isRange = (m) => m && same(Number(m[1]), Math.min(bid, ask)) && same(Number(m[2]), Math.max(bid, ask));

  // ── What is on screen ──
  if (state === 'settled') {
    if (!same(Number(text.match(one)?.[1]), pays)) wrong('price', `pays ${c(pays)}, shows “${text}”`);
  } else if (state === 'close') {
    if (!same(Number(text.match(one)?.[1]), (bid + ask) / 2)) wrong('price', `the midpoint is ${c((bid + ask) / 2)}, shows “${text}”`);
  } else if (state === 'wide') {
    if (!isRange(text.match(range))) wrong('price', `should be “${c(bid)} to ${c(ask)}”, shows “${text}”`);
  } else if (state === 'only sellers') {
    if (!same(Number(text.match(below)?.[1]), ask)) wrong('price', `should be “below ${c(ask)}”, shows “${text}”`);
  } else if (state === 'only buyers') {
    if (!same(Number(text.match(above)?.[1]), bid)) wrong('price', `should be “above ${c(bid)}”, shows “${text}”`);
  } else if (state === 'none') {
    if (text !== 'no price') wrong('price', `should be “no price”, shows “${text}”`);
  } else { // a last trade stands in
    const m = text.match(traded);
    if (!m || !same(Number(m[1]), last)) wrong('price', `should be “${c(last)} last trade”, shows “${text}”`);
    else if (lastAt != null && !(m[2] && namesTime(m[2], lastAt, lastAt, now))) wrong('trade time', `the trade was at ${new Date(lastAt).toISOString()}, shows “${text}”`);
    else if (lastAt == null && m[2]) wrong('trade time', `the time of the trade is not known, shows “${text}”`);
  }
  if (/\bold\b|out of date/i.test(text) || /out of date/i.test(hover)) wrong('removed label', `“${text}” / “${hover}”`);

  // ── What the pointer shows ──
  if (state === 'wide, traded') {
    const found = [...hover.matchAll(new RegExp(`${N} to ${N}`, 'g'))];
    if (!found.some(isRange)) wrong('range on hover', `should have “${c(bid)} to ${c(ask)}”, has “${hover}”`);
  }
  if (state === 'only sellers' || state === 'only buyers') {
    const said = [...hover.matchAll(new RegExp(`${N} last trade|last trade[^.¢]*?${N}`, 'gi'))].map((m) => Number(m[1] ?? m[2]));
    if (last != null && !said.some((n) => same(n, last))) wrong('last trade on hover', `should have the last trade at ${c(last)}, has “${hover}”`);
    if (last == null && said.length > 0) wrong('last trade on hover', `nothing was traded, has “${hover}”`);
  }
  const before = hover.match(new RegExp(`\\bwas ${N} at (.+?)(?:\\.|$)`));
  if (state === 'close' || state === 'settled') {
    if (before) wrong('earlier price', `there is a reliable price now, but it has “${before[0]}”`);
  } else if (was && !(before && same(Number(before[1]), was.price) && namesTime(before[2], was.from, was.to, now))) {
    wrong('earlier price', `should have “was ${c(was.price)} at …” (${new Date(was.from).toISOString()} to ${new Date(was.to).toISOString()}), has “${hover}”`);
  } else if (!was && before) wrong('earlier price', `no reliable price was seen, has “${before[0]}”`);

  // Every number must be one that the website gave, or the rule's own 10¢ and 100¢
  const allowed = [bid, ask, last, was?.price, pays, state === 'close' ? (bid + ask) / 2 : null].filter((p) => p != null);
  for (const [, n] of hover.matchAll(new RegExp(N, 'g'))) {
    if (![10, 100].includes(Number(n)) && !allowed.some((p) => same(Number(n), p))) wrong('unknown number', `${n}¢ is none of the website's prices: “${hover}”`);
  }
  if (!/(?:\S+ ){4,}\S+\./.test(hover)) wrong('no explanation', `“${hover}”`);

  return { state, errors };
}
/** The errors that make a price misleading. A missing explanation alone does not. */
export const isWrongPrice = ({ errors }) => errors.some((e) => e.code !== 'no explanation' && e.code !== 'cut off');
