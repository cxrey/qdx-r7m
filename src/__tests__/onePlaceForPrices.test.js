/**
 * The website's own prices are read in one function, and the middle of a bid
 * and an ask is calculated in one function. Lint keeps it that way: each
 * planted line below must fail, with a message that names what to use instead.
 */
import { readdirSync } from 'node:fs';
import { ESLint } from 'eslint';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import SpreadFrictionCard from '../components/SpreadFrictionCard';
import { calculateSpread, simulateFill } from '../SpreadFrictionEngine';
import { listedPrices } from '../utils/outcomes';
import { isWideQuote, middleOf, quoteFields } from '../utils/quotePrice';

describe('listedPrices: the only reader of the prices that the website lists', () => {
  it.each([
    ['JSON text', { outcomePrices: '["0.7","0.3"]' }, [0.7, 0.3]],
    ['a list', { outcomePrices: [1, 0] }, [1, 0]],
    ['Yes first, whatever the website’s order', { outcomes: '["No","Yes"]', outcomePrices: '["0.3","0.7"]' }, [0.7, 0.3]],
    ['missing', {}, null],
    ['no market', undefined, null],
    ['text that is no JSON', { outcomePrices: '["0.7"' }, null],
    ['not a list', { outcomePrices: '{"a":1}' }, null],
    ['an empty list', { outcomePrices: '[]' }, null],
    ['one price', { outcomePrices: '["1"]' }, null],
    ['no numbers', { outcomePrices: '["a","b"]' }, null],
  ])('%s', (_, raw, prices) => expect(listedPrices(raw)).toEqual(prices));
});

describe('middleOf: the only middle of a bid and an ask', () => {
  it('is null when one is missing, or they are more than 10¢ apart', () => {
    expect(middleOf(0.4, 0.44)).toBeCloseTo(0.42, 12);
    expect(middleOf(0.25, 0.35)).toBeCloseTo(0.3, 12);
    expect([middleOf(null, 0.4), middleOf(0.4, null), middleOf(undefined, undefined), middleOf(0.25, 0.36)]).toEqual([null, null, null, null]);
  });

  it('gives a market its price, and the order book its midpoint and the cost of a fill above it', () => {
    for (const [bid, ask] of [[0.4, 0.44], [0.25, 0.35], [0.25, 0.36], [0.02, 0.95]]) {
      const book = { bids: [{ price: bid, size: 1000 }], asks: [{ price: ask, size: 1000 }] };
      const middle = middleOf(bid, ask);
      expect(middle == null).toBe(isWideQuote(bid, ask));
      if (middle == null) expect(quoteFields(bid, ask).yesPrice).toBeNull(); else expect(quoteFields(bid, ask).yesPrice).toBeCloseTo(middle, 9);
      expect(calculateSpread(book).midpoint).toBe(middle);
      const [yes, no] = ['BUY_YES', 'BUY_NO'].map((side) => simulateFill(book, side, 10));
      expect(yes.midpointPrice).toBe(middle);
      expect(no.midpointPrice).toBe(middle == null ? null : 1 - middle);
      expect(yes.spreadCost == null).toBe(middle == null);
      expect(yes.averageFillPrice).toBeCloseTo(ask, 9);
    }
  });
});

describe('lint: an order book is downloaded in one place, and one place decides when', () => {
  const eslint = new ESLint();
  const said = async (code, filePath) => {
    const [{ messages }] = await eslint.lintText(`${code}\n`, { filePath });
    return messages.filter((x) => x.ruleId === 'no-restricted-imports' && x.severity === 2).map((x) => x.message).join();
  };

  it('only src/orderBooks.js asks the website', async () => {
    for (const [file, from] of [['src/components/New.jsx', '../api'], ['src/hooks/new.js', '../api'], ['src/new.js', './api'], ['src/new.js', './api.js'], ['src/hooks/useOrderBook.js', '../api']]) {
      expect(await said(`import { fetchOrderBook } from '${from}'; fetchOrderBook();`, file), file).toMatch(/downloadBook in src\/orderBooks\.js/);
      expect(await said(`import { fetchPriceHistory } from '${from}'; fetchPriceHistory();`, file), file).toBe('');
    }
    expect(await said("import { fetchOrderBook } from './api'; fetchOrderBook();", 'src/orderBooks.js')).toBe('');
  });

  it('a component asks useOrderBook for the book, and does not download one', async () => {
    for (const file of ['src/components/New.jsx', 'src/components/MarketDetailPanel.jsx']) {
      expect(await said("import { downloadBook } from '../orderBooks'; downloadBook();", file)).toMatch(/useOrderBook in src\/hooks\/useOrderBook\.js/);
      expect(await said("import { fetchOrderBook } from '../api'; fetchOrderBook();", file)).toMatch(/downloadBook in src\/orderBooks\.js/);
      expect(await said("import { forgetMissingBooks } from '../orderBooks'; forgetMissingBooks();", file)).toBe('');
    }
    expect(await said("import { downloadBook } from './orderBooks'; downloadBook();", 'src/App.jsx')).toMatch(/useOrderBook in/);
  });
});

