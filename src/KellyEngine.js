import { computeEffectiveFeeRate, computeFeePerShare, isFeeKnown } from './feeCalculator';
import { allInCost, offersFor } from './executionCost';
import { KELLY_DEFAULT_BANKROLL, KELLY_DEFAULT_MAX_POSITION_PCT, KELLY_DEFAULT_FRACTION, MS_PER_DAY } from './engineConfig';
import { keepSetting, readSetting } from './keptSettings';
import { plainPrice } from './formatters';
import { hasStored, whyNotStored } from './storageFailure';
import { lowestAsk, tradedPrice } from './utils/quotePrice';
import { outcomeOf } from './utils/outcomes';

/**
 * KellyEngine.js — the Kelly formula for the user's own estimate, their limits,
 * and their decision journal. Everything is an exact calculation from the
 * estimate, the settings, the price and the order book: the app adds no
 * judgement of its own about how good an estimate is.
 */

// ─── Settings & Storage ─────────────────────────────────────────────

export const SETTINGS_KEY = 'pm_kelly_settings';
export const JOURNAL_KEY = 'pm_kelly_journal';
/** Copies of a stored journal, or of settings, that could not be read, made before saving over them. */
export const JOURNAL_BACKUP_PREFIX = 'pm_kelly_journal_unreadable:';
export const SETTINGS_BACKUP_PREFIX = 'pm_kelly_settings_unreadable:';

const JOURNAL_LIST_SIZE = 200;

const DEFAULT_SETTINGS = {
  bankroll: KELLY_DEFAULT_BANKROLL,
  maxPositionPct: KELLY_DEFAULT_MAX_POSITION_PCT, // % of bankroll in one side of one market, holdings included
  maxTotalExposure: 80,                           // % of bankroll across all positions
  minPracticalBet: 5,                             // $ minimum to bother placing
  defaultFraction: KELLY_DEFAULT_FRACTION,        // the Kelly fraction every bet uses
};

const settingsListeners = new Set();

/** Calls `listener` whenever the settings change, here or in another tab. Returns a function that stops it. */
export function onKellySettingsChange(listener) {
  const onStorage = (e) => { if (e.key === null || e.key === SETTINGS_KEY) listener(); };
  settingsListeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => { settingsListeners.delete(listener); window.removeEventListener('storage', onStorage); };
}

/** Stored text → the settings, {} without any, or null when it cannot be read. */
function parseSettings(text) {
  if (text == null) return {};
  try {
    const stored = JSON.parse(text);
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : null;
  } catch { return null; }
}
/** Whether settings are stored that cannot be read, so that the defaults are used. */
export const areKellySettingsUnreadable = () => parseSettings(readSetting(SETTINGS_KEY)) === null;

/** The saved settings; a missing or damaged one falls back to its default. Settings of deleted features are kept. */
export function getKellySettings() {
  const settings = { ...parseSettings(readSetting(SETTINGS_KEY)) };
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    if (!(Number.isFinite(settings[key]) && settings[key] >= 0)) settings[key] = value;
  }
  return settings;
}

/** If the browser does not store them, they count until the app is closed: see keptSettings.js. */
export function saveKellySettings(settings) {
  keepSetting(SETTINGS_KEY, JSON.stringify(settings), () => {
    const stored = localStorage.getItem(SETTINGS_KEY);
    if (!parseSettings(stored)) localStorage.setItem(SETTINGS_BACKUP_PREFIX + Date.now(), stored);
  });
  settingsListeners.forEach((listener) => listener());
}

// ─── Core Kelly Calculation ─────────────────────────────────────────

/**
 * Calculate Kelly fraction for a binary market.
 *
 * Everything is priced at the ALL-IN cost per share c̄ — what you actually pay
 * for a share that returns $1 if your side wins (fill price + taker fee):
 *   EV per share   = p − c̄
 *   EV per dollar  = p / c̄ − 1
 *   full Kelly f*  = (p − c̄) / (1 − c̄)
 * Without `opts.cost`, c̄ = quoted price + its taker fee (no slippage).
 *
 * @param {number} estProb - Your estimated probability of YES (0–1)
 * @param {number} marketPrice - Quoted price of the selected side (0–1)
 * @param {string} side - 'YES' or 'NO'
 * @param {Object} [feeParams] - market.feeParams; null = no fees
 * @param {Object} [opts]
 * @param {number} [opts.cost] - all-in cost per share (e.g. from allInCost)
 * @param {number} [opts.maxFraction] - your Kelly fraction λ (settings.defaultFraction), used as it is
 * @param {{ fraction: number, cost: number }} [opts.fullBet] - the best full bet on the
 *   actual offers (share of bankroll, and its all-in cost per share), which replaces
 *   f* above: that formula holds only when every share costs the same
 * @returns {Object} Kelly analysis result
 */
