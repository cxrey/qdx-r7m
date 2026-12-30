# Testing Guide

## Quick Start

```bash
npm test              # Run every test
npm test -- --watch   # Watch mode for development
npm test -- api       # Run a single test file by name
```

## Architecture

```
src/__tests__/
├── helpers/          # Made-up markets, Data API replies, localStorage, invariant labels
├── invariants/       # One file per module of the audit in INVARIANTS.md
└── *.test.js         # Everything else, named after what it tests
```

## Test Categories

### Network Layer (`api.test.js`, `fetchUtils.test.js`, `tradeFlowEngine.test.js`)

Tests the HTTP client functions that talk to Polymarket's CLOB, Gamma, and Data APIs.

**What's covered:**
- URL construction and query parameters
- Response parsing (200 → JSON, non-200 → null)
- Error propagation (429/403 throw with `.status`, TypeError → null, AbortError → null)
- `fetchAllMarkets` pagination: batch concurrency (5), empty/partial page termination, MAX_PAGES=200 safety cap
- `fetchMarketBySlug` 5-stage fallback chain: events → markets → truncated slug → truncated markets → text search
- `fetchMarketTrades` dual-URL fallback
- `fetchMarketHolders` 3-endpoint sequential fallback
- `fetchLeaderboard` with localStorage caching
- `withTimeout` AbortSignal chaining, timer cleanup, and caller signal propagation

**Mock pattern:** `vi.stubGlobal('fetch', vi.fn())` with per-call `mockImplementation` for conditional responses. `fetchUtils.withTimeout` is mocked as a passthrough — timeout behavior is tested in isolation in `fetchUtils.test.js`.

### Rate Limiting (`clobRateLimit.test.js`)

Tests the circuit breaker that protects against Polymarket IP blocks.

**What's covered:**
- 429 → 60-second recovery window
- 403 → 300-second recovery window
- 403 upgrades existing 429 timer
- Duplicate 403 resets timer and re-notifies listeners
- Duplicate 429 is idempotent (no-op)
- `clearClobRateLimit()` immediate reset
- Listener subscribe/unsubscribe/notification
- `getClobRecoverySeconds()` countdown

**Mock pattern:** `vi.useFakeTimers()` with `advanceTimersByTime()`. Tests the real module — no mocks needed.

### Fetch Orchestration (`backgroundFetch.test.js`, `hoverPrefetch.test.js`)

Tests the batch fetch algorithms that coordinate CLOB requests across spread, flow, and gap-fill systems.

> **⚠️ Algorithm replication:** These tests replicate ~120 lines of logic from `ResultsTable.jsx` as standalone functions. This is tracked as `TODO(TD-1)` — the plan is to extract `useBackgroundBatchFetch` into its own module, then replace the copies with direct imports. Until then, changes to ResultsTable fetch logic must be mirrored in these test files.

**What's covered:**
- Spread batch: max 25 calls, 200ms inter-request delay, cache deduplication
- Flow batch: max 10 calls, 300ms inter-request delay, module cache + local cache dedup
- Gap filler: max 3 spread + 2 flow calls, semaphore prevents concurrency
- Total request volume: ≤40 CLOB requests across all three systems
- Rate limit integration: 429/403 trigger circuit breaker, remaining batch skipped
- Hover prefetch: 150ms debounce, abort on row change, 30s cache TTL, LRU eviction at 20 entries

