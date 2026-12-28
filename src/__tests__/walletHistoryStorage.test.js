// @vitest-environment jsdom
/** Saved trader histories are limited, and nothing else in storage is touched. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fetchWalletActivity, pruneWalletHistories } from '../TradeFlowEngine';
import { envelope, jsonResponse, v2Activity } from './helpers/dataApiV2Fixtures';

const HOUR = 3600_000;
const key = (i) => `pm_wallet_hist_0x${String(i).padStart(40, '0')}`;
const save = (i, ageHours) => localStorage.setItem(key(i), JSON.stringify({ data: [{ i }], ts: Date.now() - ageHours * HOUR }));
const histories = () => Object.keys(localStorage).filter((k) => k.startsWith('pm_wallet_hist_')).sort();

// Every other key the app stores, with old or unreadable contents
const OWN = {
  pm_kelly_journal: JSON.stringify([{ id: 'j1', ts: 1 }]),
  pm_kelly_settings: '{"bankroll":5000}',
  pm_kelly_calibration: 'not json',
  pm_leaderboard_cache: JSON.stringify({ data: [], ts: 1 }),
  'polymarket-portfolio-manual': JSON.stringify([{ marketId: 'm1', size: 100 }]),
  'polymarket-portfolio-wallet': '0xabc',
  'polymarket-portfolio-cache': JSON.stringify({ data: [], ts: 1 }),
  'polymarket-portfolio-dismissed-alerts': '["x"]',
  'polymarket-scanner-auto-refresh': 'false',
  polymarket_base_rates_v2: JSON.stringify({ data: {}, ts: 1 }),
  pm_execution_style: 'maker',
};

beforeEach(() => {
  localStorage.clear();
  for (const [k, v] of Object.entries(OWN)) localStorage.setItem(k, v);
});
afterEach(() => {
  for (const [k, v] of Object.entries(OWN)) expect(localStorage.getItem(k)).toBe(v);
  vi.unstubAllGlobals();
});

describe('saved trader histories', () => {
  it('deletes those over 24 hours old, or unreadable, and keeps the rest', () => {
    save(1, 1); save(2, 23.9); save(3, 24.1); save(4, 500);
    localStorage.setItem(key(5), '{"data":[');
    pruneWalletHistories();
    expect(histories()).toEqual([key(1), key(2)]);
  });

  it('keeps only the 20 newest', () => {
    for (let i = 0; i < 30; i++) save(i, i / 2);
    pruneWalletHistories();
    expect(histories()).toEqual(Array.from({ length: 20 }, (_, i) => key(i)));
  });

  it('makes room before saving a new one, which is then read from storage', async () => {
    for (let i = 0; i < 20; i++) save(i, i / 2);
    const fetch = vi.fn(async () => jsonResponse(envelope([v2Activity()])));
    vi.stubGlobal('fetch', fetch);
    const wallet = `0x${'9'.repeat(40)}`;
    await fetchWalletActivity(wallet);
    expect(histories()).toHaveLength(20);
    expect(histories()).not.toContain(key(19)); // the oldest made room
    await fetchWalletActivity(wallet);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('a deleted history is downloaded again when that trader is next looked up', async () => {
    save(7, 30);
    pruneWalletHistories();
    const fetch = vi.fn(async () => jsonResponse(envelope([v2Activity()])));
    vi.stubGlobal('fetch', fetch);
    expect(await fetchWalletActivity(key(7).replace('pm_wallet_hist_', ''))).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(histories()).toEqual([key(7)]);
  });
});
