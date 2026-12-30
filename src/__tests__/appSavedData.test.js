// @vitest-environment jsdom
/** What the browser does not store or the app cannot read, the backup, the wallet, and what has not been collected. Rows 9, 19, 30 to 33, 35 and 36. */
import { createElement as h } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react';

vi.mock('../hooks/useMarkets', () => import('./helpers/app').then((m) => m.useMarketsMock));
vi.mock('../components/FilterPanel', () => import('./helpers/app').then((m) => m.filterPanelMock));
vi.mock('recharts', () => import('./helpers/app').then((m) => m.rechartsMock));

import App from '../App';
import '../components/MarketDetailPanel';
import '../components/KellyCalculator';
import '../components/PortfolioDashboard';
import '../components/EstimatesPage';
import { exportData, importData, markExported } from '../backup';
import { getEstimates, saveEstimate } from '../estimates';
import { dayText } from '../formatters';
import { getKellySettings, saveJournalEntry } from '../KellyEngine';
import { messages } from '../messages';
import { ctl, site, setUp, loaded, wait, until, closeOnSite, hold, openMarket, text } from './helpers/app';

const DAY = 86_400_000;
const FULL = 'The browser\'s storage is full.';
const LOST = 'This change is lost when you close the app.';
const click = (element) => act(async () => { fireEvent.click(element); });
const button = (name) => screen.getByRole('button', { name });
const page = () => document.body.textContent.replace(/\s+/g, ' ');
const all = (selector) => [...document.querySelectorAll(selector)].map((e) => e.textContent);
const notSaved = () => all('[data-not-saved]');
const noStorage = (error = new DOMException('full', 'QuotaExceededError')) => vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw error; });
const otherTab = (key, value) => act(async () => { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, value); window.dispatchEvent(new StorageEvent('storage', { key })); });
const estimate = (id, yes, at = Date.now()) => saveEstimate(loaded(id), { yes, side: 'YES', at });
async function start(tab, ids = [1001, 1002]) {
  ctl.markets = ids.map((id) => loaded(id));
  render(h(App));
  await wait(1000);
  if (tab) { await click(button(tab)); await wait(1000); }
}
const openSizer = async (id = 1001) => { await openMarket(id); await until(() => screen.queryByText('Position Sizer (Kelly)')); await click(screen.getByText('Position Sizer (Kelly)')); };
const setBankroll = async (value) => {
  await click(button('Settings'));
  await act(async () => { fireEvent.change(screen.getByText('Bankroll ($)').parentElement.querySelector('input'), { target: { value } }); });
  await click(button('Save'));
};

beforeEach(() => setUp());
afterEach(async () => {
  cleanup(); vi.restoreAllMocks();
  window.dispatchEvent(new StorageEvent('storage', { key: null })); // what was not stored is stored now
  vi.useRealTimers(); vi.unstubAllGlobals();
});

describe('row 30: a change that the browser does not store counts until the app is closed, and is said beside its control', () => {
  it('the settings of the sizer', async () => {
    await start(); await openSizer();
    const refused = noStorage();
    await setBankroll('5000');
    expect(notSaved()).toEqual([`Settings: Not saved. ${FULL} ${LOST}`]);
    expect(page()).toContain('Bankroll: $5,000.');
    await openMarket(1002); await until(() => screen.queryByText('Position Sizer (Kelly)'));
    expect(getKellySettings().bankroll).toBe(5000);
    refused.mockRestore();
    if (!screen.queryByRole('button', { name: 'Settings' })) await click(screen.getByText('Position Sizer (Kelly)'));
    await setBankroll('6000');
    expect(notSaved()).toEqual([]);
    expect(JSON.parse(localStorage.getItem('pm_kelly_settings')).bankroll).toBe(6000);
    expect(messages.getState().list).toEqual([]);
  });

  it('Auto', async () => {
    await start();
    const refused = noStorage();
    await click(button('Auto'));
    expect(button('Auto off')).toBeTruthy();
    expect(notSaved()).toEqual([`Auto: Not saved. ${FULL} ${LOST}`]);
    refused.mockRestore();
    await click(button('Auto off'));
    expect(notSaved()).toEqual([]);
    expect(localStorage.getItem('polymarket-scanner-auto-refresh')).toBe('true');
  });

  it('the wallet', async () => {
    await start(/^Portfolio/);
    const refused = noStorage();
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('0x...'), { target: { value: `0x${'a'.repeat(40)}` } }); });
    await click(button('Load Portfolio')); await wait(500);
    expect(page()).toContain('0xaaaa...aaaa');
    expect(notSaved()).toEqual([`Wallet: Not saved. ${FULL} ${LOST}`]);
    refused.mockRestore();
    await click(button('Disconnect'));
    expect(notSaved()).toEqual([]);
  });

  it('the date of the last export', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    estimate(1001, 0.6);
    await start('My Estimates');
    noStorage();
    await click(button('Export'));
    expect(page()).toMatch(/Last export: /);
    expect(notSaved()).toEqual([`Date of the last export: Not saved. ${FULL} ${LOST}`]);
  });

  it('a browser that lets the app store nothing at all: it works, and says so', async () => {
    const denied = () => { throw new DOMException('denied', 'SecurityError'); };
    const real = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', { configurable: true, get: denied });
    try {
      await start();
      await click(button('Auto'));
      expect(notSaved()).toEqual([`Auto: Not saved. The browser does not let this app store data. ${LOST}`]);
      for (const tab of [/^Portfolio/, 'My Estimates', 'Scanner']) { await click(button(tab)); await wait(500); }
      expect(page()).toContain('Will 1001 win?');
      expect(page()).not.toMatch(/crashed|went wrong/i);
      await click(button('Auto off'));
    } finally { cleanup(); if (real) Object.defineProperty(window, 'localStorage', real); else delete window.localStorage; }
  });
});