**Mock pattern:** `vi.mock('../api')`, `vi.mock('../clobRateLimit')` with coupled mock behavior (triggerClobRateLimit mutates isClobRateLimited's return to replicate production coupling). `vi.useFakeTimers()` for delay verification.

### Only Facts (`onlyFacts.test.js`)

The app may show, filter by or sort by something only if it is a measured fact, an exact calculation from facts or
from your own inputs, or a prediction tested against real outcomes that worked. These tests hold it to that: what was
deleted stays deleted, every screen uses plain values with units, every rate says how many it is based on, and the
default sort is 24-hour volume. **A new number on screen needs a reason under that rule first.**

### Data Processing (`processMarket.test.js`, `feePipeline.integration.test.js`)

**What's covered:**
- `processMarket`: prices, outcomes, categories from Polymarket's tags, trading IDs, spread from the best bid and offer
- The fee from the market's own schedule, unknown when Polymarket does not state it

### Prices (`pricesOnScreen.test.js`, `pricesUsed.test.js`, `wideQuotes.test.js`, `livePriceWins.test.js`)

The goal: no price on screen or in a calculation that nobody could trade near.

**What's covered:**
- `pricesOnScreen`: the text and the explanation of each of the six cases, for Yes and No, in the real App: when loading, after a live update, while polling, in a search, and from a pasted link. `helpers/priceCases.js` has the cases
- `pricesUsed`: filters and the count of markets that are only partly inside, sorting, holdings and totals, the exposure limit, the bet sizer, saved estimates, messages, and "Show why"
- `wideQuotes`: which offers give a price, from the live connection, the list and polling
- `livePriceWins`: a downloaded list never replaces a newer live price

These tests use made-up markets. [`research/price-check`](research/price-check/REPORT.md) checks 1,000 real ones in a real browser, with a checker that shares no code with the app.

### Your Estimates (`estimates.test.js`, `estimateScoring.test.js`, `confidenceSequence.test.js`, `ownEstimate.test.js`, `estimatesPage.test.js`, `correctionTable.test.js`)

Tests the estimates you enter: how they are saved, how they are scored, and that nothing else sets them.

**What's covered:**
- Every version of an estimate is kept, as the probability of Yes, with the market price of its moment
- Only the last version before the scheduled end is scored; 50/50 outcomes and late estimates are left out
- Existing and unreadable saved data is never overwritten
- Squared errors, grouping of related markets, and how often the interval ever shows a false verdict in simulated markets when looked at after every group
- The sizer: no bet without an estimate, changing side converts it, fees shown and counted
- The price correction in `FLBEngine.js` is not imported by the app and changes nothing in it

**Mock pattern:** Real `localStorage` (jsdom) and real components; only the network calls in `../api` are mocked.

### Export and Import (`backup.test.js`, `backupScreens.test.js`)

Tests that everything you saved can be taken out of one browser and added to another.

**What's covered:**
- The file holds every estimate version, the journal, positions, settings and anything older versions of the app left behind
- An import never replaces, removes or doubles anything, and stores all of it or nothing
- The reminder after 7 days, and the request to the browser to keep the storage permanently

**Mock pattern:** Real `localStorage` (jsdom); `navigator.storage` and the download link are replaced.

### Text Search (`marketSearch.test.js`, `openMarkets.test.js`, `openMarketList.test.js`, `searchEverything.test.js`)

The goal: words from the question or the event's title of any open market find it, whatever its volume.

**What's covered:**
- Matching: every typed word, any order, no difference for capitals, accents and kinds of punctuation; a title is found however far it has been typed
- The download of all open events: complete also for events that were never traded (they have no volume, so no request may filter or sort by it), each page asked for once, at most 5 requests at a time
- HTTP 429 or 403: no request follows until the waiting time is over, and the download then goes on where it stopped
- When the list is downloaded: not before the first search, not for a link, one request for what is new after 2 minutes, again after 30
- In the real App: loaded matches at once, matches that the filters hide are counted and shown with one button, a failure is said, nothing that was typed is in any request, saved data is not touched

**Mock pattern:** `fetch` is replaced by a small website that answers by start date, 100 events a page. jsdom has no `Worker`, so the download runs in the page.

These tests cannot say how many of the real open markets are found. [`research/search-coverage`](research/search-coverage/REPORT.md) measures that with 500 random markets in a real browser.

### Messages (`messages.test.js`, `yourMarkets.test.js`, `listWatch.test.js`, `appMessages.test.js`)

The goal: every event of the user's own markets is reported once, and nothing else is.

**What's covered:**
- `messages`: the wait of 10 seconds, what reverses in it, events that come together, hidden tabs, two tabs, the history and its limits, a browser that stores nothing
- `yourMarkets`: a held, journaled or estimated market resolves, by every way the app can learn of it; what had resolved before it was the user's; wallets and imports
- `listWatch`: what left a list of 50 or fewer, the words for every reason, and the events whose links begin like one that was cut off
- `appMessages`: the real App, with one part for each kind of message. Also that other markets, new markets and refreshes say nothing

**Mock pattern:** `helpers/app.js` runs the real App against a made-up website: `fetch` and `WebSocket` answer from `site`. Time is fake, and `wait(ms)` lets it pass in steps of half a second, because React shows a change at the end of each `act()`. Components that load lazily are imported by the test file, as fake time gives them no real time to load.

### Your Markets on the Website (`marketFacts.test.js`, `appMarketNews.test.js`)

**What's covered:**
- `marketFacts`: the rules, the question or the scheduled end change; a result is proposed, disputed or changed later; a market closes without a result, or is gone for a day. Also what is asked, how often, and what must not be reported
- `appMarketNews`: the same in the real App: in the panel, in the Portfolio, beside a journal entry, and on My Estimates

### How Current the Data Is (`dataStatus.test.js`, `appDataStatus.test.js`)

**What's covered:**
- `dataStatus`: the words for each state of the live connection and of the market list, with the time each state needs before it is said
- `appDataStatus`: the real App without live prices, after sleep, with Auto off, with refreshes that fail or are incomplete, without its own server, and while the website wants fewer requests

### What Was Not Saved, Read or Loaded (`appSizerNews.test.js`, `appSavedData.test.js`)

**What's covered:**
- `appSizerNews`: why a suggested bet is gone or another one, an estimate from another tab, an order book and a price history that do not load
- `appSavedData`: a browser that is full or refuses to store, saved text that cannot be read, the reminder to export, another tab with another wallet, winnings that were not collected

**Mock pattern:** a browser without storage is `Storage.prototype.setItem` throwing the same error as a real one (`QuotaExceededError`, `SecurityError`). Another tab is a change of `localStorage` with a `storage` event.

### Links (`detectMarketLink.test.js`, `sportsLinks.test.js`, `useDirectLookup.test.js`)

**What's covered:** every form of link to an event or a market, sports and esports pages among them, and pages that name no market

### React's Log in Development (`renderLog.test.js`)

**What's covered:** React's development build writes nothing to the browser's Performance panel at a refresh, unless `?profile` is in the address

**Mock pattern:** the real `main.jsx` with a made-up `App.jsx`. `react-dom` is loaded anew for each test, because it decides once, when it loads, whether to write.

These tests cannot measure memory. [`research/refresh-memory`](research/refresh-memory/REPORT.md) does, in a real browser.

### UI Logic (`filterAndSort.test.js`, `dualRangeSlider.test.js`, `filterPanel.test.js`)

Tests filtering, sorting, and UI utility functions.

**What's covered:**
- Multi-criteria filtering: category, price range, volume range, days-left range, held markets, and after a text search
- At its top a slider shows "+" and sets no upper limit
- Sorting: 24-hour and total volume, days left, prices, fee
- `createScaleMapper`: linear and cubic (log) scale mapping with round-trip fidelity
- `smartRound`: adaptive rounding based on value magnitude (integers for small ranges, $100K increments for large)
- Defensive inputs: NaN, Infinity, null markets, empty arrays, inverted ranges

**Mock pattern:** Mostly pure function tests — no mocks needed. Uses `makeProcessedMarket()` factory from shared fixtures.

## Shared Test Helpers

### `helpers/marketFixtures.js`

Two factory functions for two pipeline stages:

```js
import { makeMarket, makeMarketList, resetCounter } from './helpers/marketFixtures';
import { makeProcessedMarket } from './helpers/marketFixtures';
```

| Factory | Shape | Used by |
|---------|-------|---------|
| `makeMarket(overrides)` | Raw API response (pre-processMarket) | api, backgroundFetch, hoverPrefetch |
| `makeProcessedMarket(overrides)` | Processed (post-processMarket) | filterAndSort |
| `makeMarketList(n)` | Array of n raw markets | backgroundFetch |
| `resetCounter()` | Reset auto-increment IDs | beforeEach cleanup |

### `helpers/mockLocalStorage.js`

```js
import { setupLocalStorageMock } from './helpers/mockLocalStorage';

const ls = setupLocalStorageMock();
vi.stubGlobal('localStorage', ls.mock);
ls.store['key'] = 'value';  // pre-populate for cache-hit tests
```

Returns `{ mock, store }` where all methods (`getItem`, `setItem`, `removeItem`) are `vi.fn()` spies backed by a plain object.

## Conventions

### Mock Strategy

- **`vi.stubGlobal('fetch', vi.fn())`** — every test file that makes HTTP calls
- **`vi.mock('../fetchUtils')`** — passthrough mock isolates timeout testing to `fetchUtils.test.js`
- **`vi.useFakeTimers()`** — all delay/timeout tests; always paired with `vi.useRealTimers()` in afterEach
- **`afterEach(() => vi.restoreAllMocks())`** — present in every test file
- **Inline `mockImplementation`** over generic helpers — every test needs per-call conditional logic

### Assertion Style

- Exact counts over ranges: `expect(callCount).toBe(300)` not `toBeGreaterThan(0)`
- Exact values over tolerances, with the worked-out calculation in a comment
- URL assertions on specific `mockFetch.mock.calls[n][0]` indices
- Error shape assertions: `rejects.toMatchObject({ status: 429 })`

### Naming

- Test descriptions start with verbs: "returns", "throws", "stops", "skips"
- Describe blocks match export names: `describe('fetchOrderBook', ...)`
- Edge cases grouped under "defensive inputs" or "edge cases" describes

## Known Limitations

1. **TD-1 (deferred):** `backgroundFetch.test.js` and `hoverPrefetch.test.js` replicate algorithms from `ResultsTable.jsx` instead of importing them. Extraction into standalone modules is planned.
2. **TD-7 (deferred):** No integration test between real `clobRateLimit` module and consumer fetch loops. The coupling is tested via mock coordination in `backgroundFetch.test.js`.
