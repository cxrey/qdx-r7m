// The app's own code, run outside the browser. Run with tsx (the app's imports have no
// file extensions). Only the two helpers that KellyCalculator.jsx does not export are
// copied here, as they were at commit 6868c8a: the app has no default estimate any more.
// checks/sizer.check.js compares them with the component rendered at that commit.
import { analyzeFLB, getAdjustedProbability } from '../../src/FLBEngine.js';
import { calculateKellyAtExecution, applyPortfolioConstraints, getKellySettings } from '../../src/KellyEngine.js';
import { allInCost } from '../../src/executionCost.js';
import { resolveFeeParams } from '../../src/feeCalculator.js';

export { getAdjustedProbability, resolveFeeParams };

/** Copy of modelEstimate (KellyCalculator.jsx:413): the slider's starting value for a side. */
export function modelEstimate(market, side) {
  const adjusted = side === 'YES' ? market.flb?.adjustedYesProb : market.flb?.adjustedNoProb;
  const price = side === 'YES' ? market.yesPrice : market.noPrice;
  const p = Number.isFinite(adjusted) ? adjusted : (price ?? 0.5);
  return Math.max(0.01, Math.min(0.99, p));
}

/** Copy of defaultSide (KellyCalculator.jsx:434). */
export function defaultSide(market) {
  if (market.flb?.bestSide === 'YES' || market.flb?.bestSide === 'NO') return market.flb.bestSide;
  return market.yesPrice != null && market.yesPrice < 0.5 ? 'YES' : 'NO';
}

const SETTINGS = getKellySettings(); // no localStorage here, so these are the app's defaults

/** What the sizer shows for a YES price, untouched: side, P(YES) and suggested bet. */
export function defaultBet({ yesPrice, spread, feeParams }) {
  const market = { yesPrice, noPrice: 1 - yesPrice, spread, feeParams };
  market.flb = analyzeFLB(market);
  const side = defaultSide(market);
  const sideProb = modelEstimate(market, side);
  const estProb = side === 'YES' ? sideProb : 1 - sideProb;
  const marketPrice = side === 'YES' ? market.yesPrice : market.noPrice;
  const { kelly } = calculateKellyAtExecution({
    estProb, side, marketPrice, feeParams, spread,
    bankroll: SETTINGS.bankroll, maxFraction: SETTINGS.defaultFraction,
  });
  const raw = kelly.valid && !kelly.noEdge ? kelly.fractionalKelly * SETTINGS.bankroll : 0;
  const c = applyPortfolioConstraints(raw, market, null, SETTINGS, side);
  const dollars = c.effective ? c.adjustedDollars : 0;
  const quote = dollars > 0 ? allInCost({ side, dollars, price: marketPrice, spread, feeParams }) : null;
  return { side, estYes: estProb, dollars, cost: quote?.cost ?? null, claimedEdge: kelly.gapPp ?? null };
}