export function calculateKelly(estProb, marketPrice, side = 'YES', feeParams = null, opts = {}) {
  // Validate inputs
  if (!(estProb >= 0 && estProb <= 1 && marketPrice > 0 && marketPrice < 1) || (side !== 'YES' && side !== 'NO')) {
    return { valid: false, reason: 'Invalid inputs' };
  }
  if (!isFeeKnown(feeParams)) return { valid: false, reason: 'The fee is not known' };

  // p = probability the selected side wins
  const p = side === 'YES' ? estProb : 1 - estProb;
  const q = 1 - p;

  // Expected return per dollar at the quoted price, before any costs
  const edge = p / marketPrice - 1;
  // Fee as a fraction of trade value at the quoted price (for display)
  const takerFeeRate = computeEffectiveFeeRate(marketPrice, feeParams);

  // All-in cost per share
  const cost = Number.isFinite(opts.cost) && opts.cost > 0
    ? opts.cost
    : marketPrice + computeFeePerShare(marketPrice, feeParams);
  if (cost >= 1) {
    return {
      valid: true, noEdge: true, side, estProb, marketPrice, cost, breakEvenProb: cost,
      gapPp: (p - cost) * 100, edge: edge * 100, feeAdjustedEdge: -100, takerFeeRate, fullKelly: 0,
      evPerShare: p - cost,
      reason: 'Costs exceed the $1 payout',
    };
  }
  const b = (1 - cost) / cost; // net odds: profit per dollar risked, after costs
  const netEdge = p / cost - 1; // EV per dollar, after costs

  // Break-even: your side must win more often than c̄
  const breakEvenProb = cost;
  const gapPp = (p - cost) * 100;

  // Your estimate says a share is worth no more than it costs (or by rounding error): the best bet is $0
  if (gapPp < 1e-9 && !opts.fullBet) {
    return {
      valid: true,
      noEdge: true,
      side,
      estProb,
      marketPrice,
      cost,
      breakEvenProb,
      gapPp,
      edge: edge * 100,
      feeAdjustedEdge: netEdge * 100,
      takerFeeRate,
      fullKelly: 0,
      evPerShare: p - cost,
      reason: p > marketPrice
        ? 'Your estimate is above the market price, but not above the cost of buying'
        : 'Your estimate is not above the market price',
    };
  }

  // Full Kelly: the best bet on the actual offers, else f* = (p − c̄) / (1 − c̄)
  const { fraction: fullKelly, cost: fullCost } = opts.fullBet ?? { fraction: (p - cost) / (1 - cost), cost };

  const fullGapPp = (p - fullCost) * 100;
  const fractionMultiplier = opts.maxFraction > 0 && opts.maxFraction <= 1 ? opts.maxFraction : DEFAULT_SETTINGS.defaultFraction;
  const fractionalKelly = fullKelly * fractionMultiplier;

  // Expected growth rate (log utility)
  const growthRate = fractionalKelly > 0
    ? p * Math.log(1 + fractionalKelly * b) + q * Math.log(1 - fractionalKelly)
    : 0;

  return {
    valid: true,
    noEdge: false,
    side,
    estProb,
    marketPrice,
    cost,
    breakEvenProb,
    gapPp,
    edge: edge * 100,
    feeAdjustedEdge: netEdge * 100,
    takerFeeRate,
    fullKelly,
    fullCost,
    fullGapPp,
    feeAdjustedFullKelly: fullKelly, // kept for callers; costs are now in fullKelly
    fractionalKelly,
    fractionMultiplier,
    odds: b,
    growthRate,
    expectedValue: netEdge,
    evPerShare: p - cost,
  };
}

/**
 * The bet in dollars that maximises expected log growth when shares are bought
 * from `offers`, cheapest first (P = `p`, bet includes fees):
 *   p·ln(bankroll − bet + shares) + (1 − p)·ln(bankroll − bet)
 * Never more than is on offer or than the bankroll.
 *
 * Each offer is bought until one more share stops adding growth. At all-in
 * cost c that is where p(1 − c)/(wealth if won) = (1 − p)c/(wealth if lost).
 */
function bestFullBet(p, offers, bankroll) {
  if (!(bankroll > 0)) return 0;
  let ifWon = bankroll;
  let ifLost = bankroll;
  for (const { price, fee, size } of offers) {
    const c = price + fee;
    if (!(c < 1)) break;
    const shares = Math.min(size, (p * (1 - c) * ifLost - (1 - p) * c * ifWon) / (c * (1 - c)));
    if (!(shares > 0)) break;
    ifWon += shares * (1 - c);
    ifLost -= shares * c;
    if (shares < size) break;
  }
  return bankroll - ifLost;
}

