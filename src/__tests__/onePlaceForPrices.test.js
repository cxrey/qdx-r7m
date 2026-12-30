/**
 * The website's own prices are read in one function, and the middle of a bid
 * and an ask is calculated in one function. Lint keeps it that way: each
 * planted line below must fail, with a message that names what to use instead.
 */
import { ESLint } from 'eslint';
import { describe, it, expect } from 'vitest';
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

describe('lint', () => {
  const eslint = new ESLint();
  /** What the two rules say about a line in a file of the app. */
  const said = async (code, file = 'src/components/New.jsx') => {
    const [{ messages }] = await eslint.lintText(`export const f = (raw, bid, ask, bestBid, bestAsk, book, spread, m, a, b) => { ${code} };\n`, { filePath: file });
    expect(messages.filter((x) => x.fatal)).toEqual([]);
    return messages.filter((x) => x.ruleId === 'no-restricted-syntax').map((x) => x.message);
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
    'return (a + b) / 2;',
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
    'return raw.outcomes;',
    'return raw.innerHeight / 2;',
    'return m.price + spread / 2;',
    'return (ask - m.fee) / 3;',
    'return raw.bidDepth + raw.askDepth;',
    "return 'Bid ' + bid + ', offer ' + ask;",
    'return `Bid ${bid}` + `, offer ${ask}`;',
  ])('accepts what is neither: %s', async (code) => expect(await said(code)).toEqual([]));

  it('lets each owner do only its own', async () => {
    const [read, middle] = ['return raw.outcomePrices;', 'return (bid + ask) / 2;'];
    expect(await said(read, 'src/utils/outcomes.js')).toEqual([]);
    expect(await said(middle, 'src/utils/outcomes.js')).not.toEqual([]);
    expect(await said(middle, 'src/utils/quotePrice.js')).toEqual([]);
    expect(await said(read, 'src/utils/quotePrice.js')).not.toEqual([]);
    expect(await said(read, 'src/confidenceSequence.js')).not.toEqual([]);
  });
});
