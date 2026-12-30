// @vitest-environment jsdom
/** On screen: what the website changed about the user's markets. Rows 4 to 6 and 15 to 17. The rules are in marketFacts.test.js. */
import { createElement as h } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react';

vi.mock('../hooks/useMarkets', () => import('./helpers/app').then((m) => m.useMarketsMock));
vi.mock('../components/FilterPanel', () => import('./helpers/app').then((m) => m.filterPanelMock));
vi.mock('recharts', () => import('./helpers/app').then((m) => m.rechartsMock));

import App from '../App';
import '../components/EstimatesPage';
import '../components/KellyCalculator';
import '../components/MarketDetailPanel';
import '../components/PortfolioDashboard';
import { messages } from '../messages';
import { recordOutcome, saveEstimate } from '../estimates';
import { saveJournalEntry } from '../KellyEngine';
import { resetGammaPause } from '../gammaPause';
import { ctl, site, setUp, loaded, raw, wait, until, resolveLive, closeOnSite, changeOnSite, sleep, rows, rowOf, openMarket, popups, text, hold } from './helpers/app';

const T = 30_000;
const HOUR = 3_600_000;
async function run(markets = [1001, 1002, 1003].map((id) => loaded(id))) {
  ctl.markets = markets;
  render(h(App));
  await until(() => rows().length > 0);
  await wait(1_000);
}
const click = (element) => act(async () => { fireEvent.click(element); });
const tab = async (name) => { await click(screen.getByRole('button', { name: new RegExp(`^${name}`) })); await wait(500); };
const history = () => messages.getState().list.map((m) => m.text);
const news = () => [...document.querySelectorAll('[data-panel-notice], [data-panel-news]')].map((e) => e.textContent);
const status = () => [...document.querySelectorAll('[data-market-status]')].map((e) => e.textContent);
const estimate = (id, yes = 0.62) => saveEstimate(loaded(id), { yes, side: 'YES', at: Date.now() });

