/**
 * Everything the user saved, as one file, and back.
 *
 * The file holds estimates with all their versions, the journal, positions entered by hand and
 * settings, plus whatever else the app ever saved except copies of Polymarket's data. Importing
 * adds what is missing here. It never deletes or replaces anything, so importing twice adds nothing
 * more. Where the file differs, what is here stays, and the app says so. Either everything in the
 * file is added or, when the browser is out of space, nothing.
 */
import { PREFIX as ESTIMATE_PREFIX, BACKUP_PREFIX as ESTIMATE_COPY } from './estimates';
import { SETTINGS_KEY, SETTINGS_BACKUP_PREFIX as SETTINGS_COPY, JOURNAL_KEY, JOURNAL_BACKUP_PREFIX } from './KellyEngine';
import { AUTO_KEY, keepSetting, readSetting } from './keptSettings';
import { whyNotStored } from './storageFailure';
import { MANUAL_KEY, MANUAL_BACKUP_PREFIX, WALLET_KEY } from './PortfolioEngine';

const APP = 'polymarket-scanner';
const FORMAT = 1;
export const LAST_EXPORT_KEY = 'polymarket-scanner-last-export';
const REMIND_AFTER_MS = 7 * 86_400_000;

const isOurs = (key) => /^(pm_|polymarket[-_])/.test(key) && key !== LAST_EXPORT_KEY;
/** What the app downloads again or finds out again. The history of messages is about this browser: see messages.js, resultWatch.js and marketFacts.js. */
const isCache = (key) => /^(pm_history|pm_watched_results|pm_market_facts|pm_leaderboard_cache|pm_wallet_hist_|pm_tradeflow_|polymarket_base_rates|polymarket-portfolio-cache)/.test(key);
const isMain = (key) => key.startsWith(ESTIMATE_PREFIX) || [SETTINGS_KEY, JOURNAL_KEY, MANUAL_KEY, WALLET_KEY, AUTO_KEY].includes(key);
const isCopy = (key) => key.includes('unreadable:');

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isTime = (x) => typeof x === 'string' && Number.isFinite(Date.parse(x));
const isPrice = (x) => x == null || (Number.isFinite(x) && x >= 0 && x <= 1);
const parse = (text) => { try { return JSON.parse(text); } catch { return undefined; } };
const timeOf = (x) => Date.parse(x) || 0;

