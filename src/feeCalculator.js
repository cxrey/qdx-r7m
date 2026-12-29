/**
 * Fee calculator for Polymarket taker/maker fees.
 *
 * Formula (docs.polymarket.com/trading/fees, verified 2026-10-26):
 *   fee (USDC) = shares × feeRate × (p × (1 − p))^exponent
 * Worked example from the docs: 100 crypto shares at 50¢
 *   → 100 × 0.07 × 0.25 = $1.75 (1.75¢ per share).
 * The docs give the exponent-1 form; the live feeSchedule carries the
 * exponent (2 on 15-minute crypto markets). Only takers pay; makers are never
 * charged. Polymarket rounds each fee to 5 decimals (min $0.00001); this
 * module works in per-share rates, where that rounding is immaterial.
 *
 * Derived measures:
 * - feePerShare        = feeRate × (p(1−p))^exponent           [$ per share]
 * - computeFeePP       = feePerShare × 100                     [probability points = ¢/share]
 * - computeEffectiveFeeRate = feePerShare / p                  [fraction of trade value]
 *   (a $50 notional buys 100 shares at 50¢; $1.75 fee → 3.5% of trade value)
 *
 * The app takes a market's fee only from what Polymarket states for that market
 * (marketFee): every fee-enabled market carries its own feeSchedule
 * { rate, exponent, rebateRate, takerOnly }. A fee it does not state is unknown,
 * never guessed from the category.
 */

/** Fees are on, but Polymarket gave no usable schedule. Every calculator then gives NaN. */
export const UNKNOWN_FEE = Object.freeze({ unknown: true });

/** The fee of a raw Gamma market, for every calculator: { feeRate, exponent, makerRebatePct, enabled }, or UNKNOWN_FEE. */
export function marketFee({ feesEnabled, feeSchedule }) {
  const params = normalizeFeeSchedule(feeSchedule);
  if (feesEnabled) return params ? { ...params, enabled: true } : UNKNOWN_FEE;
  return { feeRate: 0, exponent: 1, makerRebatePct: 0, enabled: false };
}

/** Whether Polymarket stated what this market charges. */
export function isFeeKnown(feeParams) {
  return !feeParams?.unknown;
}

// ── Research only (research/default-estimate-vs-market): the app never looks
// a fee up by category. FEE_PARAMS, getFeeParams, resolveFeeParams and
// computeMakerRebatePP have no other user.
//
// Fee parameters by category slug — the docs' per-category
// table (docs.polymarket.com/trading/fees, synced 2026-10-26):
//   Crypto 0.07 / 20% rebate · Sports 0.05 / 15% · Finance, Politics, Tech,
//   Mentions 0.04 / 25% · Economics, Culture, Weather, Other 0.05 / 25% ·
//   Geopolitics 0 · Combos 0.05 / 0% (whatever the legs' categories)
//
// The live per-market feeSchedule is authoritative and differs from this
// table on many markets. Full catalog, 2026-10-26 (36,613 listed markets):
//   feeType                    | markets | rate | exp | rebate
//   zero_fees                  | 15,473  | 0    | 1   | 0      (incl. politics, tech, culture…)
//   sports_fees_v3             | 13,977  | 0.05 | 1   | 0.15
//   sports_fees_nfl_cfb_oct26  |  3,093  | 0.03 | 1   | 0.15
//   sports_fees_v2             |  1,362  | 0.03 | 1   | 0.15
//   crypto_fees_v2             |  1,344  | 0.07 | 1   | 0.20
//   general_fees               |     93  | 0.05 | 1   | 0.25
//   politics_fees              |     11  | 0.04 | 1   | 0.25
//   weather_fees               |      5  | 0.05 | 1   | 0.25
//   finance_prices_fees        |      1  | 0.04 | 1   | 0.25
//   crypto_15_min              |      1  | 0.25 | 2   | 0.20
//   (fees disabled, no schedule)  1,253
// Every fee-enabled market carried a schedule.
const FEE_PARAMS = {
  'crypto':             { feeRate: 0.07, exponent: 1, makerRebatePct: 0.20 },
  'sports':             { feeRate: 0.05, exponent: 1, makerRebatePct: 0.15 },
  'business':           { feeRate: 0.04, exponent: 1, makerRebatePct: 0.25 },
  'us-current-affairs': { feeRate: 0.04, exponent: 1, makerRebatePct: 0.25 },
  'us-politics':        { feeRate: 0.04, exponent: 1, makerRebatePct: 0.25 },
  'technology':         { feeRate: 0.04, exponent: 1, makerRebatePct: 0.25 },
  'pop-culture':        { feeRate: 0.05, exponent: 1, makerRebatePct: 0.25 },
  'economics':          { feeRate: 0.05, exponent: 1, makerRebatePct: 0.25 },
  'weather':            { feeRate: 0.05, exponent: 1, makerRebatePct: 0.25 },
  'culture':            { feeRate: 0.05, exponent: 1, makerRebatePct: 0.25 },
  'world-politics':     { feeRate: 0,    exponent: 1, makerRebatePct: 0 },
  'mentions':           { feeRate: 0.04, exponent: 1, makerRebatePct: 0.25 },
  'combos':             { feeRate: 0.05, exponent: 1, makerRebatePct: 0 },
  'other':              { feeRate: 0.05, exponent: 1, makerRebatePct: 0.25 },
  '_default':           { feeRate: 0.05, exponent: 1, makerRebatePct: 0.25 },
};