describe('row 31: results that cannot be stored', () => {
  it('are counted on My Estimates, tried again, and gone once a save works', async () => {
    estimate(1001, 0.6); estimate(1002, 0.7);
    closeOnSite(1001, '["1","0"]'); closeOnSite(1002, '["0","1"]');
    const refused = noStorage();
    await start('My Estimates', [1003]);
    expect(page()).toContain(`2 results could not be saved. ${FULL}`);
    refused.mockRestore();
    await click(button('Check for outcomes')); await wait(500);
    expect(page()).not.toContain('could not be saved');
    expect(getEstimates('1001').outcome.result).toBe('YES');
  });
});

describe('rows 32 and 33: what cannot be read', () => {
  it('the settings: the defaults are used, until some are saved, and the old text is kept', async () => {
    localStorage.setItem('pm_kelly_settings', '{"bankroll":5000,');
    await start(); await openSizer();
    expect(page()).toContain('Your saved settings could not be read, so the defaults are used, with a bankroll of $1,000.');
    expect(localStorage.getItem('pm_kelly_settings')).toBe('{"bankroll":5000,');
    await setBankroll('4000');
    expect(page()).not.toContain('could not be read');
    const copy = Object.keys(localStorage).find((k) => k.startsWith('pm_kelly_settings_unreadable:'));
    expect(localStorage.getItem(copy)).toBe('{"bankroll":5000,');
    expect(JSON.parse(exportData()).other[copy]).toBe('{"bankroll":5000,');
  });

  it('the journal and the positions, on their page, unchanged and also after something new was saved', async () => {
    localStorage.setItem('pm_kelly_journal', '[{"id":"a"'); localStorage.setItem('polymarket-portfolio-manual', '{oops');
    await start(/^Portfolio/);
    expect(page()).toContain('Your journal could not be read. It is still stored, unchanged.');
    expect(page()).toContain('Your positions could not be read. They are still stored, unchanged.');
    expect(page()).not.toContain('No decisions recorded yet.');
    await act(async () => { saveJournalEntry({ marketId: '1001', marketQuestion: 'Will 1001 win?', side: 'YES', estProb: 0.6, marketPrice: 0.4, betSize: 10 }); });
    expect(page()).toContain('An earlier version of your journal could not be read. It is still stored, unchanged.');
    expect(Object.entries(localStorage).some(([k, v]) => k.startsWith('pm_kelly_journal_unreadable:') && v === '[{"id":"a"')).toBe(true);
  });

  it('nothing is said while all can be read', async () => {
    hold(1001); saveJournalEntry({ marketId: '1001', side: 'YES', estProb: 0.6, marketPrice: 0.4, betSize: 10 });
    await start(/^Portfolio/);
    expect(page()).not.toContain('could not be read');
  });
});

describe('row 9: the backup', () => {
  const NEVER = 'You have never exported your data. It exists only in this browser.';
  it('is asked for 7 days after something new was entered, on every tab, until "Not now"', async () => {
    const last = Date.now() - 20 * DAY;
    markExported(last);
    estimate(1001, 0.6, Date.now() - 7 * DAY - 1000);
    await start();
    for (const tab of ['Scanner', /^Portfolio/, 'My Estimates']) { await click(button(tab)); expect(page()).toContain(`You have saved things since your last export on ${dayText(last)}. They exist only in this browser.`); }
    await click(button('Not now'));
    expect(page()).not.toContain('since your last export');
  });

  it('is not asked for while nothing new is that old, however long ago the last export was', async () => {
    estimate(1001, 0.6, Date.now() - 40 * DAY); markExported(Date.now() - 30 * DAY); estimate(1002, 0.6, Date.now() - 6 * DAY);
    await start();
    expect(page()).not.toMatch(/export/i);
  });

  it('never exported: from the 7th day on', async () => {
    hold(1001, { addedAt: Date.now() - 6 * DAY });
    await start(); expect(page()).not.toContain(NEVER); cleanup();
    hold(1002, { addedAt: Date.now() - 8 * DAY });
    await start(); expect(page()).toContain(NEVER);
  });

  it('a file that is imported where nothing was is an export of all that is here', async () => {
    estimate(1001, 0.6, Date.now() - 30 * DAY);
    const at = Date.now() - 20 * DAY;
    const file = exportData(at);
    localStorage.clear();
    importData(file);
    await start(); expect(page()).not.toMatch(/never exported|since your last export/);
    await act(async () => { estimate(1002, 0.7, Date.now() - 8 * DAY); });
    expect(page()).toContain(`since your last export on ${dayText(at)}`);
  });
});

