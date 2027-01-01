// @vitest-environment jsdom
/** Export, import, the reminder and the request for permanent storage, inside the real App. */
import { createElement as h, useState } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';

vi.mock('../api', async (original) => ({ ...(await original()), fetchClosedMarkets: vi.fn(async () => []), fetchOrderBook: vi.fn(async () => null), fetchPriceHistory: vi.fn(async () => null), fetchMarketById: vi.fn(async () => null) }));
vi.mock('../dataApi', async (original) => ({ ...(await original()), dataApiGet: vi.fn(async () => ({ ok: true, hasMore: false, rows: [] })) }));
vi.mock('../TradeFlowEngine', async (original) => ({ ...(await original()), fetchMarketTrades: vi.fn(async () => null), fetchLeaderboard: vi.fn(async () => null) }));
vi.mock('../hooks/useMarkets', () => ({ useMarkets: () => { const [rawMarkets, setRawMarkets] = useState([]); return { rawMarkets, setRawMarkets, loading: false, error: null, progress: 0, lastFetch: null, refresh: () => {} }; } }));
vi.mock('../hooks/useAutoRefresh', () => ({ useAutoRefresh: () => ({ autoRefreshEnabled: false, toggleAutoRefresh: () => {}, wsStatus: 'off', handleManualRefresh: () => {}, pricesDirtyRef: { current: false }, pendingPriceUpdatesRef: { current: new Map() } }) }));
vi.mock('recharts', () => Object.fromEntries(['AreaChart', 'Area', 'XAxis', 'YAxis', 'Tooltip', 'ResponsiveContainer', 'ReferenceLine', 'CartesianGrid', 'ScatterChart', 'Scatter'].map((n) => [n, () => null])));

import App from '../App';
import { saveEstimate, getEstimates } from '../estimates';
import { exportData, markExported } from '../backup';
import { dayText } from '../formatters';

const DAY = 86_400_000;
const settle = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const estimate = (id, at = Date.now()) => saveEstimate({ id, question: `Will ${id} win?`, slug: id, outcomes: ['Yes', 'No'], yesPrice: 0.5, noPrice: 0.5, endDateIso: new Date(Date.now() + 9 * DAY).toISOString(), closed: false }, { yes: 0.7, side: 'YES', at });
const text = () => document.body.textContent.replace(/\s+/g, ' ');
const start = async (tab) => { render(h(App)); await settle(); if (tab) { fireEvent.click(screen.getByText(tab)); await screen.findByText('Your saved data', {}, { timeout: 10_000 }); await settle(); } };
const pick = async (content) => { fireEvent.change(screen.getByLabelText('Import a file'), { target: { files: [new File([content], 'x.json', { type: 'application/json' })] } }); await settle(100); };

// jsdom has no Blob.text(), which every browser has
Blob.prototype.text ??= function () { return new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsText(this); }); };