/**
 * Kelly on the offers you'd actually fill against: the best full bet on them
 * (see bestFullBet), then the fraction λ of it.
 *
 * @param {object} opts — calculateKelly's inputs plus allInCost's:
 *   { estProb, side, marketPrice, feeParams, bankroll, maxFraction, book, bookSide, ask, spread }
 * @returns {{ kelly: object, quote: object, fullDollars: number }} kelly and quote are
 *   priced at the suggested bet's own cost; fullDollars is the best full bet
 */
export function calculateKellyAtExecution({
  estProb, side, marketPrice, feeParams = null, bankroll, maxFraction,
  book = null, bookSide = 'YES', ask = null, spread = null,
}) {
  const order = { side, price: marketPrice, ask, spread, book, bookSide, feeParams };
  const kellyAt = (cost, fullBet) => calculateKelly(estProb, marketPrice, side, feeParams, { cost, maxFraction, fullBet });

  const { offers } = offersFor(order);
  const fullDollars = bestFullBet(side === 'YES' ? estProb : 1 - estProb, offers, bankroll);

  // Not worth buying at the cheapest offer means not worth it at any size
  const first = allInCost({ ...order, dollars: 0 });
  const cheapest = kellyAt(offers.length > 0 ? offers[0].price + offers[0].fee : first.cost);
  if (!cheapest.valid || cheapest.noEdge) return { kelly: cheapest, quote: first, fullDollars };
  if (!(fullDollars > 0)) {
    const reason = first.noSellers ? 'Nobody is selling this side' : 'There is no bankroll to bet';
    return { kelly: { ...cheapest, noEdge: true, fullKelly: 0, fractionalKelly: 0, reason }, quote: first, fullDollars };
  }

  const fullBet = { fraction: fullDollars / bankroll, cost: allInCost({ ...order, dollars: fullDollars }).cost };
  const dollars = kellyAt(fullBet.cost, fullBet).fractionalKelly * bankroll;
  const quote = allInCost({ ...order, dollars });
  return { kelly: kellyAt(quote.cost, fullBet), quote, fullDollars };
}

// ─── Sensitivity Table ──────────────────────────────────────────────

/**
 * Generate a sensitivity table showing how Kelly changes across
 * different probability estimates.
 *
 * @param {number} marketPrice - Current market price
 * @param {number} centerProb - Your center estimate
 * @param {string} side - 'YES' or 'NO'
 * @param {Object} settings - Kelly settings
 * @param {Object} feeParams - market.feeParams
 * @param {Object} [order] - { maxFraction, book, bookSide, ask }, passed to calculateKellyAtExecution
 * @returns {Array} Rows of sensitivity data
 */
export function calculateSensitivityTable(marketPrice, centerProb, side = 'YES', settings = null, feeParams = null, order = {}) {
  const s = settings || getKellySettings();
  const rows = [];

  // Generate range: centerProb +/- 15pp in 2.5pp steps
  const steps = [];
  for (let delta = -15; delta <= 15; delta += 2.5) {
    const prob = centerProb + delta / 100;
    if (prob > 1e-9 && prob < 1 - 1e-9) {
      steps.push(prob);
    }
  }

  for (const prob of steps) {
    const { kelly } = calculateKellyAtExecution({ ...order, estProb: prob, side, marketPrice, feeParams, bankroll: s.bankroll });
    const dollars = kelly.valid && !kelly.noEdge
      ? Math.max(0, kelly.fractionalKelly * s.bankroll)
      : 0;

    // Apply position cap
    const maxDollars = s.bankroll * (s.maxPositionPct / 100);
    const cappedDollars = Math.min(dollars, maxDollars);

    rows.push({
      prob,
      probPct: (prob * 100).toFixed(1),
      isCenter: Math.abs(prob - centerProb) < 0.001,
      kelly,
      rawDollars: dollars,
      cappedDollars,
      capped: cappedDollars < dollars,
      belowMinimum: cappedDollars > 0 && cappedDollars < s.minPracticalBet,
      shares: kelly.cost > 0 ? cappedDollars / kelly.cost : 0,
    });
  }

  return rows;
}

// ─── Scenario Analysis ──────────────────────────────────────────────

/**
 * Calculate outcomes under different scenarios.
 *
 * @param {number} betSize - Dollar amount of the bet
 * @param {number} marketPrice - Price paid per share of the SELECTED side —
 *   pass the all-in cost (fill price + fee) so profit and EV are net of costs
 * @param {string} side - 'YES' or 'NO'
 * @param {number} estProb - Estimated probability of YES (the event)
 * @param {Object} settings - Kelly settings
 * @param {number} [markPrice] - the side's market price, which the "price moves"
 *   scenarios move from (default: marketPrice). The cost paid includes fee and
 *   slippage, so marking from it would overstate paper P&L by that much.
 * @returns {Object} Scenario analysis
 */
