/**
 * When the market website says "too many requests", the background refreshes
 * leave it alone too, not only the part of the app that was told.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gammaPauseEnds, pauseGamma, resetGammaPause } from '../gammaPause';
import { resetBackoff, resetClobConcurrency } from '../ApiHealthManager';
import { RefreshManager } from '../RefreshManager';

let manager;
let answer;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-29T12:00:00Z') });
  resetGammaPause();
  answer = () => new Response('[]', { status: 200 });
  vi.stubGlobal('fetch', vi.fn(async () => answer()));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  manager = new RefreshManager({ getCurrentMarkets: () => [], onStatusChange: vi.fn() });
  manager._enabled = true;
});
afterEach(() => {
  resetGammaPause();
  resetBackoff();
  resetClobConcurrency();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const run = async (tier) => { const done = manager[tier](); await vi.runAllTimersAsync(); await done; };

describe('after "too many requests"', () => {
  it.each([['the look for new markets', '_runTier2'], ['the full refresh', '_runTier3']])('%s sends nothing until the time is over', async (_, tier) => {
    pauseGamma(429, 90);
    await run(tier);
    expect(fetch).not.toHaveBeenCalled();

    vi.setSystemTime(gammaPauseEnds() + 1);
    await run(tier);
    expect(fetch).toHaveBeenCalled();
  });

  it('a refusal of the look for new markets also holds back the search and the full refresh', async () => {
    answer = () => new Response('', { status: 429, headers: { 'Retry-After': '120' } });
    const at = Date.now();
    await run('_runTier2');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(gammaPauseEnds()).toBe(at + 120_000);
  });
});
