/**
 * Helpers for the tests of the conditions in INVARIANTS.md.
 *
 * Every test body asserts the invariant as it SHOULD hold.
 *
 *   proved(id, …)  the test enumerates the invariant's whole finite domain
 *   tested(id, …)  the test failed to break it; that is evidence, not proof
 *   broken(id, …)  the body fails today
 *
 * A broken() test passes while its body fails with an assertion error, so the
 * suite stays green. Any other error (a typo, a bad fixture) fails the test, and
 * so does a body that starts passing: change it to tested() once it is fixed.
 *
 * To see a broken invariant fail for real:
 *   SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-01"
 */
import process from 'node:process';
import { it } from 'vitest';

const SHOW = Boolean(process.env.SHOW_BROKEN);

export const proved = (id, title, fn, timeout = 120_000) => it(`[${id}] PROVED: ${title}`, fn, timeout);
export const tested = (id, title, fn, timeout = 60_000) => it(`[${id}] TESTED: ${title}`, fn, timeout);

export function broken(id, title, fn, timeout = 60_000) {
  const name = `[${id}] BROKEN: ${title}`;
  if (SHOW) { it(name, fn, timeout); return; }
  it(name, async () => {
    let error = null;
    try { await fn(); } catch (e) { error = e; }
    if (!error) throw new Error(`${id} now holds. Change broken() to tested() and update INVARIANTS.md.`);
    if (error.name !== 'AssertionError') throw error;
  }, timeout);
}

/** Check a test's own setup. Throws a plain Error, so a bad fixture never counts as a broken invariant. */
export function given(condition, what) {
  if (!condition) throw new Error(`Test setup is wrong: ${what}`);
}

/** Every price on Polymarket's finest common tick, 0.001 to 0.999. */
export const TICKS = Array.from({ length: 999 }, (_, i) => (i + 1) / 1000);

/** The probability slider in KellyCalculator: 1% to 99% in steps of 0.5, divided by 100. */
export const SLIDER = Array.from({ length: 197 }, (_, i) => (1 + i * 0.5) / 100);

/** Every distinct fee schedule in the catalog table in feeCalculator.js, plus fee-free. */
export const FEE_SCHEDULES = [
  null,
  { feeRate: 0, exponent: 1, makerRebatePct: 0, enabled: true },
  { feeRate: 0.03, exponent: 1, makerRebatePct: 0.15, enabled: true },
  { feeRate: 0.04, exponent: 1, makerRebatePct: 0.25, enabled: true },
  { feeRate: 0.05, exponent: 1, makerRebatePct: 0.25, enabled: true },
  { feeRate: 0.07, exponent: 1, makerRebatePct: 0.2, enabled: true },
  { feeRate: 0.25, exponent: 2, makerRebatePct: 0.2, enabled: true },
];

/** Deterministic PRNG (mulberry32), so randomized tests reproduce exactly. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