export function calculateScenarios(betSize, marketPrice, side, estProb, settings = null, markPrice = marketPrice) {
  const s = settings || getKellySettings();

  // Shares purchased at the selected side's own price.
  const entryPrice = marketPrice;
  const shares = betSize / entryPrice;

  // Win scenario: each share pays $1
  const winPayout = shares * 1;
  const winProfit = winPayout - betSize;
  const winReturn = betSize > 0 ? (winProfit / betSize) * 100 : 0;

  // Lose scenario: shares worth $0
  const lossAmount = betSize;

  // Expected value
  const winProb = side === 'YES' ? estProb : (1 - estProb);
  const ev = winProb * winProfit - (1 - winProb) * lossAmount;
  const evPct = betSize > 0 ? (ev / betSize) * 100 : 0;
  const evPerShare = winProb - entryPrice; // p − c̄

  // Impact on bankroll
  const bankrollAfterWin = s.bankroll - betSize + winPayout;
  const bankrollAfterLoss = s.bankroll - betSize;
  const expectedBankroll = winProb * bankrollAfterWin + (1 - winProb) * bankrollAfterLoss;

  // Partial scenarios (market moves but doesn't resolve)
  const partialScenarios = [
    { label: 'Price +10c', priceMove: 0.10 },
    { label: 'Price +5c', priceMove: 0.05 },
    { label: 'Price -5c', priceMove: -0.05 },
    { label: 'Price -10c', priceMove: -0.10 },
  ].map((s) => {
    const newPrice = Math.max(0.01, Math.min(0.99, markPrice + s.priceMove));
    const paperValue = shares * newPrice;
    const paperPnl = paperValue - betSize;
    return {
      ...s,
      newPrice,
      paperValue,
      paperPnl,
      paperPnlPct: betSize > 0 ? (paperPnl / betSize) * 100 : 0,
    };
  });

  return {
    betSize,
    shares,
    entryPrice,
    side,
    win: { payout: winPayout, profit: winProfit, returnPct: winReturn, prob: winProb },
    loss: { amount: lossAmount, prob: 1 - winProb },
    ev,
    evPct,
    evPerShare,
    bankrollAfterWin,
    bankrollAfterLoss,
    expectedBankroll,
    partialScenarios,
  };
}

// ─── Portfolio Constraints ──────────────────────────────────────────

/** What a holding without a reliable price counts as in dollars: each share at its lowest offer to sell, or $1 (`at`). */
const limitValue = (h) => h.shares * (h.at ?? 1);
/** Names the holdings without a reliable price, largest first. */
function unpricedNote(unpriced) {
  const named = unpriced.slice(0, 3).map((h) => `${h.shares.toFixed(0)} shares of "${h.question.slice(0, 60)}" at ${(h.at ?? 1) === 1 ? '$1' : plainPrice(h.at)}`).join(', ');
  const more = unpriced.length > 3 ? ` and ${unpriced.length - 3} more` : '';
  return `${named}${more}. They have no reliable price, so each share counts as its lowest offer to sell, or $1 without one`;
}

/**
 * Apply the user's own limits to a proposed bet.
 *
 * @param {number} rawDollars - Unconstrained bet size
 * @param {Object} market - Market data
 * @param {Object} portfolio - Portfolio hook data (optional)
 * @param {Object} settings - Kelly settings
 * @param {'YES'|'NO'|null} side - Side being bet; when unknown, shares held on
 *   both sides of this market count towards the position limit
 * @returns {Object} Constrained sizing result
 */