/** The same text for the same content, whatever the order of the fields. */
const content = (x) => JSON.stringify(x, (_, v) => (isObject(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

const isVersion = (v) => isObject(v) && isTime(v.at) && v.yes != null && isPrice(v.yes) && isPrice(v.yesPrice) && isPrice(v.noPrice);
const isEstimate = (r) => isObject(r) && ['string', 'number'].includes(typeof r.marketId) && Array.isArray(r.versions) && r.versions.every(isVersion)
  && (r.outcome == null || (isObject(r.outcome) && ['YES', 'NO', 'VOID'].includes(r.outcome.result)));
const isBet = (e) => isObject(e) && (e.id != null || e.marketId != null);
const isPosition = (p) => isObject(p) && p.marketId != null;
const SETTING_IS_VALID = { wallet: (x) => /^0x[0-9a-f]{40}$/i.test(x), autoRefresh: (x) => x === 'true' || x === 'false' };

function storedKeys() {
  return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(isOurs).sort();
}

// ─── Export ─────────────────────────────────────────────────────────

/** @returns {string} the file's text */
export function exportData(now = Date.now()) {
  const file = { app: APP, format: FORMAT, exportedAt: new Date(now).toISOString(), estimates: [], journal: [], positions: [], settings: {}, other: {} };
  const list = (key, copyPrefix, isValid) => { // a list that has damaged parts also goes along as it is
    const text = localStorage.getItem(key);
    const items = parse(text);
    if (!Array.isArray(items) || !items.every(isValid)) file.other[copyPrefix + now] = text;
    return Array.isArray(items) ? items.filter(isValid) : [];
  };
  for (const key of storedKeys()) {
    const text = localStorage.getItem(key);
    if (key.startsWith(ESTIMATE_PREFIX)) {
      const record = parse(text);
      if (isEstimate(record) && key === ESTIMATE_PREFIX + record.marketId) file.estimates.push(record);
      else file.other[`${ESTIMATE_COPY}${key.slice(ESTIMATE_PREFIX.length)}:${now}`] = text;
    } else if (key === JOURNAL_KEY) file.journal = list(key, JOURNAL_BACKUP_PREFIX, isBet);
    else if (key === MANUAL_KEY) file.positions = list(key, MANUAL_BACKUP_PREFIX, isPosition);
    else if (key === SETTINGS_KEY) {
      const settings = parse(text);
      if (isObject(settings)) file.settings.sizer = settings; else file.other[SETTINGS_COPY + now] = text;
    } else if (key === WALLET_KEY) file.settings.wallet = text;
    else if (key === AUTO_KEY) file.settings.autoRefresh = text;
    else if (!isCache(key)) file.other[key] = text;
  }
  return JSON.stringify(file, null, 1);
}

export function exportFileName(now = Date.now()) {
  const d = new Date(now);
  return `${APP}-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
}

// ─── Import ─────────────────────────────────────────────────────────

/** Fields that are empty here are filled from the file; the others stay. */
function fill(here, from) {
  const out = { ...here };
  for (const [key, value] of Object.entries(from)) if (out[key] == null && value != null) out[key] = value;
  return out;
}

function mergeEstimate(here, from) {
  const known = new Set(here.versions.map(content));
  const added = from.versions.filter((v) => !known.has(content(v)) && known.add(content(v)));
  const versions = added.length ? [...here.versions, ...added].sort((a, b) => timeOf(a.at) - timeOf(b.at)) : here.versions;
  return { record: { ...fill(here, from), versions }, added: added.length };
}

function mergeBet(here, from) {
  const known = new Set((here.reEvaluations ?? []).map(content));
  const more = (Array.isArray(from.reEvaluations) ? from.reEvaluations : []).filter((r) => !known.has(content(r)));
  const { resolved, outcome, resolvedAt, autoResolved, result, earlier, resolutionCheckedAt: _, ...rest } = from;
  // What came before a result goes along only where it is the same result
  const out = fill(here, here.resolved && here.outcome !== outcome ? rest : { ...rest, earlier });
  // An old file has a result that the app only guessed, and has taken back here since
  const isTakenBack = !result && here.earlier?.some((e) => e.outcome === outcome && e.resolvedAt === resolvedAt);
  if (!here.resolved && resolved && !isTakenBack) Object.assign(out, fill({ resolved, outcome }, { resolvedAt, autoResolved, result })); // the whole result, or nothing of it
  if (more.length) out.reEvaluations = [...(here.reEvaluations ?? []), ...more];
  return out;
}

const betId = (e) => (e.id == null ? content(e) : `id ${e.id}`);
/** A position without the copy of its market, whose prices change. */
const positionId = ({ market: _, ...position }) => content(position);

/**
 * Works out what to store. `store` holds the changes: key → text.
 * @returns {object} what the import adds
 */
function plan(file, now, store) {
  const result = { markets: 0, versions: 0, outcomes: 0, journal: 0, journalCompleted: 0, positions: 0, settings: 'same', wallet: null, other: 0, differing: 0, skipped: 0 };
  const items = (list, isValid) => {
    const all = Array.isArray(list) ? list : [];
    const valid = all.filter(isValid);
    result.skipped += all.length - valid.length;
    return valid;
  };
  const get = (key) => store.get(key) ?? localStorage.getItem(key);
  const texts = new Set(storedKeys().filter(isCopy).map((key) => localStorage.getItem(key)));
  /** Keep text that cannot be read under another key, before its own key is saved over. */
  const keepCopy = (key, text) => {
    if (text == null || texts.has(text)) return;
    let free = key;
    for (let i = 2; get(free) != null; i++) free = `${key}-${i}`;
    texts.add(text);
    store.set(free, text);
  };

  for (const from of items(file.estimates, isEstimate)) {
    const key = ESTIMATE_PREFIX + from.marketId;
    const text = get(key);
    const here = parse(text);
    if (!Array.isArray(here?.versions)) {
      keepCopy(`${ESTIMATE_COPY}${from.marketId}:${now}`, text);
      store.set(key, JSON.stringify(from));
      result.markets++;
      result.versions += from.versions.length;
      continue;
    }
    if (here.outcome && from.outcome && here.outcome.result !== from.outcome.result) result.differing++;
    const { record, added } = mergeEstimate(here, from);
    if (content(record) === content(here)) continue;
    store.set(key, JSON.stringify(record));
    result.versions += added;
    if (!here.outcome && record.outcome) result.outcomes++;
  }

  /** A stored list and whether all of it can be read. */
  const listHere = (key) => {
    const stored = parse(get(key));
    const list = Array.isArray(stored) ? stored.filter((e) => e && typeof e === 'object') : [];
    return { list, damaged: get(key) != null && !(Array.isArray(stored) && stored.length === list.length) };
  };
  const setList = (key, copyPrefix, { damaged }, list) => {
    if (damaged) keepCopy(copyPrefix + now, get(key));
    store.set(key, JSON.stringify(list));
  };

  const journal = listHere(JOURNAL_KEY);
  let bets = [...journal.list];
  for (const from of items(file.journal, isBet)) {
    const at = bets.findIndex((e) => betId(e) === betId(from));
    if (at < 0) { bets.push(from); result.journal++; continue; }
    if (bets[at].resolved && from.resolved && bets[at].outcome !== from.outcome) result.differing++;
    const merged = mergeBet(bets[at], from);
    if (content(merged) === content(bets[at])) continue;
    bets[at] = merged;
    result.journalCompleted++;
  }
  if (result.journal) bets = bets.sort((a, b) => timeOf(b.createdAt) - timeOf(a.createdAt)); // newest first
  if (result.journal || result.journalCompleted) setList(JOURNAL_KEY, JOURNAL_BACKUP_PREFIX, journal, bets);

  // Two equal positions may both be real, so they are counted, not dropped
  const manual = listHere(MANUAL_KEY);
  const count = new Map();
  for (const p of manual.list) count.set(positionId(p), (count.get(positionId(p)) ?? 0) + 1);
  const newPositions = items(file.positions, isPosition).filter((p) => {
    const left = count.get(positionId(p)) ?? 0;
    count.set(positionId(p), left - 1);
    return left <= 0;
  });
  result.positions = newPositions.length;
  if (newPositions.length) setList(MANUAL_KEY, MANUAL_BACKUP_PREFIX, manual, [...manual.list, ...newPositions]);

  const settings = isObject(file.settings) ? file.settings : {};
  const notes = [];
  if (isObject(settings.sizer)) {
    const text = get(SETTINGS_KEY);
    const here = parse(text);
    const merged = isObject(here) ? fill(here, settings.sizer) : settings.sizer;
    if (!isObject(here)) keepCopy(SETTINGS_COPY + now, text);
    if (!isObject(here) || content(merged) !== content(here)) { store.set(SETTINGS_KEY, JSON.stringify(merged)); notes.push('added'); }
    if (Object.entries(settings.sizer).some(([k, v]) => v != null && content(v) !== content(merged[k]))) notes.push('kept');
  } else if (settings.sizer !== undefined) result.skipped++;
  for (const [name, key] of [['wallet', WALLET_KEY], ['autoRefresh', AUTO_KEY]]) {
    const value = settings[name];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !SETTING_IS_VALID[name](value)) result.skipped++;
    else if (get(key) == null) { store.set(key, value); notes.push('added'); if (name === 'wallet') result.wallet = value; }
    else if (get(key) !== value) notes.push('kept');
  }
  result.settings = notes.includes('kept') ? 'kept' : notes.includes('added') ? 'added' : 'same';

  for (const [key, text] of Object.entries(isObject(file.other) ? file.other : {})) {
    if (typeof text !== 'string' || !isOurs(key) || isCache(key) || isMain(key)) { result.skipped++; continue; }
    if (isCopy(key)) {
      if (storedKeys().some((k) => !store.has(k) && localStorage.getItem(k) === text)) continue; // the original is here
      const before = store.size;
      keepCopy(key, text);
      result.other += store.size - before;
    }
    else if (get(key) == null) { store.set(key, text); result.other++; }
  }
  return result;
}

/** @returns {{ ok: true, markets: number, versions: number, outcomes: number, journal: number, journalCompleted: number, positions: number, settings: 'added'|'kept'|'same', wallet: string|null, other: number, differing: number, skipped: number } | { ok: false, error: string }} */
export function importData(text, now = Date.now()) {
  const file = parse(text);
  if (!isObject(file) || file.app !== APP || !Number.isInteger(file.format)) return { ok: false, error: 'This file is not an export of this app. Nothing was imported.' };
  if (file.format > FORMAT) return { ok: false, error: 'This file was made by a newer version of this app. Nothing was imported.' };
  const before = new Map();
  try {
    const nothingWaits = firstNotExported() == null;
    const store = new Map();
    const result = plan(file, now, store);
    for (const [key, value] of store) {
      const old = localStorage.getItem(key);
      localStorage.setItem(key, value);
      before.set(key, old);
    }
    // Then the file is an export of all that is here now
    const madeAt = timeOf(file.exportedAt);
    if (nothingWaits && madeAt > (lastExport() ?? 0) && madeAt <= now) markExported(madeAt);
    window.dispatchEvent(new StorageEvent('storage', { key: null })); // every screen reads its data again
    return { ok: true, ...result };
  } catch (e) {
    // Undo: new items first, which makes room for the old texts
    for (const [key, old] of before) if (old == null) localStorage.removeItem(key);
    for (const [key, old] of before) if (old != null) localStorage.setItem(key, old);
    console.warn('[backup] Import failed:', e.message);
    return { ok: false, error: `Nothing was imported. ${whyNotStored(e)}` };
  }
}

// ─── The reminder ───────────────────────────────────────────────────

/** Whether there is anything the user would miss: an estimate, a journal entry or a position. */
export function hasSavedData() {
  try {
    return storedKeys().some((key) => key.startsWith(ESTIMATE_PREFIX) || isCopy(key))
      || [JOURNAL_KEY, MANUAL_KEY].some((key) => !['[]', null].includes(localStorage.getItem(key)));
  } catch { return false; }
}

const exportListeners = new Set();
/** Calls `listener` after an export, here or in another tab. Returns a function that stops it. */
export function onExported(listener) {
  const onStorage = (e) => { if (e.key === null || e.key === LAST_EXPORT_KEY) listener(); };
  exportListeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => { exportListeners.delete(listener); window.removeEventListener('storage', onStorage); };
}

export function markExported(now = Date.now()) {
  keepSetting(LAST_EXPORT_KEY, new Date(now).toISOString());
  exportListeners.forEach((listener) => listener());
}

/** When the data was last exported (ms), or null. */
export function lastExport() {
  return Date.parse(readSetting(LAST_EXPORT_KEY)) || null;
}

/** When the user entered each estimate, journal entry, result and position that is saved. 0 where that is not known. */
function timesEntered() {
  const list = (key) => { const x = parse(localStorage.getItem(key)); return Array.isArray(x) ? x.filter(isObject) : x == null && localStorage.getItem(key) == null ? [] : [{}]; };
  return [
    ...storedKeys().filter((key) => key.startsWith(ESTIMATE_PREFIX)).flatMap((key) => parse(localStorage.getItem(key))?.versions ?? [{}]).map((v) => timeOf(v?.at)),
    ...storedKeys().filter(isCopy).map(() => 0),
    ...list(JOURNAL_KEY).flatMap((e) => [timeOf(e.createdAt), ...(e.reEvaluations ?? []).map((r) => timeOf(r?.timestamp)), ...(e.resolvedAt && !e.autoResolved ? [timeOf(e.resolvedAt)] : [])]),
    ...list(MANUAL_KEY).map((p) => Number(p.addedAt) || 0),
  ];
}

/** When the user entered the first thing that is in no export yet (ms), or null. */
function firstNotExported() {
  try {
    const last = lastExport() ?? -1;
    const times = timesEntered().filter((at) => at > last);
    return times.length > 0 ? times.reduce((a, b) => Math.min(a, b)) : null;
  } catch { return null; }
}

/** Row 9. @returns {{ last: number|null } | null} the last export, if something was entered since that has waited for 7 days, else null */
export function exportReminder(now = Date.now()) {
  const first = firstNotExported();
  return first != null && now - first >= REMIND_AFTER_MS ? { last: lastExport() } : null;
}
