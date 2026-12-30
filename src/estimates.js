/**
 * The user's own probability estimates, kept in this browser.
 *
 * One localStorage item per market holds every version of the estimate and,
 * once the market has settled, its outcome. Estimates are always stored as the
 * probability of YES, whichever side was selected when they were entered.
 * Nothing here deletes or rewrites a saved version or outcome.
 */

import { whyNotStored } from './storageFailure';
import { outcomeOf, sideLabel } from './utils/outcomes';

export { outcomeOf, sideLabel };

export const PREFIX = 'pm_estimates:';
/** Copies of stored text that could not be read, made before saving over it. */
export const BACKUP_PREFIX = 'pm_estimates_unreadable:';
const LOOKUP_SIZE = 100; // markets per request

const listeners = new Set();

/** Calls `listener` whenever saved estimates change, here or in another tab. Returns a function that stops it. */
export function onEstimatesChange(listener) {
  const onStorage = (e) => { if (e.key === null || e.key.startsWith(PREFIX)) listener(); };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(listener); window.removeEventListener('storage', onStorage); };
}

/** A saved market, or null if the text isn't one. */
function parse(text) {
  try {
    const record = JSON.parse(text);
    return Array.isArray(record?.versions) ? record : null;
  } catch {
    return null;
  }
}

function write(marketId, record) {
  localStorage.setItem(PREFIX + marketId, JSON.stringify(record));
  listeners.forEach((listener) => listener());
}

/** Everything saved for one market, or null. */
export function getEstimates(marketId) {
  try {
    return parse(localStorage.getItem(PREFIX + marketId));
  } catch {
    return null;
  }
}

/** Every saved market, and how many stored items could not be read. */
export function listEstimates() {
  const records = [];
  let unreadable = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key.startsWith(BACKUP_PREFIX)) unreadable++;
      if (!key.startsWith(PREFIX)) continue;
      const record = parse(localStorage.getItem(key));
      if (record) records.push(record);
      else unreadable++;
    }
  } catch (e) {
    console.warn('[estimates] Storage is not available:', e.message);
  }
  return { records, unreadable };
}

/**
 * Add a version to what is saved for a market.
 *
 * @param {object} market — as processed, with the prices on screen when the estimate was entered
 * @param {{ yes: number, side: 'YES'|'NO', at: number }} estimate — `yes`: the probability of
 *   YES (0–1); `side`: which side was selected; `at`: when it was entered (ms)
 * @param {function} [onFailure] — gets the reason, a sentence for the user, if it could not be saved
 * @returns {object|null} what is now saved for the market, or null if it could not be saved
 */
export function saveEstimate(market, { yes, side, at }, onFailure) {
  try {
    const stored = localStorage.getItem(PREFIX + market.id);
    const before = stored == null ? null : parse(stored);
    // If this copy fails, so does the save: unreadable text is never lost
    if (stored != null && !before) localStorage.setItem(`${BACKUP_PREFIX}${market.id}:${Date.now()}`, stored);
    const record = {
      outcome: null,
      ...before,
      marketId: market.id,
      question: market.question,
      slug: market.slug ?? null,
      conditionId: market.conditionId ?? null,
      outcomes: market.outcomes ?? null,
      versions: [...(before?.versions ?? []), {
        at: new Date(at).toISOString(),
        side,
        yes,
        yesPrice: market.yesPrice ?? null,
        noPrice: market.noPrice ?? null,
        reliablePrice: market.yesPrice != null, // those saved by earlier versions do not say
        endDate: market.endDateIso ?? null,
        closed: Boolean(market.closed),
      }],
    };
    write(market.id, record);
    return record;
  } catch (e) {
    console.warn('[estimates] Could not save the estimate for', market.id, e.message);
    onFailure?.(whyNotStored(e));
    return null;
  }
}

// ─── Outcomes ───────────────────────────────────────────────────────

/** "2026-06-10 02:03:04.5+00" (Gamma's closedTime) or ISO text → ISO text, or null. */
function toIso(text) {
  const m = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.\d+)?(?:Z|\+00(?::?00)?)$/.exec(text ?? '');
  const date = new Date(m ? `${m[1]}T${m[2]}Z` : text ?? NaN);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const notSaved = new Map(); // marketId → why its result could not be stored
/** Row 31: the results that could not be stored, and why: a sentence for the user. */
export const resultsNotSaved = () => ({ count: notSaved.size, reason: [...notSaved.values()].at(-1) ?? null });

/** Store a record with a result. → whether it was stored */
function writeResult(marketId, record) {
  try {
    write(marketId, record);
    if (notSaved.delete(marketId)) listeners.forEach((listener) => listener());
    return true;
  } catch (e) {
    console.warn('[estimates] Could not save the outcome of', marketId, e.message);
    const isNew = !notSaved.has(marketId);
    notSaved.set(marketId, whyNotStored(e));
    if (isNew) listeners.forEach((listener) => listener());
    return false;
  }
}