it('the card of an order book shows a midpoint, and what a fill costs above it, only when there is one', () => {
  const shown = (bid, ask) => renderToStaticMarkup(createElement(SpreadFrictionCard, { bookData: { bids: [{ price: bid, size: 1000 }], asks: [{ price: ask, size: 1000 }] } }));
  expect(shown('0.4', '0.44')).toMatch(/Midpoint<\/div><div[^>]*>42\.00¢/);
  expect(shown('0.4', '0.44').match(/Above the midpoint/g)).toHaveLength(2);
  expect(shown('0.02', '0.95')).toMatch(/title="The best bid and offer are more than 10¢ apart, so their middle is no price\."><div[^>]*>Midpoint<\/div><div[^>]*>—/);
  expect(shown('0.02', '0.95')).not.toContain('Above the midpoint');
});

describe('lint', () => {
  const RULES = ['no-restricted-syntax', 'app/one-middle'];
  const eslint = new ESLint();
  /** What the two rules say about a line in a file of the app. */
  const said = async (code, file = 'src/components/New.jsx') => {
    const [{ messages }] = await eslint.lintText(`export const f = (raw, bid, ask, bestBid, bestAsk, book, spread, m, a, b) => { ${code} };\n`, { filePath: file });
    expect(messages.filter((x) => x.fatal)).toEqual([]);
    return messages.filter((x) => RULES.includes(x.ruleId) && x.severity === 2).map((x) => x.message);
  };

  it.each([
    'return raw.outcomePrices;',
    'return raw?.outcomePrices?.[0];',
    "return raw['outcomePrices'];",
    'return raw[`outcomePrices`];',
    'const { outcomePrices } = raw; return outcomePrices;',
    'const { outcomePrices: prices } = raw; return prices;',
    "const { 'outcomePrices': prices } = raw; return prices;",
    "const KEY = 'outcomePrices'; return raw[KEY];",
    'return { ...m, outcomePrices: raw.outcomePrices };',
  ])('fails when app code reads the website’s own prices: %s', async (code) => {
    const messages = await said(code);
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) expect(message).toMatch(/listedPrices.*src\/utils\/outcomes\.js/);
  });

  it.each([
    'return (bid + ask) / 2;',
    'return (bestAsk + bestBid) / 2;',
    'return (Number(raw.bestBid) + Number(raw.bestAsk)) / 2;',
    'return (book.bids[0].price + book.asks[0].price) / 2;',
    'return ((bestBid ?? 0) + (bestAsk ?? 1)) / 2;',
    'return (a.price + b.price) / 2;',
    'return (bid + ask) / 2 * 100;',
    'return 1 - (bid + ask) / 2;',
    'return +(((+bid) + (+ask)) / 2).toFixed(3);',
    'return m.yesBid + (m.yesAsk - m.yesBid) / 2;',
    'return (raw.top_bid + raw.top_ask) / 2;',
    'return (m.bidPx + m.askPx) / 2;',
    "return raw['bestBid'] + (raw['bestAsk'] - raw['bestBid']) / 2;",
    'return bestAsk - (bestAsk - bestBid) / 2;',
    'const half = spread / 2; return bestBid + half;',
    'const gap = bestAsk - bestBid; return bestBid + gap / 2;',
    'const w = (bestAsk - bestBid) * 0.5; return bestAsk - w;',
    'return (tradedPrice(raw.bestBid) + tradedPrice(raw.bestAsk)) / 2;',
    'return (Number.parseFloat(raw.bestBid) + parseFloat(raw.bestAsk, 10)) / 2;',
    'return (getBestBid(book) + getBestAsk(book)) / 2;',
    'const b0 = parseFloat(book.bids[0].price), a0 = parseFloat(book.asks[0].price); return (a0 + b0) / 2;',
    'const { bestBid: lo, bestAsk: hi } = m; return (lo + hi) / 2;',
    'const { bid: lo = 0, ask: hi = 1 } = m; const sum = lo; return (sum + hi) / 2;',
    'return (raw.bidYes + raw.askYes) / 2;',
    "return (parseFloat(raw.bestBid ?? '0') + Number(raw.bestAsk || '1')) / 2;",
    "const b0 = Number(raw.bestBid ?? '0'), a0 = Number(raw.bestAsk ?? '1'); return (b0 + a0) / 2;",
    'return (Math.max(...book.bids.map((x) => Number(x.price))) + Math.min(...book.asks.map((x) => Number(x.price)))) / 2;',
    'const halfSpread = (bestAsk - bestBid) / 2; return bestAsk - halfSpread;',
    'return (Math.max(...book.bids.map((x) => x.price)) + Math.min(...book.asks.map((x) => x.price))) / 2;',
    'return (bid + ask) * 0.5;',
    'return 0.5 * (bid + ask);',
    'const sum = bid + ask; return sum / 2;',
    'return bid + (ask - bid) / 2;',
    'return bid / 2 + ask / 2;',
    'return bestBid + spread / 2;',
    'return bestAsk - spread / 2;',
    'return m.bestAsk - 0.5 * spread;',
  ])('fails when app code calculates the middle of a bid and an ask: %s', async (code) => {
    const messages = await said(code);
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) expect(message).toMatch(/middleOf.*src\/utils\/quotePrice\.js/);
  });

  it.each([
    'return listedPrices(raw);',
    'return middleOf(bid, ask);',
    'return ask - bid;',
    'return ask - bid + m.fee;',
    'return m.fee + (ask - bid);',
    'return 1 + Math.round((bestAsk - bestBid) * 100);',
    'return (ask - bid) / 2;',
    'return ask - m.fee / 2;',
    'return book.bids.length + book.asks.length;',
    'return book.bids[0].size + book.asks[0].size;',
    'return book.bids.reduce((sum, x) => sum + x.size, 0) + book.asks.reduce((sum, x) => sum + x.size, 0);',
    'return a + (bid != null && ask != null ? 1 : 0);',
    'return a + f({ bid, ask });',
    'return m.yesPrice + m.noPrice;',
    'return m.bidTotal + m.askTotal;',
    'return m.bidSum / (m.bidSum + m.askSum);',
    'return m.bidSizes + m.askSizes + m.bidQty + m.askQty;',
    'return book.bids.total + book.asks.total;',
    "const sep = ' to '; return bid + sep + ask;",
    'return f(bid) + m.sep + f(ask);',
    'const x = bid, y = ask - x; return y - 1;',
    "return (bid ?? '–') + (ask ?? '–');",
    'const top = middleOf(bid, ask); return 1 - top;',
    'return Math.floor((a + b) / 2);',
    'return raw.outcomes;',
    'return raw.innerHeight / 2;',
    'return m.price + spread / 2;',
    'return (ask - m.fee) / 3;',
    'return raw.bidDepth + raw.askDepth;',
    "return 'Bid ' + bid + ', offer ' + ask;",
    'return `Bid ${bid}` + `, offer ${ask}`;',
  ])('accepts what is neither: %s', async (code) => expect(await said(code)).toEqual([]));

  it('reports a middle once, where it is calculated', async () => {
    expect(await said('const mid = (bid + ask) / 2; const no = 1 - mid; return [mid, no, (mid + 1) * 100];')).toHaveLength(1);
  });

  it('holds for every file of the app, apart from each owner for its own task', async () => {
    const files = readdirSync('src', { recursive: true }).map((f) => `src/${f.replaceAll('\\', '/')}`)
      .filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !/^src\/__(tests|benchmarks)__\//.test(f));
    expect(files.length).toBeGreaterThan(80);
    const free = { 'no-restricted-syntax': [], 'app/one-middle': [] };
    for (const file of files) {
      const { rules } = await eslint.calculateConfigForFile(file);
      for (const rule of RULES) if (rules[rule]?.[0] !== 2) free[rule].push(file);
    }
    expect(free).toEqual({ 'no-restricted-syntax': ['src/utils/outcomes.js'], 'app/one-middle': ['src/utils/quotePrice.js'] });
    expect(await said('return raw.outcomePrices;', 'src/utils/quotePrice.js')).not.toEqual([]);
    expect(await said('return (bid + ask) / 2;', 'src/utils/outcomes.js')).not.toEqual([]);
  });
});