export function applyPortfolioConstraints(rawDollars, market, portfolio = null, settings = null, side = null) {
  const s = settings || getKellySettings();
  const constraints = [];
  let adjustedDollars = rawDollars;
  let noBetReason = null; // set when a holding without a reliable price rules out any bet

  // 1. Max position size, counting what is already held on this side. A share
  // without a reliable price counts as below.
  const maxPosition = s.bankroll * (s.maxPositionPct / 100);
  const shares = portfolio?.hasPortfolio ? portfolio.heldShares?.(market) : null;
  const held = (side !== 'NO' ? (shares?.yes ?? 0) * (market.yesPrice ?? lowestAsk(market, 'YES') ?? 1) : 0)
    + (side !== 'YES' ? (shares?.no ?? 0) * (market.noPrice ?? lowestAsk(market, 'NO') ?? 1) : 0);
  const room = Math.max(0, maxPosition - held);
  if (adjustedDollars > room) {
    constraints.push({
      type: 'MAX_POSITION',
      label: `Capped at ${s.maxPositionPct}% of bankroll ($${maxPosition.toFixed(0)})`
        + (held > 0 ? `, counting the $${held.toFixed(0)} you already hold` : ''),
      original: adjustedDollars,
    });
    adjustedDollars = room;
  }

  // 2. Max total exposure. A share without a reliable price counts as its
  // lowest offer to sell here, or $1 (the most it can be worth) when nobody
  // sells, and only here, never in the value or P&L shown.
  const summary = portfolio?.hasPortfolio ? portfolio.summary : null;
  const pricedExposure = summary?.totalValue || 0;
  const unpriced = [...(summary?.unpriced ?? [])].sort((a, b) => limitValue(b) - limitValue(a));
  const unpricedExposure = unpriced.reduce((sum, h) => sum + limitValue(h), 0);
  const currentExposure = pricedExposure + unpricedExposure;
  const maxExposure = s.bankroll * (s.maxTotalExposure / 100);
  const remaining = Math.max(0, maxExposure - currentExposure);
  if (adjustedDollars > remaining) {
    constraints.push({
      type: 'MAX_EXPOSURE',
      label: `Total exposure limit: $${remaining.toFixed(0)} remaining of $${maxExposure.toFixed(0)} max`
        + (unpricedExposure > 0 ? `, counting ${unpricedNote(unpriced)}` : ''),
      original: adjustedDollars,
    });
    if (remaining === 0 && pricedExposure < maxExposure) {
      noBetReason = `Your $${maxExposure.toFixed(0)} exposure limit is reached, counting ${unpricedNote(unpriced)}.`;
    }
    adjustedDollars = remaining;
  }

  // 3. Minimum practical bet check
  const belowMinimum = adjustedDollars > 0 && adjustedDollars < s.minPracticalBet;
  if (belowMinimum) {
    constraints.push({
      type: 'BELOW_MINIMUM',
      label: `Below minimum practical bet of $${s.minPracticalBet}`,
    });
  }

  const pctOfBankroll = s.bankroll > 0 ? (adjustedDollars / s.bankroll) * 100 : 0;

  return {
    rawDollars,
    adjustedDollars: Math.max(0, adjustedDollars),
    constraints,
    noBetReason,
    belowMinimum,
    pctOfBankroll,
    effective: !belowMinimum && adjustedDollars > 0,
  };
}

// ─── Decision Journal ───────────────────────────────────────────────

/** Stored text → its entries, or null if it isn't a journal. */
function parseJournal(text) {
  try {
    const entries = JSON.parse(text);
    return Array.isArray(entries) ? entries.filter((e) => e && typeof e === 'object') : null;
  } catch { return null; }
}

/** Every entry, newest first. Nothing but deleteJournalEntry ever removes one. */
export function getAllJournalEntries() {
  try {
    return parseJournal(localStorage.getItem(JOURNAL_KEY)) ?? [];
  } catch { return []; }
}

/** The newest entries: as many as the journal lists at once. */
export function getJournalEntries() {
  return getAllJournalEntries().slice(0, JOURNAL_LIST_SIZE);
}

/** Throws when the browser refuses. If the copy fails so does the save: unreadable text is never lost. */
function writeJournal(entries) {
  const stored = localStorage.getItem(JOURNAL_KEY);
  if (stored != null && !parseJournal(stored)) localStorage.setItem(JOURNAL_BACKUP_PREFIX + Date.now(), stored);
  localStorage.setItem(JOURNAL_KEY, JSON.stringify(entries));
  journalListeners.forEach((listener) => listener());
}

const journalListeners = new Set();

/** Calls `listener` whenever the journal changes, here or in another tab. Returns a function that stops it. */
export function onJournalChange(listener) {
  const onStorage = (e) => { if (e.key === null || e.key === JOURNAL_KEY) listener(); };
  journalListeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => { journalListeners.delete(listener); window.removeEventListener('storage', onStorage); };
}

/**
 * What of the journal cannot be read: 'all' of what is stored, 'earlier' for a
 * copy made before new entries were saved, or null.
 */
export function unreadableJournal() {
  try {
    const stored = localStorage.getItem(JOURNAL_KEY);
    if (stored != null && !parseJournal(stored)) return 'all';
    return hasStored(JOURNAL_BACKUP_PREFIX) ? 'earlier' : null;
  } catch { return null; }
}

/**
 * @param {function} [onFailure] — gets the reason, a sentence for the user, if it was not stored. The same below.
 * @returns {object|null} the entry as stored, or null if it was not
 */
