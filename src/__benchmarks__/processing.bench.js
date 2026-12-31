/**
 * Benchmarks 2, 15: Market Processing, Batched Price Updates
 *
 * B2: processMarket throughput on 10k markets.
 * B15: Batched price update throughput (1Hz throttle interval, not WebSocket).
 *
 * What breaks if B2 regresses: Initial load time increases.
 * What breaks if B15 regresses: Price updates consume frame budget at 1Hz throttle.
 *
 * Threshold B2: Under 100ms for 10k. Within 2x of baseline.
 * Threshold B15: Under 8ms per update at 12k markets (half of 16ms frame budget).
 */
import { produce } from 'immer';
import { benchSync, writeResults, resultsPath } from './helpers/harness.js';
import { generateMarkets } from './helpers/fixtures.js';

const results = [];

// ── Dynamic imports (avoid top-level side effects) ──────────────
const { processMarket } = await import('../processMarket.js');

// ── B2: processMarket throughput ────────────────────────────────
const raw10k = generateMarkets(10_000);

results.push(benchSync('processMarket-10k', () => {
  for (const m of raw10k) processMarket(m);
}, { iterations: 10, warmup: 2 }));

// ── B15: Batched price update throughput ────────────────────────
// One Immer pass over all markets. The app does not use Immer: it copies the
// array and the changed markets (withPrices), which this does not measure.
// Threshold: under 8ms per update (half of 16ms frame budget).
// Reuse raw10k + 2k more to build 12k without regenerating from scratch.
const raw12k_extra = generateMarkets(2_000, 99);
const markets12k = [...raw10k, ...raw12k_extra].map(m => processMarket(m));

// Simulate 5 scattered price updates (common case)
const indicesToUpdate = [42, 1337, 5000, 8192, 11999];

results.push(benchSync('price-update-5-of-12k', () => {
  produce(markets12k, draft => {
    for (const idx of indicesToUpdate) {
      draft[idx].yesPrice = 0.55;
      draft[idx].noPrice = 0.45;
    }
  });
}, { iterations: 50, warmup: 5 }));

// Single-market update (most common case)
results.push(benchSync('price-update-1-of-12k', () => {
  produce(markets12k, draft => {
    draft[42].yesPrice = 0.55;
    draft[42].noPrice = 0.45;
  });
}, { iterations: 50, warmup: 5 }));

// Manual spread alternative for comparison
results.push(benchSync('price-update-1-of-12k-spread', () => {
  markets12k.map((m, i) => i === 42
    ? { ...m, yesPrice: 0.55, noPrice: 0.45 }
    : m
  );
}, { iterations: 50, warmup: 5 }));

writeResults(results, resultsPath('processing.json'));
