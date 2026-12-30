/**
 * Two factory shapes for two pipeline stages:
 *
 * makeMarket()          — raw API response shape (pre-processMarket).
 *                         Used by fetch-level tests (api, backgroundFetch, etc.)
 *
 * makeProcessedMarket() — processed shape (post-processMarket).
 *                         Used by filterAndSort, UI-level tests.
 *                         `daysLeft` and `category` are shorthands for endDateIso and categories.
 */

let _counter = 0;

/**
 * The best offers around a raw market's `outcomePrices`, 1c above and below, as
 * the website sends them: only they give a price. None for prices of 0 and 1.
 */
export function offersAround(outcomePrices) {
  const [first] = (typeof outcomePrices === 'string' ? JSON.parse(outcomePrices) : outcomePrices).map(Number);
  const tidy = (price) => Math.round(price * 1e6) / 1e6;
  return first > 0.01 && first < 0.99 ? { bestBid: tidy(first - 0.01), bestAsk: tidy(first + 0.01) } : {};
}

/**
 * makeMarket(overrides) — returns a realistic raw API market object.
 */
export function makeMarket(overrides = {}) {
  const i = _counter++;
  const outcomePrices = overrides.outcomePrices ?? JSON.stringify([0.55, 0.45]);
  const withOffers = !('bestBid' in overrides) && !('bestAsk' in overrides);
  return {
    id: `market-${i}`,
    question: `Will event ${i} happen?`,
    slug: `will-event-${i}-happen`,
    clobTokenIds: [`token-yes-${i}`, `token-no-${i}`],
    conditionId: `cond-${i}`,
    outcomePrices,
    ...(withOffers && offersAround(outcomePrices)),
    volume: 50000 + i * 1000,
    volume24hr: 5000 + i * 100,
    endDate: new Date(Date.now() + 7 * 86400000).toISOString(),
    createdAt: new Date(Date.now() - 30 * 86400000).toISOString(),
    active: true,
    closed: false,
    events: [{ slug: `event-${i}` }],
    ...overrides,
  };
}

/**
 * makeMarketList(n) — returns n markets with unique ids.
 */
export function makeMarketList(n) {
  return Array.from({ length: n }, () => makeMarket());
}

/**
 * resetCounter() — reset the auto-increment counter (call in beforeEach).
 */
export function resetCounter() {
  _counter = 0;
}

/**
 * makeProcessedMarket(overrides) — returns a processed market object
 * (the shape produced by processMarket(), consumed by filterAndSort()).
 */
export function makeProcessedMarket({ daysLeft = 30, category, ...overrides } = {}) {
  return {
    id: 'mkt-1',
    question: 'Will it rain tomorrow?',
    slug: '',
    description: 'Weather prediction market',
    outcomes: ['Yes', 'No'],
    volume: 10000,
    volume24hr: 500,
    yesPrice: 0.55,
    noPrice: 0.45,
    bestBid: null,
    bestAsk: null,
    spread: null,
    endDateIso: daysLeft == null ? null : new Date(Date.now() + daysLeft * 86400000 - 1000).toISOString(),
    categories: category ? [category] : [],
    feeParams: { feeRate: 0, exponent: 1, makerRebatePct: 0, enabled: false },
    conditionId: null,
    clobTokenIds: [],
    ...overrides,
  };
}