export function saveJournalEntry(entry, onFailure) {
  try {
    const newEntry = {
      id: `j_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString(),
      ...entry,
      reEvaluations: [],
      resolved: false,
      outcome: null,
    };
    writeJournal([newEntry, ...getAllJournalEntries()]);
    return newEntry;
  } catch (e) {
    onFailure?.(whyNotStored(e));
    return null;
  }
}

/** Change the stored list. `change` returns the new one, or null for no change. → whether it was stored */
function changeJournal(entryId, change, onFailure) {
  try {
    const entries = getAllJournalEntries();
    const entry = entries.find((e) => e.id === entryId);
    if (!entry) {
      onFailure?.('This entry is not in your journal any more.');
      return false;
    }
    const next = change(entries, entry);
    if (!next) return false;
    writeJournal(next);
    return true;
  } catch (e) {
    onFailure?.(whyNotStored(e));
    return false;
  }
}

export function addReEvaluation(entryId, reEval, onFailure) {
  return changeJournal(entryId, (entries, entry) => {
    entry.reEvaluations = [...(entry.reEvaluations ?? []), { timestamp: new Date().toISOString(), ...reEval }];
    return entries;
  }, onFailure);
}

/** The user says how a bet ended. */
export function resolveJournalEntry(entryId, outcome, { onFailure } = {}) {
  return changeJournal(entryId, (entries, entry) => {
    entry.resolved = true;
    entry.outcome = outcome; // 'WIN', 'LOSS', or 'SCRATCH'
    entry.resolvedAt = new Date().toISOString();
    return entries;
  }, onFailure);
}

/** Merge fields into an entry (auto-resolution check stamps, markouts). */
export function updateJournalEntry(entryId, patch) {
  return changeJournal(entryId, (entries, entry) => { Object.assign(entry, patch); return entries; });
}

export function deleteJournalEntry(entryId, onFailure) {
  return changeJournal(entryId, (entries, entry) => entries.filter((e) => e !== entry), onFailure);
}

// ─── Calibration Tracking ───────────────────────────────────────────

const LOG_LOSS_CLIP = 0.01;

/**
 * Whether the event (YES) happened, from a resolved entry: 1, 0, or null
 * (unresolved / scratched). `estProb` is P(YES) whichever side was bet, so it
 * must be scored against YES, not against "the chosen side won".
 */
export function yesOutcome(entry) {
  if (!entry?.resolved || (entry.outcome !== 'WIN' && entry.outcome !== 'LOSS')) return null;
  return (entry.side === 'YES') === (entry.outcome === 'WIN') ? 1 : 0;
}

/** The market's P(YES) when the entry was recorded (marketPrice is the chosen side's price). */
export function marketYesProb(entry) {
  if (!Number.isFinite(entry?.marketPrice)) return null;
  return entry.side === 'NO' ? 1 - entry.marketPrice : entry.marketPrice;
}

const brier = (p, y) => (p - y) ** 2;
function logLoss(p, y) {
  const q = Math.min(1 - LOG_LOSS_CLIP, Math.max(LOG_LOSS_CLIP, p));
  return -(y * Math.log(q) + (1 - y) * Math.log(1 - q));
}

/**
 * Compute calibration metrics: bucket predictions of P(YES) and see how often
 * YES actually happened; score them (Brier, log loss) and benchmark them
 * against the market price at the time of the bet.
 *
 * @param {object[]} [entries] — journal entries (default: the stored journal)
 */
export function computeCalibrationMetrics(entries = getAllJournalEntries()) {
  const scored = entries
    .map((e) => ({ e, y: yesOutcome(e) }))
    .filter(({ e, y }) => y != null && Number.isFinite(e.estProb));
  if (scored.length === 0) return { buckets: [], totalResolved: 0 };

  // Bucket by predicted P(YES) (in 10% bands)
  const buckets = [];
  for (let lower = 0; lower < 100; lower += 10) {
    const upper = lower + 10;
    const inBucket = scored.filter(({ e }) => {
      const pct = Math.round(e.estProb * 1e9) / 1e7; // 1 - 0.9 is 0.09999…, which is 10%
      return pct >= lower && (pct < upper || (upper === 100 && pct <= 100));
    });
    if (inBucket.length === 0) continue;

    const yesCount = inBucket.filter(({ y }) => y === 1).length;
    const actualRate = yesCount / inBucket.length;

    buckets.push({
      range: `${lower}-${upper}%`,
      averageEstimate: inBucket.reduce((sum, { e }) => sum + e.estProb, 0) / inBucket.length,
      count: inBucket.length,
      wins: yesCount, // YES outcomes in the bucket
      actualRate,
    });
  }

  // Overall metrics
  const totalResolved = scored.length;
  const totalWins = scored.filter(({ e }) => e.outcome === 'WIN').length;
  const overallWinRate = totalWins / totalResolved;

  const mean = (fn) => scored.reduce((sum, s) => sum + fn(s), 0) / totalResolved;
  const brierScore = mean(({ e, y }) => brier(e.estProb, y));
  const logLossScore = mean(({ e, y }) => logLoss(e.estProb, y));

  // Benchmark: the market's own P(YES) at entry, on the entries that have it
  const benchmarked = scored.filter(({ e }) => marketYesProb(e) != null);
  let marketBrier = null;
  let marketLogLoss = null;
  if (benchmarked.length > 0) {
    const n = benchmarked.length;
    marketBrier = benchmarked.reduce((s, { e, y }) => s + brier(marketYesProb(e), y), 0) / n;
    marketLogLoss = benchmarked.reduce((s, { e, y }) => s + logLoss(marketYesProb(e), y), 0) / n;
  }

  return {
    buckets,
    totalResolved,
    totalWins,
    overallWinRate,
    brierScore,
    logLoss: logLossScore,
    marketBrier,
    marketLogLoss,
    benchmarkCount: benchmarked.length,
  };
}

// ─── Markouts (line value) ──────────────────────────────────────────
//
// How far the price of the side you bet moved in your favour 1 and 7 days
// after you recorded the decision, in cents: price(t + h) − entry price.
// Unlike P&L this needs no resolution, so it can be seen within days.
// (A true "closing line" is ill-defined here: prices run to 0/1 at
// settlement, and old price history gets pruned — so values are stored once
// found.) A horizon at/after the market's end, or one where the price has
// already settled, is not applicable (stored as null).

export const MARKOUT_HORIZONS = [
  { key: 'markout1d', days: 1 },
  { key: 'markout7d', days: 7 },
];
const MARKOUT_WINDOW_S = 6 * 3600; // look back this far from t + h for the last price
const MARKOUT_GIVE_UP_DAYS = 30; // no history this long after t + h → treat as unavailable
const MARKOUT_MAX_FETCHES = 20; // per run

function sideTokenId(entry) {
  return entry.side === 'NO' ? entry.noTokenId : entry.yesTokenId;
}

/** The markouts an entry is due for: horizon passed, not yet stored. */
function dueMarkouts(entry, now) {
  const created = Date.parse(entry.createdAt);
  if (!Number.isFinite(created) || !sideTokenId(entry) || !Number.isFinite(entry.marketPrice)) return [];
  return MARKOUT_HORIZONS.filter((h) => entry[h.key] === undefined && created + h.days * MS_PER_DAY <= now);
}

/**
 * Fill in due markouts from price history.
 *
 * @param {function} fetchHistory — async (tokenId, startTs, endTs) => { history: [{ t, p }] } | null
 * @returns {Promise<number>} markouts stored (including not-applicable ones)
 */
export async function updateMarkouts(fetchHistory, { now = Date.now(), delayMs = AUTO_RESOLVE_DELAY_MS, signal } = {}) {
  let stored = 0;
  let fetches = 0;
  for (const entry of getAllJournalEntries()) {
    for (const h of dueMarkouts(entry, now)) {
      if (signal?.aborted || fetches >= MARKOUT_MAX_FETCHES) return stored;
      const at = Date.parse(entry.createdAt) + h.days * MS_PER_DAY;
      const end = entry.endDate ? Date.parse(entry.endDate) : NaN;
      if (Number.isFinite(end) && at >= end) {
        if (updateJournalEntry(entry.id, { [h.key]: null })) stored++;
        continue;
      }
      if (fetches > 0 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      fetches++;
      const endTs = Math.floor(at / 1000);
      let res = null;
      try { res = await fetchHistory(sideTokenId(entry), endTs - MARKOUT_WINDOW_S, endTs); } catch { res = null; }
      const last = (res?.history ?? []).reduce((a, pt) => (pt.t <= endTs && !(a?.t > pt.t) ? pt : a), null)?.p ?? null;
      let value;
      if (last != null) {
        // The history gives exactly 0 or 1 once the market has settled: that move is the result, not a price
        value = tradedPrice(last) == null ? null : (last - entry.marketPrice) * 100;
      } else if (now - at > MARKOUT_GIVE_UP_DAYS * MS_PER_DAY) {
        value = null; // history pruned or never recorded
      } else {
        continue; // nothing yet — retry next time
      }
      if (updateJournalEntry(entry.id, { [h.key]: value })) stored++;
    }
  }
  return stored;
}

/** Average markout per horizon, in cents: { markout1d: { avg, n }, markout7d: { avg, n } }. */
export function summarizeMarkouts(entries = getAllJournalEntries()) {
  const out = {};
  for (const h of MARKOUT_HORIZONS) {
    const vals = entries.map((e) => e[h.key]).filter((v) => Number.isFinite(v));
    out[h.key] = { avg: vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null, n: vals.length };
  }
  return out;
}

// ─── Auto-resolution ────────────────────────────────────────────────

const AUTO_RESOLVE_DELAY_MS = 250;
const AUTO_RESOLVE_MAX = 20; // lookups per run
const AUTO_RESOLVE_RECHECK_MS = 60 * 60 * 1000; // an unsettled market is looked up at most hourly

/** What a result means for a bet on `side`. */
const betOutcome = (side, result) => (result === 'VOID' ? 'SCRATCH' : result === side ? 'WIN' : 'LOSS');
/** What an entry said before its result changed, for its `earlier`: nothing that was saved is lost. */
const keepEarlier = (entry) => [...(entry.earlier ?? []), { outcome: entry.outcome, resolvedAt: entry.resolvedAt ?? null }];

/**
 * The website changed a result later: correct the entries that the app resolved
 * by itself. What was there stays in `earlier`, with its date.
 * @param {object[]} entries — of one market
 */
export function correctJournal(entries, result, now = Date.now()) {
  const ids = new Set(entries.filter((e) => e.autoResolved).map((e) => e.id));
  const all = getAllJournalEntries();
  let changed = false;
  for (const entry of all) {
    const outcome = betOutcome(entry.side, result);
    if (!ids.has(entry.id) || !entry.autoResolved || entry.outcome === outcome) continue;
    Object.assign(entry, { earlier: keepEarlier(entry), outcome, result, resolvedAt: new Date(now).toISOString() });
    changed = true;
  }
  if (!changed) return;
  try { writeJournal(all); } catch (e) { console.warn('[KellyEngine] Could not save the changed result:', e.message); }
}

/**
 * Whether an earlier version of the app resolved this entry. It also took the
 * last prices of a closed market for a result, and did not save the result.
 */
const isUnconfirmed = (entry) => Boolean(entry.autoResolved && !entry.result);

/** Entries without a result, or with an unconfirmed one, that may have settled: past their end date, or with none recorded. */
function dueForResolution(entry, now) {
  if (entry.resolved && !isUnconfirmed(entry)) return false;
  // Damaged: it cannot be told apart, or does not say what was bet
  if (!entry.marketId || entry.id == null || (entry.side !== 'YES' && entry.side !== 'NO')) return false;
  // (a check stamped in the future comes from a wrong clock and doesn't count)
  const sinceCheck = now - entry.resolutionCheckedAt;
  if (sinceCheck >= 0 && sinceCheck < AUTO_RESOLVE_RECHECK_MS) return false;
  if (!entry.endDate) return true;
  const end = Date.parse(entry.endDate);
  return !Number.isFinite(end) || end <= now;
}

/** When an entry was last looked up, whether that worked or not. A time in the future comes from a wrong clock. */
const lastTriedAt = (entry, now) => Math.max(0, ...[entry.resolutionCheckedAt, entry.lookupFailedAt].filter((at) => at <= now));

/**
 * Store what the website answered about an entry's market: its result, or null for none.
 * @returns {boolean} whether the entry has a result that it did not have
 */
function takeResult(entryId, result, now) {
  let isNew = false;
  const stored = changeJournal(entryId, (entries, entry) => {
    if (entry.resolved && !isUnconfirmed(entry)) return null; // resolved by hand while the lookup ran
    const outcome = result ? betOutcome(entry.side, result) : null;
    entry.resolutionCheckedAt = now;
    if ((entry.outcome ?? null) !== outcome) {
      if (entry.resolved) entry.earlier = keepEarlier(entry);
      isNew = outcome != null;
      Object.assign(entry, { resolved: isNew, outcome, resolvedAt: isNew ? new Date(now).toISOString() : null, autoResolved: isNew });
    }
    if (result) entry.result = result; // 'YES', 'NO' or 'VOID', as the website gave it
    return entries;
  });
  return stored && isNew;
}

/**
 * Look up due entries and resolve those whose market has settled.
 * Sequential and throttled (it runs when the journal is opened).
 *
 * @param {function} fetchMarket — async (marketId) => raw Gamma market | null
 * @returns {Promise<number>} entries resolved
 */
export async function autoResolveJournal(fetchMarket, { now = Date.now(), delayMs = AUTO_RESOLVE_DELAY_MS, signal } = {}) {
  // Those that were looked up last wait behind the others, so that each gets its turn
  const due = getAllJournalEntries().filter((e) => dueForResolution(e, now))
    .sort((a, b) => lastTriedAt(a, now) - lastTriedAt(b, now)).slice(0, AUTO_RESOLVE_MAX);
  let resolved = 0;
  for (let i = 0; i < due.length; i++) {
    if (signal?.aborted) break;
    if (i > 0 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    let raw = null;
    try { raw = await fetchMarket(due[i].marketId); } catch { raw = null; }
    if (!raw) updateJournalEntry(due[i].id, { lookupFailedAt: now }); // retried next time
    else if (takeResult(due[i].id, outcomeOf(raw), now)) resolved++;
  }
  return resolved;
}