beforeEach(() => { setUp(); resetGammaPause(); for (const kind of ['resolved', 'rules', 'disputed', 'changed']) messages.close(kind); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('row 4: the rules change', () => {
  it('a pop-up, and in the open panel the old and the new text until it is closed', async () => {
    hold(1001);
    await run();
    await openMarket(1001);
    changeOnSite(1001, { description: 'New rules.' });
    await sleep(HOUR);
    expect(popups()).toEqual(['Will 1001 win?: Polymarket changed the rules. You hold 120 Yes shares.']);
    expect(news()).toContain('Polymarket changed the rules of this market. The old and the new text are under “Description & Resolution”.');
    expect(text('[data-rules-before]')).toContain('The rules.');
    expect(text('[data-rules-now]')).toContain('New rules.');
    await click(rowOf(1001));
    await wait(500);
    await openMarket(1001);
    expect(news()).toEqual([]);
    expect(text('[data-rules-before]')).toBeNull();
  }, T);
});

describe('row 5: a result is proposed or disputed', () => {
  it('a line in the panel of any market, until the status changes', async () => {
    changeOnSite(1002, { umaResolutionStatus: 'proposed' });
    await run();
    await openMarket(1002);
    await wait(1_000);
    expect(news()).toEqual(['A result has been proposed. It is not final.']);
    changeOnSite(1002, { umaResolutionStatus: 'disputed' });
    await wait(61_000);
    expect(news()).toEqual(['The proposed result is disputed. It is not final.']);
    changeOnSite(1002, { umaResolutionStatus: null });
    await wait(61_000);
    expect(news()).toEqual([]);
    expect(messages.getState().list).toEqual([]);
  }, T);

  it('a line in the Portfolio, beside a holding and beside a journal entry, and one pop-up at the first dispute', async () => {
    hold(1001);
    saveJournalEntry({ marketId: '1002', marketQuestion: 'Will 1002 win?', side: 'YES', estProb: 0.62, marketPrice: 0.5, betSize: 25 });
    await run();
    changeOnSite(1001, { umaResolutionStatus: 'disputed', umaResolutionStatuses: '["proposed","disputed"]' });
    changeOnSite(1002, { umaResolutionStatus: 'proposed', umaResolutionStatuses: '["proposed"]' });
    await sleep(HOUR);
    expect(popups()).toEqual(['Will 1001 win?: The proposed result is disputed. It is not final. You hold 120 Yes shares.']);
    await tab('Portfolio');
    expect(status()).toEqual(['The proposed result is disputed. It is not final.', 'A result has been proposed. It is not final.']);
  }, T);
});

describe('row 6: a result is changed later', () => {
  it('My Estimates scores with the new one, and always says what it was before', async () => {
    estimate(1001);
    closeOnSite(1001, '["1","0"]');
    recordOutcome('1001', site.closed.get('1001'));
    await run([loaded(1002), loaded(1003)]);
    closeOnSite(1001, '["0","1"]');
    await sleep(25 * HOUR);
    expect(popups()).toEqual([]);
    expect(history()).toEqual([expect.stringMatching(/^Will 1001 win\?: Polymarket now says No won\. It said Yes on \w+ \d+(, \d+)?\. You estimated Yes at 62%\.$/)]);
    await tab('My Estimates');
    expect(document.querySelector('[data-corrected]').closest('td').textContent).toMatch(/^NoCorrected on \w+ \d+(, \d+)?\. Before, Polymarket said Yes \(\w+ \d+(, \d+)?\)\.$/);
  }, T);
});

describe('row 15: your market closes without a result', () => {
  it('is in the history, with a line in the panel and in the Portfolio', async () => {
    hold(1001);
    await run();
    await openMarket(1001);
    closeOnSite(1001, '["0.7","0.3"]');
    await sleep(HOUR);
    expect(popups()).toEqual([]);
    expect(history()).toEqual(['Will 1001 win? closed for trading. There is no result yet. Its final prices are Yes 70¢ and No 30¢, which this app cannot read as a result. You hold 120 Yes shares.']);
    await wait(60_000);
    expect(news()).toEqual(['This market has closed. There is no result yet. No bet can be placed. Its final prices are Yes 70¢ and No 30¢, which this app cannot read as a result.']);
    await tab('Portfolio');
    expect(status()).toEqual(['Closed for trading. There is no result yet. Its final prices are Yes 70¢ and No 30¢, which this app cannot read as a result.']);
  }, T);

  it('says nothing of a close when the live connection has told the result', async () => {
    hold(1001);
    await run();
    await resolveLive(1001, 'YES');
    await wait(12_000);
    expect(popups()).toHaveLength(1);
    closeOnSite(1001, '["0.4","0.6"]', { umaResolutionStatus: 'proposed' }); // the website's list is behind
    await sleep(HOUR);
    expect(history()).toHaveLength(1);
    await tab('Portfolio');
    expect(status()).toEqual([]);
  }, T);
});

describe('row 16: the website no longer has your market', () => {
  it('is in the history after a day, with a line on My Estimates until it is back', async () => {
    estimate(1001);
    await run();
    changeOnSite(1001, null);
    await sleep(HOUR);
    expect(history()).toEqual([]);
    await sleep(25 * HOUR);
    expect(history()).toEqual(['Will 1001 win?: Polymarket no longer has this market. You estimated Yes at 62%, which cannot be scored.']);
    await tab('My Estimates');
    expect(status()).toEqual(['Polymarket no longer has this market.']);
    site.gone.clear();
    await sleep(HOUR);
    expect(status()).toEqual([]);
  }, T);
});

describe('row 17: the scheduled end or the question changes', () => {
  it('is in the history, with a line in the panel until it is closed', async () => {
    estimate(1001);
    site.open.set('1001', raw(1001, { endDate: '2031-01-05T18:00:00Z' }));
    await run();
    changeOnSite(1001, { endDate: '2031-01-31T18:00:00Z', question: 'Will 1001 win in January?' });
    await sleep(HOUR);
    expect(popups()).toEqual([]);
    expect(history().sort()).toEqual([
      'Will 1001 win in January?: the scheduled end moved from Jan 5, 2031 to Jan 31, 2031. You estimated Yes at 62%.',
      'Will 1001 win? is now called Will 1001 win in January? You estimated Yes at 62%.',
    ]);
    await openMarket(1001);
    expect(news()).toEqual(['Polymarket changed the question. It was: “Will 1001 win?”', 'Polymarket moved the scheduled end from Jan 5, 2031 to Jan 31, 2031.']);
    await click(rowOf(1001));
    await wait(500);
    await openMarket(1001);
    expect(news()).toEqual([]);
  }, T);
});
