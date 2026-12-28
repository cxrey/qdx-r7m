/**
 * Invariant audit, module 14: developer tooling (benchmarks, perf monitor, lint). See INVARIANTS.md.
 */
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, afterEach, vi } from 'vitest';
import { broken, tested, given } from '../helpers/invariant';
import { generateMarkets, generateMarketsWithTradeData, generateBaseRates, defaultFilterConfig, defaultLookupState, defaultPortfolio } from '../../__benchmarks__/helpers/fixtures';
import { processMarket, enrichWithBaseRate } from '../../processMarket';
import { analyzeTradeFlow } from '../../TradeFlowEngine';
import { filterAndSort } from '../../utils/filterAndSort';
import { fetchAllMarkets } from '../../api';
import { perfStart, perfEnd, perfAvg } from '../../perfMonitor';

const benchDir = join(dirname(fileURLToPath(import.meta.url)), '../../__benchmarks__');
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('module 14: benchmarks measure what they say', () => {
  tested('DEV-01', 'the same seed gives the same markets (20 seeds, 200 markets each)', () => {
    for (let seed = 0; seed < 20; seed++) expect(generateMarkets(200, seed)).toEqual(generateMarkets(200, seed));
  });

  broken('DEV-02', 'the enrichment benchmarks enrich something', () => {
    const rates = generateBaseRates(42);
    const enriched = generateMarkets(200).map((m) => enrichWithBaseRate(processMarket(m), rates)).filter((m) => m.baseRate);
    expect(enriched.length).toBeGreaterThan(0);
  });

  broken('DEV-03', 'the trade flow benchmark has many wallets per market', () => {
    const [{ market, trades, holders }] = generateMarketsWithTradeData(1);
    given(new Set(trades.map((t) => t.maker_address)).size > 10, 'the made-up trades have different addresses');
    expect(analyzeTradeFlow(trades, holders, new Map(), market, null).totalUniqueWallets).toBeGreaterThan(10);
  });

  tested('DEV-04', 'the filter benchmarks still have markets to sort after their fixed dates have passed', () => {
    vi.useFakeTimers({ now: new Date('2027-01-15T00:00:00Z') });
    const markets = generateMarkets(500).map((m) => processMarket(m));
    const shown = filterAndSort({ markets, filters: defaultFilterConfig(), searchLower: '', lookupState: defaultLookupState, portfolio: defaultPortfolio });
    expect(shown.length).toBeGreaterThan(250);
  });

  broken('DEV-05', 'the fetch benchmark\'s fake server answers one of the requests the app makes', async () => {
    const urls = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => { urls.push(String(url)); return new Response(JSON.stringify({ events: [], next_cursor: null })); }));
    for (const m of ['log', 'warn']) vi.spyOn(console, m).mockImplementation(() => {});
    await fetchAllMarkets(() => {}, new AbortController().signal).catch(() => {});
    given(urls.length > 0, 'the app made requests');
    expect(urls.filter((u) => u.includes('volume_min=100&'))).not.toHaveLength(0);
  });

  broken('DEV-06', 'the saved baseline that bench:compare needs is there', () => {
    expect(existsSync(join(benchDir, 'results/baseline.json'))).toBe(true);
  });

  broken('DEV-07', 'bench:compare reports growth from a baseline below zero', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bench-'));
    try {
      mkdirSync(join(dir, 'helpers')); mkdirSync(join(dir, 'results'));
      writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
      cpSync(join(benchDir, 'helpers/compare.js'), join(dir, 'helpers/compare.js'));
      const entry = (median) => JSON.stringify([{ name: 'memory-creep-per-cycle', median }]);
      writeFileSync(join(dir, 'results/baseline.json'), entry(-10)); // garbage collection noise
      writeFileSync(join(dir, 'results/now.json'), entry(1_000_000));
      const run = spawnSync(process.execPath, [join(dir, 'helpers/compare.js'), 'now.json'], { encoding: 'utf8' });
      given(run.stdout.includes('memory-creep-per-cycle'), 'the comparison ran');
      expect(run.status).toBe(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  tested('DEV-08', 'the rolling average is the mean of the last 20 samples (1 to 200 samples)', () => {
    let next = 0; const seen = [];
    vi.spyOn(performance, 'measure').mockImplementation(() => ({ duration: next }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 1; i <= 200; i++) {
      next = (i * 37) % 101; seen.push(next);
      perfStart('x'); perfEnd('x');
      const last = seen.slice(-20);
      expect(perfAvg('x')).toBeCloseTo(last.reduce((a, b) => a + b, 0) / last.length, 9);
    }
  });
});
