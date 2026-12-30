// @vitest-environment jsdom
/**
 * What React writes to the browser's Performance panel, when the app is started
 * as the README says (see reactLog.js). The real main.jsx starts a made-up App,
 * with a React that loads anew each time, as it does in a browser.
 */
import { createRequire } from 'node:module';
import { createElement as h, useEffect, useState } from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { makeProcessedMarket } from './helpers/marketFixtures';

const require = createRequire(import.meta.url);

/** How often React writes down that a row was drawn again, when other markets take the place of all markets. */
async function writtenAtRefresh(address) {
  history.replaceState(null, '', address);
  document.body.innerHTML = '<div id="root"></div>';
  console.timeStamp = () => {}; // every browser has it, the console of the tests does not

  const drawn = vi.fn();
  const Row = ({ markets }) => markets[0].question;
  function App() {
    const [markets, setMarkets] = useState(() => [makeProcessedMarket()]);
    useEffect(() => drawn(setMarkets), [markets]); // React writes before it runs this
    return h(Row, { markets });
  }

  vi.resetModules();
  vi.doMock('../App.jsx', () => ({ default: App }));
  vi.doMock('react-dom/client', () => {
    for (const file of Object.keys(require.cache)) if (/[\\/]react-dom[\\/]/.test(file)) delete require.cache[file];
    return { createRoot: require('react-dom/client').createRoot };
  });
  await import('../main.jsx');
  await vi.waitFor(() => expect(drawn).toHaveBeenCalled());
  const [[setMarkets]] = drawn.mock.calls;

  const measure = vi.spyOn(performance, 'measure');
  drawn.mockClear();
  setMarkets([makeProcessedMarket()]);
  await vi.waitFor(() => expect(drawn).toHaveBeenCalled());
  return measure.mock.calls.filter(([name]) => name === '\u200bRow').length;
}

describe('what React writes down at a refresh in development', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.doUnmock('../App.jsx'); vi.doUnmock('react-dom/client'); delete console.timeStamp; });

  it('is nothing', async () => {
    expect(await writtenAtRefresh('/')).toBe(0);
  });

  // Also shows that the test above would notice it
  it('is every row that was drawn again, with ?profile in the address', async () => {
    expect(await writtenAtRefresh('/?profile')).toBe(1);
  });
});