/** Store how a market settled, once. Returns whether something was stored. */
export function recordOutcome(marketId, raw, now = Date.now()) {
  const record = getEstimates(marketId);
  const result = outcomeOf(raw);
  if (!record || record.outcome || !result) return false;
  const event = raw.events?.[0];
  return writeResult(marketId, {
    ...record,
    outcome: {
      result,
      closedAt: toIso(raw.closedTime),
      endDate: toIso(raw.endDate),
      recordedAt: new Date(now).toISOString(),
      // What estimateScoring.js needs to tell which markets are related
      eventId: event?.id ?? null,
      eventSlug: event?.slug ?? null,
      gameId: event?.gameId ?? raw.gameId ?? null,
      tags: (raw.tags ?? []).map((t) => t.slug).filter(Boolean),
    },
  });
}

/**
 * The website changed a result later. The estimate is scored with the new one;
 * the earlier one stays in the record, with its dates, in `outcome.earlier`.
 */
export function correctOutcome(marketId, raw, now = Date.now()) {
  const record = getEstimates(marketId);
  const result = outcomeOf(raw);
  if (!record?.outcome || !result || record.outcome.result === result) return;
  const { result: before, closedAt = null, recordedAt = null, earlier = [] } = record.outcome;
  writeResult(marketId, {
    ...record,
    outcome: {
      ...record.outcome,
      result,
      closedAt: toIso(raw.closedTime) ?? closedAt,
      recordedAt: new Date(now).toISOString(),
      earlier: [...earlier, { result: before, closedAt, recordedAt }],
    },
  });
}

/**
 * Look up every saved market that has no outcome yet, and record those that have settled.
 *
 * @param {function} lookup — async (marketIds) => raw closed markets; throws on failure
 * @param {object} [others] — other markets to look up in the same requests
 * @param {string[]} [others.ids]
 * @param {function} [others.onAnswer] — (raw markets that have closed, ids asked for) => void, for each request
 * @returns {Promise<{ recorded: number, waiting: number, failed: boolean }>}
 */
export async function updateOutcomes(lookup, { ids: others = [], onAnswer } = {}) {
  const waiting = listEstimates().records.filter((r) => !r.outcome).map((r) => String(r.marketId));
  const ids = [...new Set([...waiting, ...others])];
  let recorded = 0;
  let failed = false;
  for (let i = 0; i < ids.length; i += LOOKUP_SIZE) {
    const batch = new Set(ids.slice(i, i + LOOKUP_SIZE));
    try {
      const closed = (await lookup([...batch])).filter((raw) => batch.has(String(raw?.id)));
      for (const raw of closed) if (recordOutcome(raw.id, raw)) recorded++;
      onAnswer?.(closed, [...batch]);
    } catch (e) {
      console.warn('[estimates] Looking up outcomes failed:', e.message);
      failed = true;
    }
  }
  return { recorded, waiting: waiting.length - recorded, failed };
}

// ─── Which version counts ───────────────────────────────────────────

/** Whether a version was entered too late to count: from the scheduled end on, or once the market had closed. */
export function isLate(version, outcome = null) {
  const at = Date.parse(version.at);
  const end = Date.parse(version.endDate ?? outcome?.endDate);
  return version.closed || at >= end || at >= Date.parse(outcome?.closedAt); // comparing with NaN is false
}

/** The market's probability of YES when a version was entered, or null if it had no reliable price. `priceStale` is from earlier versions. */
export function marketEstimate({ yesPrice, noPrice, priceStale, reliablePrice }) {
  if (priceStale || reliablePrice === false) return null;
  return yesPrice ?? (noPrice == null ? null : 1 - noPrice);
}

/**
 * Whether a version was saved with a market price that nothing says is
 * reliable: earlier versions of the app did not check, and saved the middle of
 * any two offers. It stays as it is, and counts as before.
 */
export const isUnchecked = (version) => version.reliablePrice === undefined && marketEstimate(version) != null;

/**
 * The one version of a market's estimate that is scored — the last before its
 * scheduled end — or why there is none.
 *
 * @returns {{ status: 'scored', version: object } | { status: 'waiting' } | { status: 'left out', reason: string }}
 */
export function scoredVersion({ versions, outcome }) {
  if (!outcome) return { status: 'waiting' };
  const leftOut = (reason) => ({ status: 'left out', reason });
  if (outcome.result === 'VOID') return leftOut('The market was cancelled or settled 50/50.');
  const version = versions.filter((v) => !isLate(v, outcome)).at(-1);
  if (!version) return leftOut('Entered after the scheduled end, or after the market closed.');
  if (marketEstimate(version) == null) return leftOut('There was no reliable market price when you entered your last estimate.');
  return { status: 'scored', version };
}