let saved; // files handed to the browser: { name, blob }
let storage;
beforeEach(() => {
  localStorage.clear(); saved = [];
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  URL.createObjectURL = vi.fn((blob) => { saved.push({ blob }); return 'blob:x'; }); URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { saved.at(-1).name = this.download; });
  storage = { persisted: vi.fn(async () => false), persist: vi.fn(async () => true) };
  Object.defineProperty(navigator, 'storage', { configurable: true, value: storage });
  for (const m of ['log', 'warn', 'error', 'debug', 'info']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); delete navigator.storage; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('export and import on My Estimates', () => {
  it('Export hands the browser one file with everything, and notes the time', async () => {
    estimate('A'); await start('My Estimates');
    expect(text()).toMatch(/never exported/i);
    fireEvent.click(screen.getByText('Export')); await settle();
    expect(saved).toHaveLength(1); expect(saved[0].name).toMatch(/^polymarket-scanner-\d{4}-\d\d-\d\d\.json$/);
    expect(JSON.parse(await saved[0].blob.text())).toMatchObject({ app: 'polymarket-scanner', estimates: [{ marketId: 'A' }] });
    expect(text()).toMatch(/Last export: /); expect(text()).not.toMatch(/never exported/i);
  });

  it('Import adds what is missing, says what it added, and the page shows it at once', async () => {
    estimate('A'); const file = exportData(); localStorage.clear(); estimate('B');
    await start('My Estimates');
    await pick(file);
    expect(text()).toMatch(/Added 1 estimate \(1 new market\)\./); expect(text()).toMatch(/Nothing that was here was replaced or removed/);
    expect(screen.getByText('Will A win?')).toBeTruthy(); expect(screen.getByText('Will B win?')).toBeTruthy();
    await pick(file);
    expect(text()).toMatch(/Everything in this file was already here/);
    expect(getEstimates('A').versions).toHaveLength(1);
  });

  it('says so when a result here differs from the file, and does not claim that everything was here', async () => {
    const bet = (outcome) => localStorage.setItem('pm_kelly_journal', JSON.stringify([{ id: 'a', marketId: '1', createdAt: '2026-12-01T00:00:00.000Z', side: 'YES', estProb: 0.6, marketPrice: 0.5, resolved: true, outcome }]));
    bet('LOSS'); const file = exportData(); bet('WIN');
    await start('My Estimates'); await pick(file);
    expect(text()).toMatch(/1 result here differs from the one in the file and was kept/); expect(text()).not.toMatch(/Everything in this file was already here/);
  });

  it('says why a file was refused', async () => {
    await start('My Estimates'); await pick('{"a":1}');
    expect(text()).toMatch(/not an export of this app/);
  });

  it('connects the imported wallet when none was connected', async () => {
    const wallet = `0x${'b'.repeat(40)}`; localStorage.setItem('polymarket-portfolio-wallet', wallet); const file = exportData(); localStorage.clear();
    await start('My Estimates'); await pick(file);
    fireEvent.click(screen.getByText('Portfolio'));
    await waitFor(() => expect(text()).toMatch(/0xbbbb/), { timeout: 10_000 });
  });
});

describe('the reminder', () => {
  it('is on every tab when something entered since the last export has waited for 7 days, and goes away after an export', async () => {
    const last = Date.now() - 9.5 * DAY;
    estimate('A', Date.now() - 7.5 * DAY); markExported(last);
    await start();
    for (const tab of ['Scanner', 'Portfolio', 'My Estimates']) { fireEvent.click(screen.getByText(tab)); await settle(); expect(text()).toContain(`You have saved things since your last export on ${dayText(last)}. They exist only in this browser.`); }
    fireEvent.click(screen.getByText('Export now')); await settle();
    expect(saved).toHaveLength(1); expect(text()).not.toMatch(/since your last export/);
  });
  it('is absent within 7 days, without anything to export, and when nothing was entered since the last export', async () => {
    await start(); expect(text()).not.toMatch(/export/i); cleanup();
    estimate('A', Date.now() - 6.9 * DAY); markExported(Date.now() - 20 * DAY); await start(); expect(text()).not.toMatch(/last export|never exported/i); cleanup();
    localStorage.clear(); estimate('A', Date.now() - 30 * DAY); markExported(Date.now() - 20 * DAY); await start(); expect(text()).not.toMatch(/last export|never exported/i);
  });
  it('speaks up when nothing was ever exported, and can be put away until the app is opened again', async () => {
    estimate('A', Date.now() - 8 * DAY); await start(); expect(text()).toMatch(/You have never exported your data\. It exists only in this browser\./);
    fireEvent.click(screen.getByText('Not now')); expect(text()).not.toMatch(/never exported/); cleanup();
    await start(); expect(text()).toMatch(/You have never exported your data/);
  });
});

describe('permanent storage', () => {
  it('is asked for once there is something to keep, and the answer is shown', async () => {
    await start(); expect(storage.persist).not.toHaveBeenCalled(); cleanup();
    estimate('A'); await start('My Estimates');
    expect(storage.persist).toHaveBeenCalledTimes(1); expect(text()).toMatch(/This browser has agreed to keep your data permanently/);
  });
  it('is asked for after the first estimate, without a reload', async () => {
    await start(); await act(async () => { estimate('A'); }); await settle();
    expect(storage.persist).toHaveBeenCalledTimes(1);
  });
  it('is not asked for again once granted, and a refusal is said plainly', async () => {
    estimate('A'); storage.persisted.mockResolvedValue(true); await start(); expect(storage.persist).not.toHaveBeenCalled(); cleanup();
    storage.persisted.mockResolvedValue(false); storage.persist.mockResolvedValue(false); await start('My Estimates');
    expect(text()).toMatch(/This browser has not agreed to keep your data permanently/); cleanup();
    delete navigator.storage; Object.defineProperty(navigator, 'storage', { configurable: true, value: undefined }); await start('My Estimates');
    expect(text()).toMatch(/has not agreed to keep/);
  });
});
