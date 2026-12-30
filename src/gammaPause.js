/** What to do when the market website's Gamma API says "slow down": leave it alone, in the whole app. */

let pausedUntil = 0; // ms

/** Seconds to leave Gamma alone after this refusal: what it asked for, but at least 1 minute, and 5 after a 403. */
export const pauseSeconds = (status, retryAfter) => Math.max(status === 403 ? 300 : 60, Number(retryAfter) || 0);

/** Gamma refused a request. The search's download and the background refreshes wait until the time is over. */
export function pauseGamma(status, retryAfter) {
  pausedUntil = Math.max(pausedUntil, Date.now() + pauseSeconds(status, retryAfter) * 1000);
}
export const gammaPauseEnds = () => pausedUntil;
/** For tests. */
export function resetGammaPause() { pausedUntil = 0; }