/**
 * Normalize a raw Gamma feeSchedule ({ rate, exponent, rebateRate }) to our
 * internal param shape. Returns null when absent or malformed: the rate is a
 * fraction, so 700 (basis points) is not one. The documented formula has no
 * exponent, so a schedule without one means 1.
 */
export function normalizeFeeSchedule(feeSchedule) {
  if (!feeSchedule || typeof feeSchedule !== 'object') return null;
  const rate = Number(feeSchedule.rate);
  if (feeSchedule.rate == null || feeSchedule.rate === '' || !(rate >= 0 && rate <= 1)) return null;
  const exponent = Number(feeSchedule.exponent ?? 1);
  if (!(exponent >= 0)) return null;
  const rebate = Number(feeSchedule.rebateRate ?? 0) || 0;
  return { feeRate: rate, exponent, makerRebatePct: rebate };
}

/**
 * Research only: the table's fee parameters for a category slug (default for unmapped).
 */
export function getFeeParams(gammaCategory) {
  if (!gammaCategory) return FEE_PARAMS['_default'];
  const key = gammaCategory.toLowerCase();
  const params = Object.hasOwn(FEE_PARAMS, key) ? FEE_PARAMS[key] : null;
  if (!params) {
    console.warn(`[feeCalculator] Unknown category "${gammaCategory}", using _default fee params`);
    return FEE_PARAMS['_default'];
  }
  return params;
}

/**
 * Research only: like marketFee, but with the category table for a market
 * without a schedule.
 */
export function resolveFeeParams({ gammaCategory = null, feesEnabled = false, feeSchedule = null } = {}) {
  const params = normalizeFeeSchedule(feeSchedule) || getFeeParams(gammaCategory);
  return { ...params, enabled: Boolean(feesEnabled) };
}

/**
 * A market is fee-free when fees are disabled OR its rate is zero.
 */
export function isFeeFree(feeParams) {
  if (!isFeeKnown(feeParams)) return false;
  return !feeParams?.enabled || !(feeParams.feeRate > 0);
}

/** Per-share fee in dollars: feeRate × (p(1−p))^exponent. NaN when the fee is unknown. */
function feePerShare(price, feeParams) {
  if (!isFeeKnown(feeParams)) return NaN;
  if (isFeeFree(feeParams) || price == null || price <= 0 || price >= 1) return 0;
  return feeParams.feeRate * Math.pow(price * (1 - price), feeParams.exponent);
}

/** Taker fee in dollars per share bought at `price` (0 when fee-free). */
export function computeFeePerShare(price, feeParams) {
  return feePerShare(price, feeParams);
}

/**
 * Fee as a fraction of trade value (for display and Kelly's per-dollar edge).
 * = feePerShare / price. e.g. 0.035 → fees eat 3.5% of the dollars staked.
 */
export function computeEffectiveFeeRate(price, feeParams) {
  const perShare = feePerShare(price, feeParams);
  return perShare === 0 ? 0 : perShare / price;
}

/**
 * Fee cost in probability points, which are cents per share.
 *
 * feePP = feeRate × (p(1−p))^exponent × 100.
 * Pinned to the docs' worked example: crypto at 50¢ → 0.07 × 0.25 × 100
 * = 1.75¢/share ($1.75 per 100 shares).
 */
export function computeFeePP(price, feeParams) {
  return feePerShare(price, feeParams) * 100;
}

/**
 * Research only: maker rebate in probability points.
 */
export function computeMakerRebatePP(price, feeParams) {
  return computeFeePP(price, feeParams) * (feeParams?.makerRebatePct || 0);
}

/**
 * Round-trip cost in probability points.
 *
 * Spread cost is the FULL spread (not half) because a round trip crosses
 * the spread twice: half-spread above mid on entry, half-spread below mid on exit.
 *
 * @param {number} price — share price (0-1)
 * @param {number|null} spread — bid-ask spread in decimal (e.g., 0.02 for 2¢); null counts as 0
 * @param {object} feeParams — from marketFee
 * @returns {{ entryFeePP, exitFeePP, roundTripFeePP, spreadCostPP, totalCostPP }}
 */
export function computeRoundTripCostPP(price, spread, feeParams) {
  const entryFeePP = computeFeePP(price, feeParams);
  const exitFeePP = entryFeePP;
  const spreadCostPP = spread != null ? spread * 100 : 0;
  return {
    entryFeePP,
    exitFeePP,
    roundTripFeePP: entryFeePP + exitFeePP,
    spreadCostPP,
    totalCostPP: entryFeePP + exitFeePP + spreadCostPP,
  };
}

/** The taker fee in cents per share at this price, or null when it can't be known. */
export function feeCents(price, feeParams) {
  if (isFeeFree(feeParams)) return 0;
  return price == null || !isFeeKnown(feeParams) ? null : computeFeePP(price, feeParams);
}