describe('the wallet', () => {
  const WALLET = `0x12${'3'.repeat(36)}ab`;
  const OTHER = `0x99${'4'.repeat(36)}cd`;
  const line = () => text('[data-other-wallet]');
  const rowsOf = (...rows) => { site.answer = (url) => (url.includes('/v2/positions') ? new Response(JSON.stringify({ data: rows, pagination: {} })) : null); };

  it('row 35: another tab uses another one, until this one does too', async () => {
    localStorage.setItem('polymarket-portfolio-wallet', WALLET);
    await start(/^Portfolio/);
    await otherTab('polymarket-portfolio-wallet', OTHER);
    expect(line()).toBe('Another tab now uses a different wallet. This tab still shows 0x12…ab. Switch');
    await otherTab('polymarket-portfolio-wallet', WALLET);
    expect(line()).toBe(null);
    await otherTab('polymarket-portfolio-wallet', OTHER);
    await click(button('Switch'));
    expect(line()).toBe(null);
    expect(page()).toContain('0x9944...44cd');
    expect(messages.getState().list).toEqual([]);
  });

  it('row 35: it was disconnected, or connected, in another tab', async () => {
    localStorage.setItem('polymarket-portfolio-wallet', WALLET);
    await start(/^Portfolio/);
    await otherTab('polymarket-portfolio-wallet', null);
    expect(line()).toBe('Another tab has disconnected the wallet. This tab still shows 0x12…ab. Disconnect here too');
    await click(button('Disconnect here too'));
    expect(line()).toBe(null);
    await otherTab('polymarket-portfolio-wallet', OTHER);
    expect(line()).toBe('Another tab now uses the wallet 0x99…cd. Use it here too');
    await click(button('Use it here too'));
    expect(page()).toContain('0x9944...44cd');
  });

  it('row 19: a settled holding is not collected yet', async () => {
    localStorage.setItem('polymarket-portfolio-wallet', WALLET);
    const row = (n, over) => ({ asset: `t${n}`, condition_id: `0xc${n}`, title: `Will ${n} settle?`, size: 100, avg_price: 0.4, outcome: 'Yes', outcome_index: 0, status: 'REDEEMABLE', redeemable: true, current_price: 1, ...over });
    rowsOf(row(1), row(2, { outcome: 'No', outcome_index: 1 }), row(3, { current_price: 0.5 }), row(4, { current_price: 0 }), row(5, { status: 'OPEN', redeemable: false, current_price: 0.7 }));
    hold(1001);
    await start(/^Portfolio/);
    await until(() => page().includes('Will 1 settle?'));
    expect(all('[data-not-collected]')).toEqual(['Resolved: Yes won. Not collected yet on Polymarket.', 'Resolved: No won. Not collected yet on Polymarket.', 'Resolved with no winner. Not collected yet on Polymarket.']);
    rowsOf();
    await click(screen.getAllByRole('button', { name: 'Refresh' }).at(-1)); await wait(500); // the Portfolio's own
    expect(all('[data-not-collected]')).toEqual([]);
  });
});

describe('row 36: why something was not saved', () => {
  it('a position, its removal, a journal entry, an estimate and an import', async () => {
    hold(1001);
    const file = exportData();
    await start();
    const refused = noStorage();
    await openSizer();
    await act(async () => { fireEvent.change(document.querySelector('input[type="range"][min="1"][max="99"]'), { target: { value: '70' } }); fireEvent.blur(document.querySelector('input[type="range"][min="1"][max="99"]')); });
    await until(() => page().includes('Record in Decision Journal'));
    expect(page()).toContain(`Not saved, so it will not be scored. ${FULL}`);
    await click(button('Record in Decision Journal'));
    expect(page()).toContain(`Not recorded. ${FULL}`);
    vi.stubGlobal('confirm', () => true);
    await click(button(/^Portfolio/)); await wait(500);
    await click(button('Remove'));
    expect(page()).toContain(`Not removed. ${FULL}`);
    refused.mockRestore();
    localStorage.clear();
    noStorage(new Error('odd'));
    expect(importData(file)).toEqual({ ok: false, error: 'Nothing was imported. Reason unknown. This may be a bug in the app.' });
    expect(page()).not.toMatch(/may be full|turned off/);
  });
});
