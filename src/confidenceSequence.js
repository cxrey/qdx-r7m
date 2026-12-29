/**
 * A 95% interval for an average that stays valid however often it is looked at
 * (a "confidence sequence"): the chance that it is ever wrong is at most 5%,
 * over all looks together.
 *
 * It covers the average of the values' expectations. These may differ from
 * value to value and may depend on earlier values. Nothing else is assumed,
 * except that the range of each value is known before the value is.
 *
 * How it works. Bet the share s against "the average is not above m": a stake
 * of 1 becomes 1 + s·x after the value x. For every expectation μ of x,
 * E[1 + s·x] = 1 + s·μ ≤ exp(s·μ), so the product of (1 + s·x)·exp(−s·μ) over all
 * values is not expected to grow, and with probability 97.5% it never reaches 40
 * (Ville's inequality). Averaging over several shares keeps this true. Every m for
 * which the product has reached 40 is left out; the same is done from the other side.
 * Where a share could lose half the stake or more, exp(s·x − s²·range²/8) is used
 * instead, which is not expected to exceed exp(s·μ) either (Hoeffding's inequality).
 * Waudby-Smith & Ramdas, "Estimating means of bounded random variables by betting" (2024).
 */

// The share that detects an advantage soonest is 1 near 50¢ when the better estimate is exactly
// right, more for longshots, and less when it is only partly right. Fixed before any data.
const SHARES = Array.from({ length: 11 }, (_, i) => 2 ** (i - 6)); // 1/64 to 16
const RAW = SHARES.map((s) => 1 / (1 + Math.log2(s) ** 2));
const WEIGHTS = RAW.map((w) => w / RAW.reduce((a, b) => a + b));
const LIMIT = 2 / 0.05; // 2.5% for each side

/** The evidence that the average is above any given number. */
function oneSide() {
  const logs = SHARES.map(() => 0);
  let least = 0; // the smallest total that was possible
  let seen = 0;
  const leavesOut = (total) => SHARES.reduce((sum, s, k) => sum + WEIGHTS[k] * Math.exp(logs[k] - s * total), 0) >= LIMIT;
  return {
    add(x, min, max) {
      least += min;
      seen += x;
      SHARES.forEach((s, k) => { logs[k] += s * -min < 0.5 ? Math.log1p(s * x) : s * x - (s * (max - min)) ** 2 / 8; });
    },
    leavesOut,
    /** The lowest total not left out. */
    bound() {
      if (!leavesOut(least)) return least;
      let [out, kept] = [least, seen];
      for (let i = 0; i < 60; i++) {
        const middle = (out + kept) / 2;
        if (leavesOut(middle)) out = middle; else kept = middle;
      }
      return out;
    },
  };
}

export function confidenceSequence() {
  const above = oneSide();
  const below = oneSide(); // the same with all signs turned round
  let n = 0;
  return {
    /**
     * @param {{ low: number, high: number, min: number, max: number }} value — low and high: the
     *   value, or the range it can still have if it is not known; min and max: the range it had beforehand
     */
    add({ low, high, min, max }) {
      n++;
      above.add(low, min, max);
      below.add(-high, -max, -min);
    },
    /** @returns {{ low: number, high: number } | null} */
    interval: () => (n === 0 ? null : { low: above.bound() / n || 0, high: -below.bound() / n || 0 }),
    /** 1 when the whole interval is above zero, −1 when it is below, else 0. */
    leavesOutZero: () => (above.leavesOut(0) ? 1 : below.leavesOut(0) ? -1 : 0),
  };
}
