# History of the invariants

**This is history, not instructions.** It says how the code was between commit `e01f6c6` and December 31, 2026: what an
audit found, what was fixed or removed, and which tests were changed for it. Files, line numbers, tests and features
named here may be gone. What holds now is in [INVARIANTS.md](INVARIANTS.md) and in the tests. Later changes are described in
their pull requests.


An implicit invariant is a condition the code relies on but does not enforce.

- Commit audited: `e01f6c6`
- Baseline before this work: 44 test files, 1042 tests, all passing

## Phase 1: module map

Ranked by the damage a bug would cause. The app never places orders, holds no
credentials and has no backend. The worst outcomes are a wrong bet size, a wrong
P&L or cost figure, and loss of the locally stored journal and portfolio.

| Rank | Module | Files | Why it ranks here | Status |
|---|---|---|---|---|
| 1 | Position sizing and journal | `src/KellyEngine.js`, `src/components/KellyCalculator.jsx`, `src/components/CalibrationTracker.jsx` | Money (bet size), data loss (journal) | checked |
| 2 | Fees, execution cost | `src/feeCalculator.js`, `src/executionCost.js`, `src/SpreadFrictionEngine.js`, `src/utils/quotePrice.js`, `src/utils/daysLeft.js`, `src/components/SpreadFrictionCard.jsx` | Money (cost of a trade) | checked |
| 3 | Portfolio | `src/PortfolioEngine.js`, `src/hooks/usePortfolio.js`, `src/contexts/PortfolioContext.jsx`, `src/components/PortfolioDashboard.jsx` | Money (P&L, exposure), stored wallet data | checked |
| 4 | Market processing | `src/processMarket.js`, `src/processMarkets.js`, `src/utils/outcomes.js`, `src/engineConfig.js`, `src/FLBEngine.js` (research only) | Every price and fee passes through it | checked |
| 5 | HTTP and input parsing | `src/api.js`, `src/gammaPause.js`, `src/apiConfig.js`, `src/dataApi.js`, `src/fetchUtils.js`, `src/schemas.js`, `src/utils/detectMarketLink.js`, `vite.config.js`, `index.html` | Untrusted input, proxy boundary | checked |
| 6 | Live prices and refresh | `src/RefreshManager.js`, `src/WebSocketPriceStream.js`, `src/PriceUpdateBatcher.js`, `src/refreshWorker.js`, `src/hooks/useAutoRefresh.js`, `src/hooks/usePriceFlash.js`, `src/utils/pendingPrices.js`, `src/utils/priceSnapshot.js` | Stale or wrong prices feed sizing | checked |
| 7 | Rate limiting | `src/ApiHealthManager.js`, `src/clobRateLimit.js`, `src/clobConcurrency.js`, `src/clobErrorHandler.js` | Failure here gets the user's IP blocked | checked |
| 8 | Catalog state and workers | `src/workerManager.js`, `src/analysisWorker.js`, `src/hooks/useMarkets.js`, `src/hooks/useDirectLookup.js`, `src/OpenMarketList.js`, `src/openMarkets.js`, `src/openMarketsWorker.js`, `src/hooks/useOpenMarkets.js` | Lost or duplicated markets | checked |
| 9 | Trades | `src/TradeFlowEngine.js`, `src/components/TradeFlowPanel.jsx` | Counts and amounts shown for a market | checked |
| 10 | Analysis engines | none any more: see "What was removed" below | Showed estimates that had never been tested | removed |
| 11 | Batch fetching and caches | `src/batchFetchUtils.js`, `src/hoverPrefetchUtils.js`, `src/detailPanelData.js`, `src/hooks/useFetchWithCache.js` | Wrong data shown for a market | checked |
| 12 | Searching, filtering, sorting, formatting | `src/utils/marketSearch.js`, `src/utils/filterAndSort.js`, `src/filterDefaults.js`, `src/formatters.js`, `src/components/FilterPanel.jsx`, `src/components/DualRangeSlider.jsx`, `src/hooks/useDebounce.js` | Markets hidden or misreported | checked |
| 13 | App shell and market views | `src/App.jsx`, `src/main.jsx`, `src/reactLog.js`, `src/uiConfig.js`, `src/components/ResultsTable.jsx`, `src/components/MarketRow.jsx`, `src/components/MarketDetailPanel.jsx`, `src/components/PriceChart.jsx`, `src/components/DepthChart.jsx`, `src/components/OrderBookTable.jsx`, `src/components/SearchStatus.jsx`, `src/utils/noMatchText.js`, `src/components/ErrorBoundary.jsx` | Display | checked |
| 14 | Developer tooling | `src/perfMonitor.js`, `src/__benchmarks__/run.js`, `src/__benchmarks__/*.bench.js` (cache, fetch, filtering, memory, memoryCreep, overhead, pipeline, processing, tradeFlow), `src/__benchmarks__/helpers/*.js` (compare, fixtures, harness, prng), `eslint.config.js` | Never shipped to users | checked |

Excluded: `node_modules/`, `dist/`, `package-lock.json`, images and SVGs,
`src/index.css`, and the existing tests in `src/__tests__/`.

## Labels and how to run the tests

| Label | Meaning here |
|---|---|
| PROVED | A test enumerated every member of the finite domain named in the row. The claim covers that domain only. |
| TESTED BUT NOT PROVED | Attempts to break it failed. |
| BROKEN | A test asserts the invariant and that assertion fails. |
| REMOVED | The feature was deleted from the app, and its test with it. |
| COULD NOT TEST | No test was possible here; the reason is given. |

Tests are in `src/__tests__/invariants/`. They assert each invariant as it should
hold. A BROKEN test is inverted so that `npm test` stays green, and it turns red if
the behaviour is later fixed. To watch a broken invariant fail for real, by ID:

```bash
SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-07"
```

## Phase 2: findings by module

Line numbers under "Where" are those of commit `5a4fa69`, before the app was cut to facts. For a fixed or
removed finding they show where the fault was.

### Module 1: position sizing and journal

Tests: `01-kelly.test.js`, `01-kellyUi.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| KEL-01 | A sized bet has win probability above cost, a fraction above 0 and no more than your setting, and finite non-negative growth | `KellyEngine.js:126-139` | PROVED | Enumerated 197 slider values × 999 ticks (0.001) × 7 fee schedules × 2 sides, 2.76M cases |
| KEL-02 | A NO bet at P(YES)=x sizes like a YES bet at 1−x | `KellyEngine.js:75` | PROVED | Enumerated 197 slider values × 999 ticks |
| KEL-03 | Estimate and price are numbers | `KellyEngine.js:70` | TESTED BUT NOT PROVED | Fixed. NaN is not a valid input, so there is no size |
| KEL-04 | `side` is exactly `YES` or `NO` | `KellyEngine.js:75` | TESTED BUT NOT PROVED | Fixed. Any side but `YES` or `NO` is refused |
| KEL-05 | The full bet maximises expected log growth on the actual offers, fees included. The suggested bet is that times the Kelly fraction, and never exceeds the shares on offer, the bankroll or the exposure limit | `KellyEngine.js:169-235`, `executionCost.js:13-85` | TESTED BUT NOT PROVED | Fixed. The full bet matches an independent brute-force search on 3,000 random books, to within a cent or a millionth of the bankroll, whichever is larger. The reduced bet was checked separately on 3,000 more. The thin-book example now gives a $376 full bet and suggests $94 (it was $677). This replaces the original assertion: see the note below the table |
| KEL-06 | "No edge" means no size has an edge | `KellyEngine.js:216-219` | TESTED BUT NOT PROVED | Fixed with KEL-05. Only the cheapest offer decides whether there is an edge |
| KEL-07 | The sensitivity table contains your own estimate | `KellyEngine.js:324` | TESTED BUT NOT PROVED | Fixed. The table contains your estimate for every slider value |
| KEL-08 | Later milestones fall on later dates | `KellyEngine.js:463-474` | REMOVED | Removed with the milestones for re-checking a bet. Was BROKEN: With 100 days left, "75% of time elapsed" shows ~25 days from now and "90%" shows ~10. They should be 75 and 90 |
| KEL-09 | Defaults match `engineConfig.js` | `KellyEngine.js:23-30`, `engineConfig.js:101-103` | TESTED BUT NOT PROVED | They are imported from there now |
| KEL-10 | The outcomes passed in are the whole event | `KellyEngine.js:252-262` | REMOVED | Removed with the multi-outcome calculator. Was BROKEN: Two of ten outcomes estimated at the market price get a 21% allocation |
| KEL-11 | Multi-outcome allocation is at most 80% | `KellyEngine.js:283` | REMOVED | Removed with the multi-outcome calculator. Was TESTED BUT NOT PROVED: 20,000 random events |
| KEL-12 | The adjusted size never exceeds the raw size, position cap or remaining exposure | `KellyEngine.js:528-646` | TESTED BUT NOT PROVED | 50,000 random cases |
| KEL-13 | "Max Position" limits the position | `KellyEngine.js:534-542` | TESTED BUT NOT PROVED | Fixed. The limit counts shares you already hold on that side. Holding the full 20%, $0 is suggested |
| KEL-14 | Stored settings are numbers | `KellyEngine.js:35` | TESTED BUT NOT PROVED | Fixed. A stored value that is not a number falls back to its default |
| KEL-15 | The stored journal is an array | `KellyEngine.js:653` | TESTED BUT NOT PROVED | Fixed. Anything that is not a list reads as an empty journal, and is copied before the next save (KEL-16) |
| KEL-16 | Saving never destroys an unreadable journal | `KellyEngine.js:654,659-671` | TESTED BUT NOT PROVED | Fixed. Unreadable text is copied to its own key before the first save over it |
| KEL-17 | An open entry stays until resolved or deleted | `KellyEngine.js:670` | TESTED BUT NOT PROVED | Fixed. Every entry is kept. The page lists the newest 200 and says how many there are |
| KEL-18 | An entry saved during auto-resolution is kept | `KellyEngine.js:976-989` | TESTED BUT NOT PROVED | Each write re-reads storage |
| KEL-19 | Auto-resolution never overwrites a manual outcome | `KellyEngine.js:690-702,977-985` | TESTED BUT NOT PROVED | Fixed. A write re-reads the entry and leaves one that is already resolved alone |
| KEL-20 | Every due entry is eventually looked up | `KellyEngine.js:977,986` | TESTED BUT NOT PROVED | Fixed. Entries whose lookup failed wait behind the others |
| KEL-21 | The clock never moves backwards | `KellyEngine.js:963` | TESTED BUT NOT PROVED | Fixed. A check stamped in the future does not block a later one |
| KEL-22 | Price history arrives oldest first | `KellyEngine.js:903-904` | TESTED BUT NOT PROVED | Fixed. History is sorted by time |
| KEL-23 | Outcome 0 is YES | `KellyEngine.js:949-957` | TESTED BUT NOT PROVED | Fixed. `outcomes` is read. `["No","Yes"]` resolves the right way |
| KEL-24 | Every YES-side slider estimate lands in the bucket that contains it | `KellyEngine.js:791-794` | PROVED | Enumerated all 197 slider values |
| KEL-25 | The same P(YES) lands in the same bucket from either side | `KellyEngine.js:792`, `KellyCalculator.jsx:425` | TESTED BUT NOT PROVED | Fixed. The bucket is found from the rounded percentage, so both sides give the same one |
| KEL-26 | Settled or missing prices render | `KellyCalculator.jsx:416-418` | TESTED BUT NOT PROVED | Prices 0/1, 1/0 and null/null |
| KEL-27 | A market with no price gets no size | `KellyCalculator.jsx:416-418` | TESTED BUT NOT PROVED | Fixed with X-01. The sizer shows no suggested bet and says that the market has no reliable price now, and what its offers are |
| KEL-28 | A sizer instance shows only one market | `KellyCalculator.jsx:413,422` | TESTED BUT NOT PROVED | Fixed. The sizer starts afresh for another market |
| KEL-29 | All open sizers share saved settings | `KellyCalculator.jsx:404,480-483` | TESTED BUT NOT PROVED | Fixed. A saved setting reaches every open sizer |
| KEL-30 | One decision is recorded once | `KellyCalculator.jsx:486-509` | TESTED BUT NOT PROVED | Fixed. A double click stores one entry |
| KEL-31 | A failed journal write is reported | `KellyCalculator.jsx:505`, `KellyEngine.js:673` | TESTED BUT NOT PROVED | Fixed. The sizer says that the entry was not saved |
| KEL-32 | The journal records the size on screen | `KellyCalculator.jsx:487-498` | TESTED BUT NOT PROVED | |
| KEL-33 | The journal tab renders whatever is stored | `CalibrationTracker.jsx:338-343` | TESTED BUT NOT PROVED | Fixed. The page opens whatever is stored |
| KEL-34 | A re-evaluated probability is in 0–100% | `CalibrationTracker.jsx:203-208` | TESTED BUT NOT PROVED | Fixed. Only 0 to 100 can be saved |
| KEL-35 | A settled Gamma market has `closed: true` and prices of 0/1 or 0.5/0.5 | `KellyEngine.js:943-958` | COULD NOT TEST | Needs the live Gamma API, which is production data |

**KEL-05's assertion was replaced (approved by the owner).** The original test required the
suggested bet to equal the average-cost formula, (estimate − average cost) ÷ (1 − average cost) ×
fraction, at that bet's own cost. That formula is right only when every share costs the same. With
several prices on offer it treats an extra share as costing the average, when it really costs the
dearest price reached. On the test's own book (25 shares at 40c, then 100,000 at 74c, estimate 75%,
$10,000) only a $281 bet satisfied it, while a quarter of the best full bet of $376 is $94. The
replacement compares the full bet with a brute-force search that shares no code with the app, and
checks the fraction and the limits separately. The fraction
is your own setting: the app no longer cuts it for small gaps.

### Module 2: fees and execution cost

Tests: `02-costs.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| FEE-01 | All-in cost rises with price and stays below $1 | `feeCalculator.js:140-143` | PROVED | Enumerated 9,999 ticks (0.0001) × the 6 fee schedules in the catalog table, plus no fee |
| FEE-02 | The three fee units agree; complementary prices pay equal fees | `feeCalculator.js:146-169` | PROVED | Same enumeration, tolerance 1e-12 |
| FEE-03 | A null exponent means "not given" | `feeCalculator.js:101` | TESTED BUT NOT PROVED | Fixed. A schedule without an exponent has exponent 1, as in the documented formula |
| FEE-04 | A fee rate is a fraction | `feeCalculator.js:99-100` | TESTED BUT NOT PROVED | Fixed. A rate outside 0 to 1 is not a rate. The fee is then unknown: a dash, and no bet |
| FEE-05 | A category slug never matches a built-in property | `feeCalculator.js:112` | TESTED BUT NOT PROVED | Fixed. Only the table's own names match. The table is used by the study in `research/` only |
| EXE-01 | A book with no sellers cannot fill a buy | `executionCost.js:28-46`, `SpreadFrictionEngine.js:71` | TESTED BUT NOT PROVED | Fixed. An empty offer side is reported as unfillable. The sizer shows no bet: nobody is selling |
| EXE-02 | A buy is priced from the asks | `SpreadFrictionEngine.js:71` | TESTED BUT NOT PROVED | Fixed. Only the offers are needed to price a buy. With a 30c offer and no bids, the cost is 30c |
| EXE-03 | Book and quoted price are from the same moment | `executionCost.js:28-37` | TESTED BUT NOT PROVED | Fixed. A price more than 1c above the best offer is no longer filled below that price. The sizer shows no bet while the book is loading, missing, more than 60 seconds old, or more than 1c away from the price, and asks for a reload |
| EXE-04 | The price is a number | `executionCost.js:39-46` | TESTED BUT NOT PROVED | Fixed. No price gives no cost |
| EXE-05 | Cost never falls with order size or beats the best offer | `SpreadFrictionEngine.js:67-177` | TESTED BUT NOT PROVED | 3,000 random books × 6 sizes × 2 sides |
| EXE-06 | Every dollar is spent or reported unfilled | `SpreadFrictionEngine.js:86-122` | TESTED BUT NOT PROVED | 3,000 random books |
| EXE-07 | NO on the YES book costs the same as on the mirrored NO book | `executionCost.js:31` | TESTED BUT NOT PROVED | 3,000 random books |
| SPR-01 | "Within 5c" treats levels exactly 5c away alike | `SpreadFrictionEngine.js:198,202` | TESTED BUT NOT PROVED | Fixed. The band has a tolerance for floating point |
| SPR-02 | Book prices are between 0 and 1 | `SpreadFrictionEngine.js:26-33` | TESTED BUT NOT PROVED | Fixed. Levels at or outside 0 and 1 are left out |
| SPR-03 | Best bid is below best ask | `SpreadFrictionEngine.js:53,231-238` | TESTED BUT NOT PROVED | Fixed. A crossed book has no spread, so no costs are shown |
| SPR-04 | A base rate edge is shown on the side it favours | `SpreadFrictionEngine.js:302` | REMOVED | Removed with the edge survival list. Was BROKEN: Gaps under 3c are typed `FAIR` and always shown as a YES edge, priced as YES |
| YLD-01 | A favourite's yield is finite and positive, and falls with price and with time | `yieldUtils.js:28-37` | REMOVED | Removed with the annualized yield. Was PROVED: Enumerated 200 ticks from 80c × 7 fee schedules × 365 whole days |
| YLD-02 | Days to resolution do not depend on the local time zone | `yieldUtils.js:40-44` | TESTED BUT NOT PROVED | Fixed. The yield is gone. The test now checks the days left, in 4 time zones |
| EXC-01 | A stored execution style is `maker` or `taker` | `ExecutionContext.jsx:15-21` | REMOVED | Removed with the maker/taker switch. Was TESTED BUT NOT PROVED: Unknown values fall back to taker |
| FEE-06 | The fee table and formula match what Polymarket charges today | `feeCalculator.js:49-65` | COULD NOT TEST | Needs the live fee schedule. Existing tests pin the documented examples only |

### Module 3: portfolio

Tests: `03-portfolio.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| POR-01 | The correlation of two exclusive outcomes is in [−1, 1] and flips sign with the side | `PortfolioEngine.js:874-878` | REMOVED | Removed with correlations, clusters and concentration. Was PROVED: Enumerated all 999 × 999 pairs of 0.001 ticks |
| POR-02 | Value is size × price, P&L is value − cost | `PortfolioEngine.js:238-251,267-287` | TESTED BUT NOT PROVED | 5,000 random positions, wallet and manual |
| POR-03 | Clusters partition the positions, conserve value, and use the same correlation as the pair function | `PortfolioEngine.js:456-470,644-775` | REMOVED | Removed with correlations, clusters and concentration. Was TESTED BUT NOT PROVED: 200 random portfolios of up to 25 positions |
| POR-04 | Every holding's token ID is one of its market's two tokens | `PortfolioEngine.js:126-129` | TESTED BUT NOT PROVED | Fixed. A token that is neither of the two leaves the side unknown. The holding then has no price, and counts $1 a share toward the limit on both sides |
| POR-05 | Entity names match whole words | `PortfolioEngine.js:291-305` | REMOVED | Removed with correlations, clusters and concentration. Was BROKEN: "virus" gives `us`, "Indiana" gives `india`, "metal" gives `meta`, "under" gives `un`, "Who" gives the WHO |
| POR-06 | Markets with nothing in common are uncorrelated | `PortfolioEngine.js:291-305,460` | REMOVED | Removed with correlations, clusters and concentration. Was BROKEN: "Who will win the Indiana primary?" and "Whole Foods strike before August?" score 0.5, enough to cluster them |
| POR-07 | A portfolio with positions has a value above zero | `PortfolioEngine.js:786-792` | REMOVED | Removed with correlations, clusters and concentration. Was BROKEN: If every position is worth $0 the dashboard says "No Positions" |
| POR-08 | Fetches finish in the order they start | `usePortfolio.js:62-84` | TESTED BUT NOT PROVED | Fixed with POR-11. A reply for a wallet that is no longer connected is ignored |
| POR-09 | No fetch is in flight when the wallet disconnects | `usePortfolio.js:54-59,62-84` | TESTED BUT NOT PROVED | Fixed with POR-11, the same way as POR-08 |
| POR-10 | The cached positions belong to the connected wallet | `usePortfolio.js:87-94`, `PortfolioEngine.js:1221-1244` | TESTED BUT NOT PROVED | Fixed with POR-11. The cache stores the wallet address and is used only for that wallet |
| POR-11 | A failed refresh does not change what you hold | `usePortfolio.js:68-70,78-80` | TESTED BUT NOT PROVED | Fixed. The last known positions stay. The sizer shows no bet and says why until a refresh succeeds |
| POR-12 | A partly fetched portfolio is reported | `PortfolioEngine.js:54-57`, `usePortfolio.js:68-76` | TESTED BUT NOT PROVED | Fixed with POR-11. The error is shown and the sizer shows no bet until the whole portfolio loads |
| POR-13 | Every wallet position's market is in the loaded catalog | `usePortfolio.js:188` | TESTED BUT NOT PROVED | Fixed with POR-11. The holding is kept, at its settlement value once resolved, or else at the price in the wallet reply. With no price at all it shows "price unavailable" and counts $1 a share toward the exposure limit only |
| POR-14 | A holding is in the wallet or entered by hand, not both | `usePortfolio.js:185-189` | TESTED BUT NOT PROVED | Fixed. The wallet's count is used. The one entered by hand is listed as already counted, and can be removed |
| POR-15 | Adding a position keeps those added in another tab | `PortfolioEngine.js:1203-1208` | TESTED BUT NOT PROVED | Storage is re-read before each add |
| POR-16 | Stored manual positions are readable when a new one is added | `PortfolioEngine.js:1195-1208` | TESTED BUT NOT PROVED | Fixed. Unreadable text is copied to its own key first |
| POR-17 | Stored manual positions are an array | `PortfolioEngine.js:1197`, `usePortfolio.js:37` | TESTED BUT NOT PROVED | Fixed. Anything that is not a list reads as no positions, and is copied before the next save |
| POR-18 | Storage has room for another position | `PortfolioEngine.js:1206` | TESTED BUT NOT PROVED | Fixed. The form says that the position was not saved |
| POR-19 | The list has not changed since the index was read | `PortfolioEngine.js:1210-1215` | TESTED BUT NOT PROVED | Fixed. A position is removed by what it is, not by its place in the list |
| POR-20 | An alert's text is stable, so it identifies the alert | `usePortfolio.js:244-252`, `PortfolioEngine.js:1128-1139` | REMOVED | Removed with portfolio alerts and signals. Was BROKEN: The text contains the live P&L, so a 1c move brings back a dismissed alert |
| POR-21 | The dismissed-alert list stays small | `PortfolioEngine.js:1256-1260` | REMOVED | Removed with portfolio alerts and signals. Was BROKEN: It never shrinks: 2,000 dismissals left 2,000 stored entries |
| POR-22 | The table's row order matches the order of `positionSignals` | `PortfolioDashboard.jsx:228,275-279` | REMOVED | Removed with portfolio alerts and signals. Was BROKEN: Rows are sorted and signals are not. "Time decay is working against this position" appears under a different position |
| POR-23 | A mistaken manual entry can be corrected | `usePortfolio.js:117`, `PortfolioDashboard.jsx` | TESTED BUT NOT PROVED | Fixed. Each position entered by hand has a Remove button |
| POR-24 | Positions arrive grouped by cluster | `CorrelationMatrix.jsx:49-57` | REMOVED | Removed with correlations, clusters and concentration. Was BROKEN: They arrive in holding order, so cluster borders are drawn in the wrong places |
| POR-25 | The form's suggested entry price equals the market price | `MarketRow.jsx:134-148` | TESTED BUT NOT PROVED | 101 prices on both sides, all on 0.001 ticks |
| POR-26 | No price is finer than 0.1c | `MarketRow.jsx:135` | TESTED BUT NOT PROVED | Fixed. The form keeps as many decimals as the price has |
| POR-27 | The user enters a share count | `MarketRow.jsx:146` | TESTED BUT NOT PROVED | Fixed. The form asks for a share count above 0 |
| POR-28 | Field names in `/v2/positions` match `normalizePosition` | `dataApi.js:53-63`, `PortfolioEngine.js:72-88` | COULD NOT TEST | Needs the live Data API, which this audit must not call |

### Module 4: market processing

Tests: `04-market.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| PRO-01 | YES and NO corrections mirror each other | `FLBEngine.js:17-44` | PROVED | Enumerated 999 ticks × 1 to 40 conditions |
| PRO-02 | A higher price never gets a lower adjusted probability | `FLBEngine.js:17-44` | PROVED | Enumerated 999 ticks, for single-condition markets |
| PRO-03 | Each "and" in the rules is a separate condition | `ResolutionAnalyzer.js:77-81,129-147` | REMOVED | Removed with the condition count. Was TESTED BUT NOT PROVED: Fixed. "And" counts only in sentences that state a requirement ("must", "requires", "only if" and similar). "Both", "as well as" and similar phrases still count as 3 conditions. The count is a label and feeds no estimate (PRO-04) |
| PRO-04 | The sizer's bet depends on your estimate and the market, not on how the rules are worded | `KellyCalculator.jsx` | TESTED BUT NOT PROVED | Fixed. There is no default bet any more. Six entered estimates give the same bets for two wordings of the same rules |
| PRO-05 | A normal market can reach the 3-point "bias opportunity" level | `FLBEngine.js:4-11,108` | BROKEN | The curve peaks at 2.8 points. Nothing in the app reads the level any more: the correction is kept for research only |
| PRO-06 | Odd or missing fields do not crash processing, and prices are finite or null | `processMarket.js:166-366` | TESTED BUT NOT PROVED | 3,000 markets with random damage |
| PRO-07 | Volume is a readable number | `processMarket.js:207-208` | TESTED BUT NOT PROVED | Fixed. Unreadable volume is unknown and shown as a dash |
| PRO-08 | Prices are between 0 and 1 | `processMarket.js:189-190` | TESTED BUT NOT PROVED | Fixed. A price outside 0 to 1 is unknown |
| PRO-09 | The first outcome is "Yes" | `processMarket.js:189-190` | TESTED BUT NOT PROVED | Fixed. `outcomes` is read, and the prices follow it |
| PRO-10 | `outcomePrices` is JSON text | `processMarket.js:176` | TESTED BUT NOT PROVED | Fixed. A list is accepted as well as JSON text |
| PRO-11 | A market without quotes has no spread | `processMarket.js:218-225,399-408` | TESTED BUT NOT PROVED | Fixed. Without a best bid and a best offer there is no spread. It is not guessed from the two prices any more |
| PRO-12 | End dates are in the future | `processMarket.js:196` | TESTED BUT NOT PROVED | Fixed. It says "passed" |
| PRO-13 | `daysLeft` is read soon after it is computed | `processMarket.js:195-196` | TESTED BUT NOT PROVED | Fixed. It is calculated when it is shown |
| PRO-14 | The viewer's time zone does not change the end date | `processMarket.js:326` | TESTED BUT NOT PROVED | Fixed. The date is shown in UTC and says so |
| PRO-15 | Tag names are not JavaScript object keys | `processMarket.js:143` | TESTED BUT NOT PROVED | Fixed. Tag names are looked up safely |
| PRO-16 | At most one of an event's tags sets a fee | `processMarket.js:137-146` | TESTED BUT NOT PROVED | Fixed. Tags no longer set a fee. It comes from the market's own schedule, or is unknown |
| PRO-17 | Category keywords match whole words | `processMarket.js:28-48` | REMOVED | Removed with categories guessed from the title. Was BROKEN: "conflict" is Sports (`nfl`), "Hegseth" is Crypto (`eth`), "Coinbase" is Sports (`nba`), "Apollo" is Politics (`poll`) |
| PRO-18 | The inferred category is right enough to choose a fee | `processMarket.js:88-97,258` | TESTED BUT NOT PROVED | Fixed. The category no longer sets a fee |
| PRO-19 | The two category classifiers agree | `processMarket.js:28-38`, `categoryPatterns.js:7-17` | REMOVED | Removed with categories guessed from the title. Was BROKEN: 3 of 5 sample questions differ |
| PRO-20 | Volumes are whole dollars | `scoringConfig.js:15-20` | REMOVED | Removed with the edge score. Was BROKEN: $5,000,000.50 falls between two bands and loses 15 points or more |
| PRO-21 | Day bands cover every value as documented | `scoringConfig.js:35-43` | REMOVED | Removed with the edge score. Was PROVED: Enumerated 0 to 4,000 days |
| PRO-22 | The edge score is between 0 and 100 | `processMarket.js:463` | REMOVED | Removed with the edge score. Was BROKEN: Only the top is capped. A thin favourite with no end date scores −5 |
| PRO-23 | An unchanged base rate means an unchanged gap | `processMarket.js:478-481` | REMOVED | Removed with base rates. Was BROKEN: After a move from 50c to 90c the gap still reads 20c instead of 60c |
| PRO-24 | Changing `engineConfig.js` changes the engines | `engineConfig.js` | TESTED BUT NOT PROVED | Fixed. The constants nothing read are gone; the rest are imported |

### Module 5: HTTP and input parsing

Tests: `05-http.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| API-01 | A crawl returns each listed market once | `api.js:82-179` | TESTED BUT NOT PROVED | 730 simulated events over 5 bands, with an unchanging catalog |
| API-02 | A crawl marked complete holds the whole catalog | `api.js:151-156` | BROKEN | An event whose volume crosses a band edge mid-crawl is missed by both bands, and the crawl still says complete |
| API-03 | An HTTP 200 reply has an events list | `api.js:117,129` | TESTED BUT NOT PROVED | Fixed. A reply without an events list makes the crawl incomplete |
| API-04 | Every page returns a new cursor | `api.js:84-130` | TESTED BUT NOT PROVED | Fixed. A repeated cursor that brings nothing new ends that band |
| API-05 | All markets fit the schema | `schemas.js:85-92` | TESTED BUT NOT PROVED | Fixed. Each market is checked by itself |
| API-06 | API paths reach the API, not the app's own page | `api.js:108-115` | TESTED BUT NOT PROVED | HTML replies give an empty catalog marked incomplete, with no exception |
| API-07 | Text search finds the market a link names | `api.js:331-342` | TESTED BUT NOT PROVED | Fixed. Only a market with exactly that slug counts |
| API-08 | Trailing numbers in a slug carry no meaning | `api.js:308-318`, `detectMarketLink.js:93-104` | TESTED BUT NOT PROVED | Fixed. Dropped numbers are accepted only when no other market with those words has different ones |
| API-09 | The market returned is the market requested | `api.js:266-271` | TESTED BUT NOT PROVED | Fixed. The ID is compared |
| API-10 | Market IDs are plain digits | `api.js:268` | TESTED BUT NOT PROVED | Fixed. It is encoded |
| API-11 | A null result means "not found" | `api.js:269-275` | TESTED BUT NOT PROVED | Fixed. "Rate limited" and "no connection" are told apart from "not found" |
| API-12 | An abort means the user cancelled | `api.js:398-400` | TESTED BUT NOT PROVED | Fixed. The second ID type is tried after a timeout |
| API-13 | A failed later page keeps the earlier pages | `dataApi.js:86-89,127` | TESTED BUT NOT PROVED | Fixed. The pages already read are kept, and the reply is marked incomplete |
| API-14 | A row appears on one page only | `dataApi.js:130` | TESTED BUT NOT PROVED | Fixed. A repeated row is counted once |
| API-15 | Price history arrives oldest first | `api.js:247-253` | TESTED BUT NOT PROVED | Fixed. It is sorted by time |
| API-16 | A rate limit pauses background requests, and the longer pause wins | `dataApi.js:26-39` | TESTED BUT NOT PROVED | 429 then 403, both orders of time checked with a simulated clock |
| API-17 | Finished requests leave no timers | `fetchUtils.js:10-31` | BROKEN | 50 finished requests leave 50 timers running for up to 10 s each |
| API-18 | Finished requests leave no listeners | `fetchUtils.js:20-23` | BROKEN | One listener per request stays on the caller's signal for as long as that signal lives |
| API-19 | A 4 to 8 digit search is a market ID | `detectMarketLink.js:67-69` | TESTED BUT NOT PROVED | Fixed. A year is searched for as text. Other numbers of 4 to 8 digits are still taken as a market ID |
| API-20 | Digits are classified by their length alone | `detectMarketLink.js:67-79` | PROVED | Enumerated lengths 1 to 80 for repeated digits 1 to 9 |
| API-21 | Market IDs have at most 8 digits | `detectMarketLink.js:67` | BROKEN | 9 digits match neither ID type |
| API-22 | The event slug is enough to identify a linked market | `detectMarketLink.js:37-43` | TESTED BUT NOT PROVED | Fixed. The market's own segment of the link is used |
| API-23 | Each API path has a matching proxy | `apiConfig.js:5-7`, `vite.config.js:8-29` | TESTED BUT NOT PROVED | All three paths, for dev and preview |

### Module 6: live prices and refresh

Tests: `06-live.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| LIV-01 | A live price lies between bid and ask, YES + NO = 1, and there is one only when the two are at most 10c apart | `WebSocketPriceStream.js:334-345`, `RefreshManager.js:584-609` | PROVED | Enumerated all 499,500 pairs bid ≤ ask on 0.001 ticks |
| LIV-02 | The midpoint of any two-sided book is a fair price | `WebSocketPriceStream.js:334-345` | TESTED BUT NOT PROVED | Fixed. When the bid and offer are more than 10c apart, or one is missing, there is no price: `yesPrice` and `noPrice` are null. The last trade, or the range of the offers, is shown and labelled as such, and nothing is calculated from it |
| LIV-03 | Quotes arrive in time order | `PriceUpdateBatcher.js:32-34` | TESTED BUT NOT PROVED | Fixed. An older quote is ignored |
| LIV-04 | The batcher keeps the latest quote per token and loses none | `PriceUpdateBatcher.js:15-46` | TESTED BUT NOT PROVED | 500 random runs |
| LIV-05 | Polled prices are numbers | `RefreshManager.js:364-372`, `pendingPrices.js:6-14` | TESTED BUT NOT PROVED | Fixed. Unreadable text changes nothing |
| LIV-06 | Every polled market has a price list | `RefreshManager.js:365-367` | TESTED BUT NOT PROVED | Fixed. That market is skipped; the others are updated |
| LIV-07 | Every loaded market has a live price | `WebSocketPriceStream.js:31,143-146` | BROKEN | Subscriptions stop at 10,000 tokens (5,000 markets). Markets on screen, the open one and those you hold are always live (`onScreenMarketsLive.test.js`). The rest wait for the 10-minute refresh, which the header's tooltip says. It affects the screen in one way: sorting and filtering by price uses prices up to 10 minutes old for them |
| LIV-08 | Nothing important arrives while the tab is hidden | `WebSocketPriceStream.js:178-200,280` | TESTED BUT NOT PROVED | Fixed. On return the prices are asked for again |
| LIV-09 | Markets do not resolve while the tab is hidden | `WebSocketPriceStream.js:280,300-302` | TESTED BUT NOT PROVED | Fixed. A settlement is applied even while the tab is hidden |
| LIV-10 | A dead connection is noticed within 20 s | `WebSocketPriceStream.js:25-26,359-375` | TESTED BUT NOT PROVED | Fixed. The timeout now runs from the first unanswered ping, and the app no longer waits for a dead server to confirm the close (Chromium waits another 60 s for that). Confirmed in real Chromium: reported at 20 s, reconnected at 21 s |
| LIV-11 | A connection that opens is a working one | `WebSocketPriceStream.js:80-82,388-406` | TESTED BUT NOT PROVED | Fixed. Attempts are reset only by a message, so the app falls back to polling |
| LIV-12 | Repeated failures to connect lead to polling | `WebSocketPriceStream.js:388-394` | TESTED BUT NOT PROVED | Error status after 10 retries |
| LIV-13 | Subscriptions are not changed while they are being sent | `WebSocketPriceStream.js:163-175,227-259` | TESTED BUT NOT PROVED | Fixed. Each part of a subscription leaves out what was removed meanwhile |
| LIV-14 | Prices from a full refresh are newer than the live ones | `RefreshManager.js:513-553` | TESTED BUT NOT PROVED | Fixed. The latest live price of each market is kept while the stream is connected and the tab visible, and put back after a full refresh or the Refresh button. The 80c stays |
| LIV-15 | No market resolves during a full refresh | `RefreshManager.js:269,274-293,553` | TESTED BUT NOT PROVED | Fixed. Settled markets stay settled |
| LIV-16 | No market is discovered during a full refresh | `RefreshManager.js:534-553` | TESTED BUT NOT PROVED | Fixed. It stays |
| LIV-17 | If no price changed, nothing changed | `RefreshManager.js:538,564-566,684-717` | TESTED BUT NOT PROVED | Fixed. Any changed field is applied |
| LIV-18 | A complete crawl is never empty | `RefreshManager.js:535,652-656` | TESTED BUT NOT PROVED | Fixed. An empty list never replaces the catalog |
| LIV-19 | A new load changes the market count by more than 10 | `useAutoRefresh.js:137-149` | TESTED BUT NOT PROVED | Fixed. Subscriptions follow the IDs, not the count |
| LIV-20 | Every resolution names a winner | `WebSocketPriceStream.js:347-355` | TESTED BUT NOT PROVED | Fixed. The market is marked closed. Its price stays the last one known |
| LIV-21 | A market shows the current price once it is subscribed | `WebSocketPriceStream.js:28-30,331-342` | TESTED BUT NOT PROVED | Added after a check on live data. The order book that Polymarket sends for each subscribed market was ignored, so a quiet market kept the market list's older price until its next quote, after a reconnect too (64.5c while Polymarket had 63.5c). It now sets the price. All 10,000 tokens are requested in 7 seconds (it was 20) |

### Module 7: rate limiting

Tests: `07-rateLimit.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| RAT-01 | A second 429 or 403 never shortens a pause, and a 403 restarts it at 5 minutes | `ApiHealthManager.js:55-88` | PROVED | Enumerated all 4 orders of 429 and 403, at every whole second of the first pause (720 cases) |
| RAT-02 | No new 429 arrives during a pause | `ApiHealthManager.js:63` | BROKEN | A 429 at second 59 is ignored, so requests resume 1 s later |
| RAT-03 | The recovery time shown is the time left | `ApiHealthManager.js:47-49`, `ResultsTable.jsx:410` | TESTED BUT NOT PROVED | Fixed. It counts down |
| RAT-04 | Listeners never throw | `ApiHealthManager.js:73-85` | TESTED BUT NOT PROVED | Fixed. The timer is set first, and a listener that throws does not stop the others |
| RAT-05 | Gamma and the CLOB share one rate limit | `RefreshManager.js:450-453,613-618` | BROKEN | A 429 from Gamma pauses order books, which come from another server |
| RAT-06 | Slots granted never exceed the limit, and all are returned | `ApiHealthManager.js:149-208` | TESTED BUT NOT PROVED | 200 random runs, with double releases |
| RAT-07 | The limit is not hit while a request waits for a slot | `batchFetchUtils.js:116-123` | BROKEN | The pause is checked before the wait only, so the waiting request still goes out |
| RAT-08 | All order book requests go through the slots | `useFetchWithCache.js:80-90`, `MarketDetailPanel.jsx:108` | BROKEN | The detail panel takes no slot, so its requests are not limited |
| RAT-09 | Recovery returns to the previous limit | `ApiHealthManager.js:129-138` | BROKEN | It climbs to 12 parallel requests, above the 8 that caused the limit |
| RAT-10 | Backoff stays between 1 and 8 and returns to 1 | `ApiHealthManager.js:271-294` | PROVED | Enumerated both events from all 4 reachable values |

### Module 8: catalog state and workers

Tests: `08-catalog.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| CAT-01 | Splitting work between workers keeps every market once, in order | `workerManager.js:67-72` | TESTED BUT NOT PROVED | Every catalog size from 1 to 3,000 with 1 to 8 workers |
| CAT-02 | A processed market survives the copy from worker to page | `analysisWorker.js:9-10` | TESTED BUT NOT PROVED | 300 random markets |
| CAT-03 | `processMarket` never throws | `workerManager.js:106-113`, `processMarket.js:232` | TESTED BUT NOT PROVED | Fixed. A market that cannot be read is left out; the rest load |
| CAT-04 | A refresh that returns markets returned all of them | `useMarkets.js:73-77,119-130`, `api.js:182-184` | TESTED BUT NOT PROVED | Fixed. A refresh that is not complete removes nothing |
| CAT-05 | A refresh that fails entirely keeps the current markets | `useMarkets.js:89-94` | TESTED BUT NOT PROVED | Simulated HTTP 500 on every page |
| CAT-06 | An empty result is worth retrying at once | `useMarkets.js:70-87` | TESTED BUT NOT PROVED | Fixed. After a 429 there is a pause instead of a repeat |
| CAT-07 | When refreshes overlap, only the newest is shown | `useMarkets.js:35-37,96-117` | TESTED BUT NOT PROVED | Older reply delivered last |
| CAT-08 | The first partial match is the right market | `useDirectLookup.js:58-79` | TESTED BUT NOT PROVED | Fixed. An exact slug wins |
| CAT-09 | A slug that starts the same is the same market | `useDirectLookup.js:70-72` | TESTED BUT NOT PROVED | Fixed. Only the exact slug counts |
| CAT-10 | Every title has some Latin letters or digits | `useDirectLookup.js:74-78` | TESTED BUT NOT PROVED | Fixed. Letters of every script are kept |
| CAT-11 | One link means one market | `useDirectLookup.js:58-72`, `processMarket.js:229` | TESTED BUT NOT PROVED | Fixed. All markets of the event are put first and highlighted |

### Module 9: trades

Tests: `09-tradeFlow.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| FLO-01 | Counts and amounts add up: Yes plus No volume equals the total | `TradeFlowEngine.js:241-593` | TESTED BUT NOT PROVED | 1,000 random trade lists |
| FLO-02 | A wallet's history says which trades won | `TradeFlowEngine.js:196-209` | REMOVED | Removed with win rates and "relevant experts". Was BROKEN: Naming an outcome is taken to mean the market has resolved, and nothing says who won. Every trader with 3 or more matching trades shows "0% win rate", and the "relevant expert" label can never appear |
| FLO-03 | Holders without an outcome index hold Yes | `TradeFlowEngine.js:613-615` | TESTED BUT NOT PROVED | Fixed. The group's token says which side it is |
| FLO-04 | Every trade has a wallet address | `TradeFlowEngine.js:269,364-387` | TESTED BUT NOT PROVED | Fixed. A trade without an address counts as a trade, not as a wallet |
| FLO-05 | The newest 200 trades are from the last 24 hours | `TradeFlowEngine.js:263-265,537`, `TradeFlowPanel.jsx:256-265` | TESTED BUT NOT PROVED | Fixed. Only trades of the last 24 hours are counted. If there are none, it says so |
| FLO-06 | A cached analysis is a full one | `batchFetchUtils.js:216-220,286-288`, `TradeFlowPanel.jsx:51-57` | TESTED BUT NOT PROVED | Fixed. A stored result says whether holders were asked for; if not, the panel asks |
| FLO-07 | The panel is never reused for another market | `TradeFlowPanel.jsx:76,154,175-179` | TESTED BUT NOT PROVED | Fixed. A late reply for another market is dropped |
| FLO-08 | `size` is in dollars | `TradeFlowPanel.jsx:102-105` | REMOVED | Removed with win rates and "relevant experts". Was BROKEN: It is in shares, so a $10 trade of 1,000 shares passes the $1,000 filter and costs an extra request |
| FLO-09 | 100 leaderboard traders are loaded | `TradeFlowEngine.js:88`, `TradeFlowPanel.jsx:399` | TESTED BUT NOT PROVED | Fixed. The text uses the number that is asked for, 50 |
| FLO-10 | Saved wallet histories stay small | `TradeFlowEngine.js:111-135` | REMOVED | Removed with win rates and "relevant experts". Was TESTED BUT NOT PROVED: Fixed. Histories over 24 hours old are deleted when the app starts and before each save, and at most the 20 newest are kept: about 1.5 MB of the 5 MB. They are only a cache: deleted ones downloaded again from Polymarket came back identical. No other saved data is touched |
| FLO-11 | The flow cache holds 500 markets for 5 minutes, least recently used out first | `TradeFlowEngine.js:718-762` | TESTED BUT NOT PROVED | One run at the limit |
| FLO-12 | A failed request is not mistaken for "no trades" | `TradeFlowEngine.js:40-58` | TESTED BUT NOT PROVED | HTTP 500 compared with an empty list |

### Module 10: analysis engines and cards (removed)

Its tests, `10-analysis.test.js`, went with it.

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| ANA-01 | Time passing never raises the Yes price | `ThetaEngine.js:69-140` | REMOVED | Removed with time decay (theta). Was TESTED BUT NOT PROVED: All 0.001 ticks from 0.02 to 0.95, 3 structures, 67 horizons up to 400 days |
| ANA-02 | The projection starts at today's price | `ThetaEngine.js:20-22,174-183` | REMOVED | Removed with time decay (theta). Was BROKEN: The daily chance is capped at 50%, so a 60c market with 1 day left is projected at 50c today |
| ANA-03 | Weekly decay is 7 times daily decay | `ThetaEngine.js:134-135`, `ThetaCard.jsx:274` | REMOVED | Removed with time decay (theta). Was BROKEN: With 2 days left, a 50c market shows weekly decay of 145c |
| ANA-04 | "Cumulative" markets gain value over time | `ThetaCard.jsx:36-41`, `ThetaEngine.js:90-100` | REMOVED | Removed with time decay (theta). Was BROKEN: The badge says "Yes Builds" while the engine and the figures say Yes decays |
| ANA-05 | The decay figure and the chart use the same rate | `ThetaEngine.js:107-109,174` | REMOVED | Removed with time decay (theta). Was BROKEN: The 0.85 correction for daily-close markets is applied to the figure only: 3.4c against 3.6c a day |
| ANA-06 | "All" is at most the least likely part, "any" at least the likeliest | `ConjunctionEngine.js:276-298` | REMOVED | Removed with the conjunction calculator. Was TESTED BUT NOT PROVED: 20,000 random cases |
| ANA-07 | Needing more conditions is never likelier | `ConjunctionEngine.js:320` | REMOVED | Removed with the conjunction calculator. Was BROKEN: With correlation at 100% and chances of 10%, 50% and 90%, "1 of 3" gives 10% but "3 of 3" gives 90% |
| ANA-08 | The "fair" chance per condition reproduces the market price | `ConjunctionEngine.js:460-468`, `ConjunctionCard.jsx:264-269` | REMOVED | Removed with the conjunction calculator. Was BROKEN: For a two-step sequence at 50c, the chance shown leads to 36%, not 50% |
| ANA-09 | The sensitivity table follows the correlation slider | `ConjunctionCard.jsx:278,283`, `ConjunctionEngine.js:470` | REMOVED | Removed with the conjunction calculator. Was BROKEN: The heading changes to the new value, the numbers stay at 0.3 |
| ANA-10 | A market has only a few conditions | `ConjunctionEngine.js:79-83,156-171`, `ConjunctionCard.jsx:123` | REMOVED | Removed with the conjunction calculator. Was BROKEN: "218 of 435 House seats" gives 435 conditions, each with its own slider |
| ANA-11 | Durations in the rules are days, weeks or months | `ResolutionAnalyzer.js:236-241,445-447,587-589` | REMOVED | Removed with the reading of the rules (strictness, structure, deadline). Was BROKEN: "24 consecutive hours" is treated as 24 days, which raises strictness and warns that Yes may be overpriced |
| ANA-12 | The first date in the text is the deadline | `ResolutionAnalyzer.js:344-360,396` | REMOVED | Removed with the reading of the rules (strictness, structure, deadline). Was BROKEN: "Between January 1 and December 31, 2027" shows January 1 as the deadline |
| ANA-13 | Any length of time is a period the event must last | `ResolutionAnalyzer.js:41-48,163-175` | REMOVED | Removed with the reading of the rules (strictness, structure, deadline). Was BROKEN: "Results are expected within 2 weeks" makes it a 14-day continuous market |
| ANA-14 | The strictness score is between 0 and 100 | `ResolutionAnalyzer.js:217-293` | REMOVED | Removed with the reading of the rules (strictness, structure, deadline). Was TESTED BUT NOT PROVED: 20,000 random rule sets |
| ANA-15 | 20 resolved markets mean the download worked | `BaseRateEngine.js:194-198` | REMOVED | Removed with base rates. Was BROKEN: A download cut short by a rate limit at 100 of 5,000 is kept for 24 hours. The comment says this must not happen |
| ANA-16 | A closed market has a settled price | `BaseRateEngine.js:274-280` | REMOVED | Removed with base rates. Was BROKEN: Prices of `["0","0"]` count as "No" |
| ANA-17 | A base rate is between 0 and 1, and the gap is price minus rate | `BaseRateEngine.js:286-380` | REMOVED | Removed with base rates. Was TESTED BUT NOT PROVED: 2,000 random histories |
| ANA-18 | More volume never means more expected edge | `VolumeEfficiencyEngine.js:27-68,113-196` | REMOVED | Removed with volume efficiency. Was TESTED BUT NOT PROVED: $1 to $1bn in steps of about 1.2%, and every tick at 37 volumes |
| ANA-19 | The confidence on the base rate card is the base rate's own | `BaseRateEngine.js` | REMOVED | Removed with base rates. Was PROVED: Enumerated all 27 combinations of suggestion, confidence and price-correction side. The correction no longer raises or lowers it |

### Module 11: batch fetching and caches

Tests: `11-caches.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| CAC-01 | A failing market does not hold up the ones after it | `batchFetchUtils.js:30,258-260` | TESTED BUT NOT PROVED | Fixed. Those that fail give way to the next ones |
| CAC-02 | A request slot is always given back | `batchFetchUtils.js:114-139` | TESTED BUT NOT PROVED | 5,000 random batches with failures, cancellations and rate limits |
| CAC-03 | A finished download is used | `batchFetchUtils.js:124` | BROKEN | If the user scrolls while a book is loading, the book is thrown away and requested again later |
| CAC-04 | The spread in the table is recent | `batchFetchUtils.js:31-32,49-51` | TESTED BUT NOT PROVED | Fixed. A spread is looked up again after its lifetime |
| CAC-05 | Moving off a row cancels its prefetch | `hoverPrefetchUtils.js:84,100-105` | BROKEN | The book request is not given the cancel signal. It runs on and holds its slot |
| CAC-06 | The same book is not downloaded twice at once | `useFetchWithCache.js:61-90` | BROKEN | Opening a row while its hover prefetch is running sends a second request |
| CAC-07 | Expired panel data is removed | `useFetchWithCache.js:9-20` | BROKEN | It is removed only when the same key is read again, so memory grows with every market opened or hovered |
| CAC-08 | Nothing is served after its lifetime | `useFetchWithCache.js:14` | TESTED BUT NOT PROVED | Checked 1 ms either side of the limit for 4 lifetimes |
| CAC-09 | Each timeframe has its own cache key | `detailPanelData.js:12-31` | PROVED | Enumerated all 6 timeframes and the book key |
| CAC-10 | No history converts to Yes prices point by point | `detailPanelData.js:38-41` | REMOVED | Removed with time decay (theta). Was TESTED BUT NOT PROVED: Every 0.001 tick; prices can be finer |
| CAC-11 | Every history point has a price | `detailPanelData.js:40` | REMOVED | Removed with time decay (theta). Was BROKEN: A point with `null` becomes a Yes price of 100% |

### Module 12: filtering, sorting and formatting

Tests: `12-filters.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| FIL-01 | Price times 100 is exact | `filterAndSort.js:62-67` | TESTED BUT NOT PROVED | Fixed. Prices are compared after rounding away floating point |
| FIL-02 | Every market has a price | `filterAndSort.js:61-68` | TESTED BUT NOT PROVED | Fixed. A market without a reliable price passes only if its whole possible range is inside the limits. Those partly inside are counted above the table, and a button shows them |
| FIL-03 | The top of a slider means "no limit" | `filterAndSort.js:60,70`, `filterDefaults.js:3,9,12` | TESTED BUT NOT PROVED | Fixed. The top of a slider means no limit, and says "+" |
| FIL-04 | Every filter in the panel does something | `FilterPanel.jsx:425-453` | REMOVED | Removed with the trade flow filters. Was BROKEN: "Flow Direction", "Leaderboard Active" and "Relevant Expert Active" are never read. Neither is "Show portfolio fit" |
| FIL-05 | Every sort option sorts | `filterAndSort.js:161-162` | REMOVED | Removed with the wallet flow sort. Was BROKEN: "Wallet Flow Imbalance" reads `_flowImbalance`, which nothing sets |
| FIL-06 | Conjunction types can be combined | `filterAndSort.js:104-110` | REMOVED | Removed with the conjunction filter. Was BROKEN: "None" overrides the other ticked types |
| FIL-07 | Sorting is right with missing values | `filterAndSort.js:130-174` | TESTED BUT NOT PROVED | All 6 options, both directions, 300 random lists each. Markets without a reliable price come last in both directions |
| FIL-08 | Lower-casing the search text does not change what it matches | `App.jsx:247`, `filterAndSort.js:41` | TESTED BUT NOT PROVED | Fixed. The search ignores case as Unicode defines it |
| FIL-09 | Any text can be searched for | `filterAndSort.js:40-42` | TESTED BUT NOT PROVED | 50,000 random strings |
| FIL-10 | A slider is always moved by mouse or touch | `DualRangeSlider.jsx:210-240,261-266` | TESTED BUT NOT PROVED | Fixed. Arrow keys change the filter |
| FIL-11 | The lower thumb stays below the upper one | `DualRangeSlider.jsx:201-221` | TESTED BUT NOT PROVED | Fixed. A thumb stops at the other one |
| FIL-12 | Leaving a box reports a change only if there was one | `DualRangeSlider.jsx:164-173` | TESTED BUT NOT PROVED | Fixed. Leaving a box without a change does nothing |
| FIL-13 | The volume box shows the volume in use | `formatters.js:48-53`, `DualRangeSlider.jsx:52-63` | TESTED BUT NOT PROVED | Fixed. The box shows the exact value in use, at all 1,001 positions |
| FIL-14 | "Reset filters" appears whenever a filter is on | `filterDefaults.js`, `FilterPanel.jsx` | TESTED BUT NOT PROVED | Fixed. The only filter without a default, "Positive edge after fees only", is gone. The test turns on every tick box and button of the panel, one at a time |
| FIL-15 | The debounced value is the last one typed | `useDebounce.js:3-12` | TESTED BUT NOT PROVED | 2,000 random runs |
| FIL-16 | Rounding does not reach the next unit | `formatters.js:6-11` | TESTED BUT NOT PROVED | Fixed. $999,990 is "$1.0M" |
| FIL-17 | A formatted volume is close to the real one | `formatters.js:6-11` | TESTED BUT NOT PROVED | Within 5% for 200,000 random amounts |

### Module 13: app shell and market views

Tests: `13-ui.test.js`

The table's rows are keyed by position, not by market (`react-window`), so a row component can be handed a different market when the table is re-sorted. UI-05 follows from that, as did UI-01 and UI-02 before they were fixed.

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| UI-01 | The "Add to Portfolio" form stays with the market it was opened for | `MarketRow.jsx:131-191,282,337-345`, `ResultsTable.jsx:429-435` | TESTED BUT NOT PROVED | Fixed. The form keeps the market whose "+" was clicked and shows its name. Alice at 80c is saved as Alice, even if Bob now has that row. The form also opened up to 1,012 px away from its "+", underneath other rows, so that none of its controls could be clicked. It now opens next to the "+", on top of the table: `addToPortfolioForm.test.js` |
| UI-02 | An open market stays in its row | `ResultsTable.jsx:200-240`, `MarketRow.jsx:266-285` | TESTED BUT NOT PROVED | Fixed. The table renders the open market's panel once, tied to the market, and the row that holds the market shows it. Side, chart range, sizer entries and cursor survive a move, also when you choose another sort, and the table scrolls along so the row stays where it was on screen: `openMarketStaysOpen.test.js` |
| UI-03 | A second pasted link opens a fresh panel | `ResultsTable.jsx:341-348` | TESTED BUT NOT PROVED | The table closes the first panel before opening the second, so its estimate is not carried over |
| UI-04 | A new filters object means the filters changed | `ResultsTable.jsx:192-198`, `DualRangeSlider.jsx:164-173` | TESTED BUT NOT PROVED | Fixed with UI-02. The open market closes only when the content of a filter changes. Clicking into a filter box and out again leaves it open |
| UI-05 | A price flash stays with its market | `usePriceFlash.js:25-48` | TESTED BUT NOT PROVED | Fixed. The flash follows the market |
| UI-06 | A row is redrawn when anything it shows changes | `MarketRow.jsx:383-413` | TESTED BUT NOT PROVED | Fixed. The row is redrawn when any value it shows changes |
| UI-07 | The last point of the price history is the newest price | `MarketDetailPanel.jsx:125-133,149-161` | TESTED BUT NOT PROVED | Fixed. The history never updates the price. Its points can be minutes old, and they are midpoints of whatever offers there were, however far apart. The panel says so beside the chart |
| UI-08 | The panel shows live prices | `MarketDetailPanel.jsx:153-161` | TESTED BUT NOT PROVED | Fixed. The panel uses the live price |
| UI-09 | No card ever fails | `App.jsx:424-434` | TESTED BUT NOT PROVED | Fixed. Each card has its own boundary |
| UI-10 | Odd data from the API does not crash the panel | `MarketDetailPanel.jsx`, all cards | TESTED BUT NOT PROVED | 1,000 random markets with missing or strange fields |
| UI-11 | The order book table shows the best prices, in any input order | `OrderBookTable.jsx:13-40` | TESTED BUT NOT PROVED | 500 random books |
| UI-12 | The search box is empty before a paste | `App.jsx:233-239` | TESTED BUT NOT PROVED | Fixed. A paste goes where the cursor is |

### Module 14: developer tooling

Tests: `14-tooling.test.js`. None of this ships to users.

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| DEV-01 | The same seed gives the same markets | `helpers/prng.js`, `helpers/fixtures.js:19-80` | TESTED BUT NOT PROVED | 20 seeds, 200 markets each |
| DEV-02 | The made-up base rates have the shape the app uses | `helpers/fixtures.js:137-158`, `processing.bench.js:49-82`, `memory.bench.js:47-60` | REMOVED | Removed with base rates. Was BROKEN: They do not, so none of 200 markets is enriched and these benchmarks time an early return |
| DEV-03 | The made-up trades have the fields the app reads | `helpers/fixtures.js:106-120`, `tradeFlow.bench.js` | TESTED BUT NOT PROVED | Fixed. They use the field the app reads |
| DEV-04 | The fixed dates in the made-up markets do not empty the list | `helpers/fixtures.js:34` | TESTED BUT NOT PROVED | Checked with the clock at January 15, 2027: expired markets count as 0 days left and stay in |
| DEV-05 | The fake server answers the requests the app makes | `fetch.bench.js:29` | BROKEN | The app no longer asks for `volume_min=100`. Running it prints "returned 0 markets in 5 calls", and the check still passes |
| DEV-06 | A baseline is saved in the repository | `helpers/compare.js:14`, `.gitignore` | BROKEN | There is none, so `npm run bench:compare` stops with an error |
| DEV-07 | Baseline values are positive | `helpers/compare.js:24-35` | BROKEN | Memory growth can be slightly negative. From -10 bytes, growth of 1 MB is reported as "FASTER" |
| DEV-08 | The rolling average covers the last 20 samples | `perfMonitor.js:35-44,76-81` | TESTED BUT NOT PROVED | 1 to 200 samples |

## Phase 3: between modules

Tests: `15-cross.test.js`. Each row sets what one module guarantees against what the next one assumes.

| ID | The sender guarantees | The receiver assumes | Where | Label | Result |
|---|---|---|---|---|---|
| X-01 | `App.jsx` changes only `yesPrice` and `noPrice` when a price moves | The sizer starts at the current price | `KellyCalculator.jsx`, `ResultsTable.jsx` | TESTED BUT NOT PROVED | Fixed. The slider follows the price in an open sizer until you enter an estimate. After a move from 85c to 70c it starts at 70%, and an entered 80% gives the bet a fresh load gives |
| X-02 | Same as X-01 | Edge score, fair-price gap, theta and fee shown in a row belong to the price in that row | `MarketRow.jsx`, `App.jsx:169-186` | TESTED BUT NOT PROVED | Fixed. Every figure in the row comes from the price in the row: after a move from 85c to 50c the row equals a freshly loaded one |
| X-03 | `App.jsx` applied price updates only to markets in the catalog | A market opened from a link gets live prices like any other | `App.jsx:196-202`, `useDirectLookup.js:117` | TESTED BUT NOT PROVED | Fixed. The markets on screen, one opened from a link included, are always subscribed, and their prices are applied to the link's market too: `onScreenMarketsLive.test.js`. On live data the app had kept 86.5c while Polymarket was at 55c |
| X-05 | The panel passes the order book of the selected side | The book is the Yes book | `MarketDetailPanel.jsx:382`, `SpreadFrictionCard.jsx:81-88` | TESTED BUT NOT PROVED | Fixed. The card is told whose book it has |
| X-06 | `spread` is the best offer minus the best bid; the price can be a last trade outside the middle | The price is the midpoint, so price plus half the spread is the best offer | `processMarket.js:219-220`, `executionCost.js:39-42` | TESTED BUT NOT PROVED | Fixed. The cost starts from the listed best offer, 60c |
| X-07 | `spread` comes from the real bid and ask when both are known | `spread` is an estimate from the overround | `processMarket.js:219-222`, `SpreadFrictionCard.jsx:45-55` | TESTED BUT NOT PROVED | Fixed. The column shows the best offer minus the best bid of the prices beside it, and nothing else |
| X-08 | A failed refresh returns an empty portfolio (POR-11) | `totalValue` is what you hold | `usePortfolio.js:68-70`, `KellyEngine.js:545-557` | TESTED BUT NOT PROVED | Fixed with POR-11. After the same HTTP 503 the sizer still allows $0 |
| X-09 | Entity names match inside other words (POR-05) | A correlation above 0.5 is real | `PortfolioEngine.js:291-305`, `KellyEngine.js:603-616` | REMOVED | Removed with correlations, clusters and concentration. Was BROKEN: A $100 bet is cut to $90 because "Indiana" and "virus" share an entity with the new market |
| X-10 | The number of loaded markets changes often | A change in that number means a new catalog | `usePortfolio.js:87-99` | TESTED BUT NOT PROVED | Fixed. The portfolio is downloaded once. New markets only match it again |
| X-11 | Validation coerces and checks fields | Processing reads the same values either way | `schemas.js:15-34,83-90`, `processMarket.js` | TESTED BUT NOT PROVED | 3,000 random markets, clock frozen |
| X-12 | The worker returns a structured clone | Nothing is lost in the copy | `analysisWorker.js:10`, `workerManager.js:151` | TESTED BUT NOT PROVED | 3,000 random markets |
| X-13 | Processing assigns a category | The filter offers every category | `processMarket.js:50`, `FilterPanel.jsx` | TESTED BUT NOT PROVED | 3,000 random markets |
| X-14 | An HTTP 200 error reply is a complete, empty crawl (API-03) | A complete crawl is the whole catalog | `api.js`, `RefreshManager.js:652-656` | TESTED BUT NOT PROVED | Fixed. Nothing is removed |
| X-15 | A lookup by ID returns whatever market the server sent (API-09) | It is the market that was asked for | `api.js:266-273`, `KellyEngine.js:976-988` | TESTED BUT NOT PROVED | Fixed. A reply for another market is refused |
| X-16 | A live price is the midpoint of any two-sided book (LIV-02) | A live price is what a holding is worth | `WebSocketPriceStream.js:334-345`, `usePortfolio.js:185-189` | TESTED BUT NOT PROVED | Fixed with LIV-02. Without a reliable price the holding has no value, and the totals say that they leave it out |
| X-17 | Order sizes are in shares | Total depth can be compared across markets | `VolumeEfficiencyCard.jsx:108-121`, `VolumeEfficiencyEngine.js:126-134` | REMOVED | Removed with volume efficiency. Was BROKEN: Two books holding $600 each get different adjustments, because one is priced at 1c and the other at 50c |
| X-18 | Past markets are filed with one category list | Open markets are looked up with the same list | `BaseRateEngine.js:231,295`, `processMarket.js:29-48` | REMOVED | Removed with base rates. Was BROKEN: 3 of 8 sample questions differ. World Cup markets are filed under Other and looked up under Sports |

Hand-offs came from a list of all 46 pairs of modules where one imports from the other, plus the
props `App` passes on. That list was read by hand, so a mismatch in one of them could have been
missed. These hand-offs were already tested in Phase 2:

| Hand-off | Tests |
|---|---|
| Fees and order book into sizing | FEE-01, FEE-02, EXE-01 to EXE-07, KEL-05 |
| Server replies into processing | PRO-07 to PRO-10, PRO-15, API-05 |
| Wording of the rules into the sizer | PRO-04 |
| Price history into the table and the sizer | UI-07, UI-08, API-15, KEL-22 |
| Full refresh into the live catalog | LIV-14 to LIV-19 |
| Live prices into rows | UI-05, UI-06 |
| Pasted links into the loaded catalog | CAT-08 to CAT-11, API-07, API-08, API-22 |
| Background fetches into the trade flow panel | FLO-06 |
| Rate limiting into every caller | RAT-05 to RAT-08, CAC-01, CAC-02 |
| Filters into the table | UI-04, FIL-12 |
| Shared browser storage | KEL-31, POR-18 |

## Phase 4: broken invariants, rechecked and ranked by damage

At the end of the audit, all 198 BROKEN tests were run again with `SHOW_BROKEN=1`. Every one failed, and each
failed on the assertion that states the invariant, not on its setup. None had to be removed.

Invariants fixed since then are no longer in the tables below. Their row in Phase 2 or 3 starts with "Fixed".

- **Order:** groups A to F, then by damage within each group. The order is a judgement.
- **Trigger:** "Yes" means ordinary use can cause it. "Unusual" needs odd server data, damaged storage or
  a rare condition. "No" means nothing in the app causes it today. "Developers" means users never see it.
- **How this was decided:** by reading the code that calls each part. Tests that render the real components (such as
  X-01, X-02, X-03, X-05 and the UI tests) show it directly; for the rest it is a reading, not a test result. How
  often the "Unusual" cases happen on the live service is unknown.
- **Intentional?** A dash means nothing in the code, comments or existing tests suggests it.

### Which of these still affect the screen

Two, and none makes a value on screen wrong without saying so:

| ID | What you can see |
|---|---|
| LIV-07 | Sorting or filtering by price can place a market wrongly. Beyond the first 5,000 markets, prices off screen are up to 10 minutes old. The header's tooltip says so, and a price is live as soon as it is on screen |
| API-02 | A market can be missing from the list until the next refresh, 10 minutes later |

The others cost requests, waiting time or memory (RAT, CAC, API-17, API-18), cannot happen today (API-21), or are
outside the app (PRO-05: research only; DEV: benchmarks).

### A. Wrong bet size, cost or holding value in ordinary use

| ID | Invariant | Trigger | How | Intentional? | Command |
|---|---|---|---|---|---|
| LIV-07 | Every loaded market has a live price | Yes | More than 5,000 markets loaded | Yes for the cap, no for showing "Live" | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-07"` |

### B. Wrong bet size, cost or holding value, only with unusual data

None left.

### C. Saved data lost or wrong

None left.

### D. Missing, stale or wrong markets

| ID | Invariant | Trigger | How | Intentional? | Command |
|---|---|---|---|---|---|
| API-02 | A crawl marked complete holds the whole catalog | Yes | An event crosses a volume band during the crawl | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-02"` |
| API-21 | Market IDs have at most 8 digits | No | Market IDs have not reached 9 digits | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-21"` |
| RAT-02 | No new 429 arrives during a pause | Yes | A second rate limit during a pause | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "RAT-02"` |
| RAT-07 | The limit is not hit while a request waits for a slot | Yes | A rate limit while requests wait | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "RAT-07"` |
| RAT-08 | All order book requests go through the slots | Yes | Open markets while the table loads | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "RAT-08"` |
| RAT-09 | Recovery returns to the previous limit | Yes | Recover from a rate limit | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "RAT-09"` |
| RAT-05 | Gamma and the CLOB share one rate limit | Yes | A rate limit from the market server | Possibly: `RefreshManager.js:345-347` describes one shared manager | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "RAT-05"` |

### E. Misleading analysis

| ID | Invariant | Trigger | How | Intentional? | Command |
|---|---|---|---|---|---|
| PRO-05 | A normal market can reach the 3-point "bias opportunity" level | No | The app no longer uses the correction | Possibly: a strict threshold | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-05"` |

### F. Display, wasted work, developer tools

| ID | Invariant | Trigger | How | Intentional? | Command |
|---|---|---|---|---|---|
| CAC-03 | A finished download is used | Yes | Scroll while books load | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAC-03"` |
| CAC-05 | Moving off a row cancels its prefetch | Yes | Move the mouse across rows | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAC-05"` |
| CAC-06 | The same book is not downloaded twice at once | Yes | Click a row soon after pointing at it | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAC-06"` |
| CAC-07 | Expired panel data is removed | Yes | A long session | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAC-07"` |
| API-17 | Finished requests leave no timers | Yes | Normal use | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-17"` |
| API-18 | Finished requests leave no listeners | Yes | Normal use | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-18"` |
| DEV-05 | The fake server answers the requests the app makes | Developers | `npm run bench` | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "DEV-05"` |
| DEV-07 | Baseline values are positive | Developers | `npm run bench:compare` | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "DEV-07"` |
| DEV-06 | A baseline is saved in the repository | Developers | Same | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "DEV-06"` |

## Totals

- Modules checked: 14 of 14. Module 10 has since been deleted
- Tests: 213 in 15 files (KEL-05 has two)

| Label | Count |
|---|---|
| PROVED | 12 |
| TESTED BUT NOT PROVED | 183 |
| BROKEN | 18 |
| COULD NOT TEST | 3 |
| **Total** | **216** |

53 more were REMOVED with the feature they were about.

Of the 18 BROKEN: 13 can be caused by ordinary use, 2 cannot be caused today and 3 affect developers only.

## Tests changed when the price correction left the app

The owner decided that the price correction in `src/FLBEngine.js` must not affect anything in the app, that the
sizer starts at the market price, and that it suggests no bet until an estimate is entered. A study of resolved
markets had found too little data to say whether the correction beats the market
(`research/default-estimate-vs-market/REPORT.md`). The owner approved changing the tests that required the correction
or a default bet. This is every existing test that was changed or removed.

"Listed" means it was in the list of 28 the owner approved. "Also found" means it turned up while making the
change and conflicts for the same reason, which the owner had approved in advance.

### An estimate is entered first; what is checked is unchanged

There is no default bet any more, so these need an estimate before a bet can be shown. Each got that one step.

| Test file | Test | |
|---|---|---|
| `kellyCalculatorHeader` | shows the bet size after limits, the same number the expanded view recommends | Listed |
| `kellyCalculatorHeader` | without a portfolio, shows the unconstrained Kelly size | Listed |
| `unpricedHoldings` | rules out a bet, by name, when it uses up the limit | Listed |
| `unpricedHoldings` | without a wallet, bets are sized as before | Listed |
| `wideQuotes` | suggests nothing while the price is marked out of date, and says why | Listed |
| `sizerOrderBook` | a price move, then a reloaded book, gives the bet a fresh load would suggest | Listed |
| `sizerOrderBook` | no bet while the book loads, when it fails, and when there is none | Listed |
| `sizerOrderBook` | no bet once the book is more than 60 seconds old, until it is reloaded | Listed |

Two more tests in `unpricedHoldings` ("is not blamed when priced holdings alone reach the limit" and "while loading,
after a failed refresh, and until one succeeds") use the same helper, so they enter an estimate too.

### The expected result changed

| Test file | Test (new name if renamed) | Before | Now | Reason | |
|---|---|---|---|---|---|
| `kellyCalculatorSizing` | in a sizer that is already open, a price move alone does not create an edge | Slider at 87.2%, then 70.5% | 85%, then 70% | It starts at the market price | Listed |
| `kellyCalculatorSizing` | changing side converts your estimate: 90% for Yes is 10% for No | 12.8%, the correction's value for No | 10% | Changing side converts the entered estimate | Listed |
| `invariants/04-market` | PRO-04 | The default bet is the same for both wordings | No default bet, and the same entered estimates give the same bets for both wordings | There is no default bet | Listed |
| `processMarket` | a "bias opportunity" from the price correction adds nothing | +15 to the edge score | 0 | The correction must not affect scores | Listed |
| `processMarket` | a "moderate edge" from the price correction adds nothing | +8 | 0 | Same | Listed |
| `processMarket` | tracks engine failures in _engineFailures | The correction fails | Theta fails | The correction no longer runs. The check is the same | Listed |
| `processMarket` | includes all expected fields | `flb` is a field | It is not in the list | Same | Listed |
| `feePipeline.integration` | feesEnabled=false produces zero fee fields and a consistent fee-free flag | Also reads the correction's copy of the flag | Reads the market's flag only | Same | Listed |
| `baseRateEngine` | a price correction that points the same way does not raise the confidence | VERY_HIGH | HIGH | The correction must not affect the base rate's confidence | Listed |
| `baseRateEngine` | a price correction that points the other way does not lower it | CONFLICTED | HIGH | Same | Listed |
| `invariants/10-analysis` | ANA-19 | Agreement with the correction raises the label, a clash changes it | The label is the base rate's own, for all 27 combinations | Same | Listed |
| `spreadFrictionEngine` | counts multiple edges correctly | 3 edges, 2 survive | 2 edges, 1 survives | The correction is not an edge | Listed |
| `filterAndSort` | there is no filter on the price correction any more | The filter keeps 1 of 3 markets | All 3 stay | The filter is gone | Listed |
| `filterAndSort` | there is no sort on the price correction any more: the order stays as it was | Sorted by the correction | The order does not change | The sort option is gone | Listed |
| `invariants/12-filters` | FIL-07 | 16 of 18 sort options | 15 of 17 | Same | Listed |
| `invariants/12-filters` | FIL-14 | BROKEN, shown with "Positive edge after fees only" | TESTED, for every tick box and button of the panel | The filter it used is gone, and with it the fault | Also found |
| `invariants/13-ui` | UI-06 | Five kinds of change, "edge after fees" one of them | The other four | That column is gone. Still BROKEN | Also found |
| `invariants/15-cross` | X-01 | The default bet after a price move is the one a fresh load gives | The slider's start, and the bet for an entered 80%, are | With no default bet the old test compared 0 with 0 | Also found |
| `filterPanel` | does not offer "FLB Opportunities Only": the price correction is for research only | The filter is off by default | The filter does not exist | The filter is gone | Also found |
| `feePipeline.integration` | filterAndSort fee sort in maker mode sorts by negated rebate | Compared the correction's copy of the rebate | Compares the rebate itself, and requires a difference | The sort no longer reads the correction. The old test would have compared 0 with 0 | Also found |
| `flbEngine` | any number of detected conditions gives the same price correction, side and edge (research only) | Read the correction from the processed market | Calculates it directly | The market no longer carries it, so the old test would have compared nothing | Also found |
| `liveTableRows` | an open sizer gets the new price, and its starting estimate follows it (X-01) | Within 5 points of 70% | Exactly 70% | It starts at the market price | Also found |

### Removed

| Test file | Test | Reason | |
|---|---|---|---|
| `spreadFrictionEngine` | FLB edge survives when raw edge > halfSpread | The correction is not an edge. One new test replaces these three: it is never listed, whatever its size, the spread or the fee | Listed |
| `spreadFrictionEngine` | FLB edge killed when raw edge < halfSpread | Same | Listed |
| `spreadFrictionEngine` | FLB edge subtracts the taker fee on top of half spread | Same. The fee is still tested on the base rate edge and on theta | Listed |
| `feePipeline.integration` | FLB result includes fee-adjusted net edges | Markets no longer carry the correction's result | Listed |
| `invariants/15-cross` | X-04 (BROKEN): a market that has just resolved is no longer listed as having an edge | The "Positive edge after fees only" filter is gone, so nothing can be listed by it | Listed |
| `feePipeline.integration` | positiveEdgeAfterFees filter removes markets with non-positive net edge | The filter is gone | Also found |

Made-up data only: the unused `flb` value was taken out of `helpers/marketFixtures.js`, `processMarket` (including
"caps at 100" and "returns 0 when all inputs are null/empty", which check the same as before) and `filterAndSort`,
and out of the benchmark's made-up markets.

One check outside this suite, `research/default-estimate-vs-market/checks/sizer.check.js`, compares the study's bet
with the sizer's default bet. It now runs only on the commit that was studied, as the report's section 7 explains.

### The replacement tests

These were written before the code and seen to fail first. The new files were not part of the audit above.

| Test file | What it covers |
|---|---|
| `correctionTable` | Nothing in the app imports the correction, and it changes no score, sort, filter, alert or card |
| `ownEstimate` | The sizer: start, no bet without an estimate, sides, fees, and when an estimate is saved |
| `estimates` | What is stored, every version kept, outcomes, and existing or damaged data left alone |
| `estimateScoring` | Squared errors, groups and the interval |
| `estimatesPage` | The page and the recording of outcomes in the running app |

## Tests changed when the app was cut to facts

The owner's rule: the app may show, filter by or sort by something only if it is a measured fact, an exact
calculation from facts or from the owner's own inputs, or a prediction that was tested against real outcomes and
worked. Everything else was deleted. No prediction in the app had passed such a test, so none is left.

The owner approved changing or removing tests that conflict only because they require something deleted, or the old
default sort. This is every existing test that was changed or removed: 1,453 tests before, 1,012 after.

### What was removed

| Deleted | Why it did not qualify |
|---|---|
| Edge score and its parts, and the default sort by it | Points for volume, price, days left, spread, time decay, volume efficiency, base rate and fees, never tested against outcomes |
| Base rates and the "narrative gap" | How often past markets of a guessed category ended Yes, read as a fair price |
| Time decay (theta), its zones and projections | A model of how prices should move |
| Volume efficiency: priority, fair zone, expected edge | Made-up limits |
| Strictness, structure, deadline and condition count from the rules, and the marked-up rules | Keyword guesses. The rules are shown as Polymarket wrote them |
| Conjunction calculator | Assumed correlations |
| Annualized yield | Assumed that the favourite wins |
| Friction score, edge survival, spread estimated from the two prices | A score, a verdict and a guess. Best bid, best offer and their difference are shown |
| Category guessed from the title, fee guessed from the category | Guesses. Polymarket's own tag and fee schedule are used; an unknown fee is a dash and gives no bet |
| Correlations, clusters, concentration, portfolio fit, alerts, position signals | Guesses about what moves together |
| Correlation penalty on the bet, robustness tiers and the half-Kelly cap, the 0.5-point minimum gap | They changed the bet by the app's own judgement. The bet now uses exactly your estimate, your fraction and your limits |
| Re-check milestones, multi-outcome calculator | Rules of thumb; an approximation known to be wrong |
| Win rates, "relevant expert", wallet imbalance, reliability, volume trend, dominance and wash trade warnings | Guesses from trades. Counts, wallets and amounts are shown |
| Skill figure and "beat the price" in the journal | Verdicts without a test. Both scores are shown with the number of bets |
| Maker mode | It changed only yields and scores |

### What is left, and why it qualifies

| Screen | Shown, filtered by or sorted by | Mark | Why it qualifies |
|---|---|---|---|
| Header | Markets loaded, live or polling, time of the last refresh | Fact | Counted or observed |
| Table | Question, Yes and No price, total and 24-hour volume, category | Fact | Sent by Polymarket. A category is Polymarket's own tag |
| Table | Days left, spread, fee | Fact | Calculated: scheduled end minus now; best offer minus best bid; Polymarket's fee formula at the price shown |
| Table | Wallets 24h | Fact | Counted from the trades, with the hours they cover |
| Table | Dot on markets you hold | Your input | Your wallet or your entries |
| Filters | Volume, Yes price, No price, days left, category, held markets, search text | Fact, your input | The same values |
| Sorting | 24-hour volume (default), total volume, days left, Yes price, No price, fee | Fact | The same values |
| Market | Price, price history and its change, scheduled end, status, rules | Fact | Sent by Polymarket. The rules are shown word for word |
| Market | Order book, best bid and offer, midpoint, dollars within 5¢, bids' share of those, fill for a chosen amount | Fact | Read or calculated from the order book |
| Market | Fee to buy and sell, cost of buying and selling again, fee at other prices | Fact | Calculated |
| Market | Trades, wallets and dollars per side, last 6 hours, largest trades, largest holders and their share of the 20 listed | Fact | Counted, with the hours or the number they are based on |
| Market | Leaderboard rank | Fact | Polymarket's ranking by all-time profit, and labelled so |
| Market | Warnings: order book out of date, very wide spread, price not confirmed, request refused | Fact | States of the data |
| Sizer | Estimate, cost per share, break-even, difference, bet size, sensitivity, scenarios, value "if your estimate is right" | Your input | Kelly's formula on your estimate, your fraction, your bankroll and limits, and the real cost |
| Portfolio | Positions, entry and current price, value, profit and loss, totals, "in profit" as n of m; sorting by value, P&L, P&L %, days left, category | Fact, your input | Polymarket's positions and your entries at current prices |
| Journal | Bets recorded, won n of m, Brier score and log loss of you and of the price, price change after 1 and 7 days, estimates against outcomes | Fact, your input | Calculated from your bets and what happened, with the number of bets beside each |
| My Estimates | Both squared errors, difference, interval, number of groups, verdict | Fact, your input | Calculated from your saved estimates, the prices saved with them and the outcomes. The interval is explained and tested in `research/my-estimates-interval/REPORT.md` |
| Header, My Estimates | Time of the last export and the reminder, whether the browser agreed to keep the data, what an import added | Fact | States of this browser |

`src/FLBEngine.js` and the fee table in `src/feeCalculator.js` stay because the study in `research/` uses them. The
app uses neither. The study's own copy of the old bet rules is in `research/default-estimate-vs-market/app.mjs`;
running it again gives the same `results.json`, byte for byte.

Nothing saved was changed. What deleted features had saved (dismissed alerts, execution style, calibration, extra
journal and settings fields) stays in the browser.

### Whole files removed with the feature they tested

| Test file | Tests | Feature |
|---|---|---|

| `thetaEngine` | 58 | Time decay (`ThetaEngine.js`) |
| `resolutionAnalyzer` | 49 | Strictness, structure and deadline read from the rules (`ResolutionAnalyzer.js`) |
| `conjunctionEngine` | 46 | The conjunction calculator (`ConjunctionEngine.js`) |
| `volumeEfficiencyEngine` | 46 | Volume efficiency, its zones and confidence (`VolumeEfficiencyEngine.js`) |
| `baseRateEngine` | 31 | Base rates and the narrative gap (`BaseRateEngine.js`) |
| `yieldUtils` | 10 | The annualized yield, which assumed that the favourite wins (`yieldUtils.js`) |
| `correlationMatrix` | 2 | The correlation matrix |
| `detailPanelData` | 2 | `toYesHistory`, used only by the time decay card |
| `invariants/10-analysis` | 19 | The invariants of the five engines above (ANA-01 to ANA-19) |

Their titles are in the repository at commit `5a4fa69`.

### Removed or replaced in files that stay

| Test file | Tests | Reason |
|---|---|---|
| `KellyEngine.fee` | 3 | The multi-outcome calculator is deleted: it treated outcomes as independent bets, and said so |
| `calibration` | 3 | The skill figure and its "small sample" label are deleted. Your score and the market's are both shown with the number of bets |
| `correctionTable` | 4 | They compared the edge score, portfolio warnings, the friction card and the maker rebate, all deleted |
| `feeCalculator` | 4 | The app no longer picks a fee by category |
| `feePipeline.integration` | 11 | The fee is only what Polymarket states for the market: no category table, no maker mode, no edge score. Four new tests replace these |
| `filterAndSort` | 17 | These filters and sort orders used deleted features. "sorts by edgeScore descending by default" was the old default sort |
| `flbEngine` | 1 | The condition count is deleted. The new version sets the count directly |
| `invariants/01-kelly` | 4 | KEL-08, KEL-10 and KEL-11 are about deleted features. KEL-01 has a new title: the fraction is bounded by your setting, not by 0.5 |
| `invariants/02-costs` | 5 | SPR-04, YLD-01 and EXC-01 are about deleted features. SPR-03 and YLD-02 have new titles: there is no "Clean" label and no yield |
| `invariants/03-portfolio` | 10 | About deleted features. POR-19 has a new title: a position is removed by what it is |
| `invariants/04-market` | 10 | PRO-03, 17, 19, 20, 21, 22 and 23 are about deleted features. PRO-07 and PRO-11 have new titles: unknown is shown as unknown. PRO-24 moved |
| `invariants/09-tradeFlow` | 4 | FLO-02, FLO-08 and FLO-10 are about deleted features. FLO-04 has a new title: there is no "single trader" warning any more |
| `invariants/11-caches` | 2 | About `toYesHistory`, used only by the time decay card |
| `invariants/12-filters` | 4 | FIL-04, 05 and 06 are about deleted filters and sort orders. FIL-07 has a new title: 6 options |
| `invariants/14-tooling` | 1 | The base rate benchmarks are deleted |
| `invariants/15-cross` | 3 | About deleted features |
| `kellyEngine` | 22 | The robustness tiers, the re-check triggers, the correlation penalty and the multi-outcome calculator are deleted. The 0.5-point minimum gap is too: a bet is suggested whenever your estimate is above the cost |
| `kellyExecution` | 3 | The fraction is exactly your setting; the robustness tiers and the half-Kelly cap are deleted |
| `marketDetailPanelPortfolio` | 2 | The Portfolio Impact card is deleted. One new test checks that it is gone |
| `portfolioEngine` | 45 | Correlations, clusters, concentration, portfolio fit and alerts are deleted |
| `processMarket` | 68 | The edge score, base rates, categories guessed from the title, the spread guessed from the two prices, and fields that nothing shows any more are deleted |
| `sizerFraction` | 5 | Same. Five new cases replace these |
| `spreadFrictionEngine` | 22 | The friction score, the edge survival list and the spread guessed from the two prices are deleted |
| `tradeFlowEngine` | 8 | The volume trend label and the trader histories behind the win rates are deleted |
| `usePortfolio` | 5 | Same |
| `walletHistoryStorage` | 2 | Trader histories are not downloaded any more. Those already saved are still cleared after 24 hours, as before |

<details><summary>Every title</summary>


`KellyEngine.fee`

- calculateMultiOutcomeKelly with fees applies the fee params of each outcome
- calculateMultiOutcomeKelly with fees sizes fee-bearing legs smaller than the same legs fee-free
- calculateMultiOutcomeKelly with fees falls back to defaultFeeParams for outcomes without their own

`calibration`

- scores skill is 0 when your estimates equal the market price
- scores skill is positive when you were closer than the market
- scores flags a small sample

`correctionTable`

- the correction table is for research only the edge score is the same whatever it says
- the correction table is for research only the edge score no longer has a fee penalty, which compared fees with the correction; the fee-free bonus stays
- the correction table is for research only portfolio warnings, the spread card and base-rate confidence ignore it
- fees and rebates no longer depend on the table in maker mode, the fee column shows the rebate and sorting by fee puts the largest rebate first

`feeCalculator`

- fee slug mapping sync every TAG_SLUG_TO_FEE_SLUG value exists in FEE_PARAM_SLUGS
- fee slug mapping sync every DISPLAY_TO_FEE_SLUG value exists in FEE_PARAM_SLUGS
- fee slug mapping sync every FEETYPE_TO_FEE_SLUG value exists in FEE_PARAM_SLUGS
- fee slug mapping sync covers every fee-charging feeType in the live catalog (2026-10-26)

`feePipeline.integration`

- Fee pipeline integration live feeSchedule on the market overrides the category table
- Fee pipeline integration feeType maps to the fee slug with priority over category/tags
- Fee pipeline integration geopolitics market is fee-free
- Fee pipeline integration feesEnabled=false produces zero fee fields and a consistent fee-free flag
- Fee pipeline integration fee-free market gets edgeScore bonus vs same market with fees
- Fee pipeline integration filterAndSort fee sort orders by effectiveTakerFee (taker mode)
- Fee pipeline integration filterAndSort fee sort in maker mode sorts by negated rebate
- Fee pipeline integration gammaCategory derivation from event tags direct tag match: crypto tag on non-crypto question gets crypto fee slug
- Fee pipeline integration gammaCategory derivation from event tags mapped tag: politics tag resolves to us-politics fee slug
- Fee pipeline integration gammaCategory derivation from event tags no tags falls through to DISPLAY_TO_FEE_SLUG via inferCategory
- Fee pipeline integration gammaCategory derivation from event tags rawCategory (if ever present) takes priority over tags

`filterAndSort`

- filterAndSort hideDeadMoney filters theta DEAD_MONEY zones
- filterAndSort hideEfficient filters EFFICIENT priority markets
- filterAndSort minStrictness filters below threshold
- filterAndSort minTheta filters markets with low theta (compared as percentage)
- filterAndSort minEstEdge filters below threshold (converted from pct to decimal)
- filterAndSort minNarrativeGap filters below threshold
- filterAndSort filters by resolution type with HIGH confidence
- filterAndSort filters by baseRateConfidence HIGH
- filterAndSort baseRateConfidence MEDIUM allows HIGH and MEDIUM
- filterAndSort filters conjunction type NONE (non-conjunction markets only)
- filterAndSort filters conjunction type AND
- filterAndSort minConjunctionGap filters by absolute gap
- filterAndSort filters by volume efficiency priority
- filterAndSort sorts by edgeScore descending by default
- filterAndSort sorts by theta (absolute value)
- filterAndSort sorts by conjunctionGap (absolute value)
- filterAndSort sorts by baseRateGap

`flbEngine`

- the number of conditions in the rules is a label only any number of detected conditions gives the same price correction, side and edge (research only)

`invariants/01-kelly`

- Kelly sizing [KEL-01] a sized bet always has p above cost, 0 &lt; fraction &lt;= 0.5, and finite non-negative growth (all slider values x all ticks x all fee schedules x both sides)
- Kelly sizing [KEL-08] later time milestones fall on later dates
- Multi-outcome sizing [KEL-10] the outcomes passed in are the complete set (a partial set must not create an edge)
- Multi-outcome sizing [KEL-11] total allocation never exceeds 80% (20,000 random events)

`invariants/02-costs`

- Spread and friction [SPR-03] the best bid is below the best ask (a crossed book is not "Clean")
- Spread and friction [SPR-04] a base rate edge is shown on the side it favours, including small "FAIR" gaps
- Yield [YLD-01] the yield of a favourite is finite and positive, and a dearer or later one never yields more (every 0.001 tick from 80c x every catalog fee schedule x 1 to 365 whole days)
- Yield [YLD-02] days to resolution does not depend on the local time zone
- Execution style [EXC-01] an unknown stored execution style falls back to taker

`invariants/03-portfolio`

- module 3: portfolio arithmetic [POR-01] exclusive-outcome correlation is in [-1, 1] and flips sign with the side, for every pair of 0.001 ticks
- module 3: portfolio arithmetic [POR-03] clusters partition the positions and conserve value; the matrix matches the pair function (200 random portfolios)
- module 3: portfolio arithmetic [POR-05] entities match whole words, so unrelated markets share none
- module 3: portfolio arithmetic [POR-06] two markets with nothing in common have no entity correlation
- module 3: portfolio arithmetic [POR-07] a portfolio whose positions are all worth $0 is not labelled "No Positions"
- module 3: stored manual positions and alerts [POR-19] removing by index removes the position the user saw, when another tab changed the list
- module 3: stored manual positions and alerts [POR-20] a dismissed alert stays dismissed when a price moves
- module 3: stored manual positions and alerts [POR-21] the stored list of dismissed alerts is bounded
- module 3: what the dashboard and form show [POR-22] a position's signals appear under that position
- module 3: what the dashboard and form show [POR-24] cluster borders in the correlation matrix enclose the clusters

`invariants/04-market`

- module 4: favourite-longshot correction [PRO-03] every "and" in the rules is a separate condition
- module 4: reading a market [PRO-07] a market with unreadable volume gets a number for its volume
- module 4: reading a market [PRO-11] a market with no quoted spread is not scored as having the tightest one
- module 4: categories [PRO-17] category keywords match whole words
- module 4: categories [PRO-19] the two category classifiers agree
- module 4: scoring [PRO-20] the volume bands have no gaps
- module 4: scoring [PRO-21] every whole number of days from 0 to 4,000 gets exactly the score its band documents
- module 4: scoring [PRO-22] the edge score is never negative
- module 4: scoring [PRO-23] the base rate gap follows the price
- module 4: scoring [PRO-24] every tunable value in engineConfig.js is read by an engine

`invariants/09-tradeFlow`

- module 9: analysis [FLO-02] a wallet history says whether each trade won
- module 9: analysis [FLO-04] trades without a wallet address are not treated as one trader
- module 9: the panel [FLO-08] only trades worth $1,000 or more trigger wallet history requests
- module 9: storage and caches [FLO-10] saved wallet histories never use up the space that positions and the journal need

`invariants/11-caches`

- module 11: hover prefetch and panel cache [CAC-10] No history turned into Yes prices keeps its order and adds up to 1, for every 0.001 tick
- module 11: hover prefetch and panel cache [CAC-11] a side with no price points is not turned into a price of 100%

`invariants/12-filters`

- module 12: which markets are shown [FIL-04] the three trade flow filters change the list
- module 12: which markets are shown [FIL-05] sorting by wallet flow imbalance puts the strongest first
- module 12: which markets are shown [FIL-06] ticking "None" and "All-Of" shows markets of both kinds
- module 12: which markets are shown [FIL-07] every sort option orders any mix of present and missing values (15 of 17 options, 300 random lists each)

`invariants/14-tooling`

- module 14: benchmarks measure what they say [DEV-02] the enrichment benchmarks enrich something

`invariants/15-cross`

- portfolio into sizing [X-09] an unrelated holding does not reduce a bet
- server replies into stored and displayed data [X-17] two books that each hold $600 of orders get the same depth adjustment
- download into processing into filters [X-18] an open market is compared with past markets of its own category

`kellyEngine`

- calculateKelly returns noEdge when edge is below 0.5pp
- calculateKelly assigns ROBUST robustness for large edge far from 50/50
- calculateKelly assigns SOLID robustness for gap >= 5pp
- calculateKelly assigns MODERATE robustness for gap 2-5pp
- calculateKelly assigns FRAGILE robustness for gap &lt; 2pp
- calculateReEvalTrigger always includes PRICE_MOVE, VOLUME, and INFO triggers
- calculateReEvalTrigger sets correct price bounds
- calculateReEvalTrigger clamps price bounds to [0.01, 0.99]
- calculateReEvalTrigger adds TIME triggers when daysLeft > 0
- calculateReEvalTrigger skips TIME triggers when daysLeft is null or 0
- calculateReEvalTrigger adds THETA trigger when daily decay > 0.5c
- calculateReEvalTrigger does not add THETA trigger when decay is low
- calculateReEvalTrigger nextReEval picks the soonest time-based trigger
- applyPortfolioConstraints a market you already hold betting the side you hold is penalized like the strongest correlation
- applyPortfolioConstraints a market you already hold betting the other side offsets it: no penalty, an informational note
- applyPortfolioConstraints a market you already hold an offsetting bet still gets the penalty for OTHER correlated positions
- applyPortfolioConstraints a market you already hold a bet that hedges a position on another exclusive outcome is not penalized for it
- applyPortfolioConstraints a market you already hold when the side is unknown, assumes it adds (conservative)
- applyPortfolioConstraints applies correlation penalty when correlated
- applyPortfolioConstraints flags tiny fraction of bankroll
- calculateMultiOutcomeKelly rejects fewer than 2 outcomes
- calculateMultiOutcomeKelly normalizes probabilities and returns results

`kellyExecution`

- calculateKelly at an all-in cost λ is your setting, capped by the robustness tier
- calculateKellyAtExecution an edge of exactly 2 or 10 points gets the fraction for "2 or more" and "10 or more", at every cent
- λ setting above the strongest tier (half Kelly) it has no further effect

`marketDetailPanelPortfolio`

- MarketDetailPanel reads the full portfolio from context shows Portfolio Impact when you have a portfolio
- MarketDetailPanel reads the full portfolio from context hides Portfolio Impact without a portfolio

`portfolioEngine`

- extractEntities extracts countries from text
- extractEntities extracts people from text
- extractEntities extracts organizations from text
- extractEntities returns empty sets for text with no known entities
- extractEntities is case-insensitive
- calculatePairCorrelation returns 0 correlation when markets have no overlap
- calculatePairCorrelation detects CATEGORY overlap
- calculatePairCorrelation detects ENTITY overlap via shared people
- calculatePairCorrelation detects EVENT overlap (same slug)
- calculatePairCorrelation detects TEMPORAL overlap when daysLeft within 14 days
- calculatePairCorrelation returns 0 when either position has no market
- calculatePairCorrelation applies multi-type bonus for combined overlap types
- buildCorrelationClusters returns empty clusters for empty positions
- buildCorrelationClusters puts a single position in its own cluster
- buildCorrelationClusters clusters correlated positions together
- buildCorrelationClusters keeps uncorrelated positions in separate clusters
- buildCorrelationClusters enriches clusters with metadata (risk, dominantSide, portfolioWeight)
- calculateConcentration returns zeroed metrics for empty portfolio
- calculateConcentration calculates HHI correctly for two equal clusters
- calculateConcentration computes side imbalance correctly
- calculateConcentration computes effectiveBets as sum of cluster effectivePositionCounts
- calculateConcentration labels highly concentrated portfolios correctly
- screenNewTrade returns GOOD_FIT for empty portfolio
- screenNewTrade returns GOOD_FIT for uncorrelated new market
- screenNewTrade returns INCREASES_CONCENTRATION for highly correlated market in heavy cluster
- screenNewTrade returns NEUTRAL for moderate overlap
- screenNewTrade returns OPPOSING when candidate opposes existing position side
- screenNewTrade returns GOOD_FIT with null market
- screenNewTrade reports a market you already hold as ALREADY_HELD, not as correlated with itself
- screenNewTrade direction: mutually exclusive outcomes of one event (negRisk) mutuallyExclusive needs negRisk on both, the same event, and different markets
- screenNewTrade direction: mutually exclusive outcomes of one event (negRisk) exclusiveOutcomeCorrelation: −√(pA·pB/((1−pA)(1−pB))), sign by side, clamped, 0 when settled
- screenNewTrade direction: mutually exclusive outcomes of one event (negRisk) two-way race: YES on the other outcome hedges a YES holding (r≈−1); NO moves with it
- screenNewTrade direction: mutually exclusive outcomes of one event (negRisk) a NO holding flips it: YES on the other outcome moves with it
- screenNewTrade direction: mutually exclusive outcomes of one event (negRisk) two longshots are nearly independent: no hedge and no correlation on either side
- screenNewTrade direction: mutually exclusive outcomes of one event (negRisk) a settled outcome carries no correlation (e.g. the other side of a decided race)
- screenNewTrade direction: mutually exclusive outcomes of one event (negRisk) related markets that are not exclusive keep the unsigned, conservative reading on both sides
- screenNewTrade totals each side separately when a market is held on both sides
- screenNewTrade describes a NO holding with NO as the concentrating side
- screenNewTrade matches a full re-clustering on a realistic portfolio (the incremental path is not an approximation in practice)
- buildCorrelationStructure fast paths agree with the pairwise definitions every matrix entry equals calculatePairCorrelation, and cluster names match the pairwise reference
- clustering split: structure (price-independent) + pricing structure + priceClusters equals buildCorrelationClusters
- clustering split: structure (price-independent) + pricing a reused structure re-prices weights from the current values
- Edge cases calculateConcentration handles zero-value positions
- localStorage helpers getDismissedAlerts / dismissAlert / resetDismissedAlerts
- live prices: held-market lookup and wallet re-pricing structureKey ignores size (and price) but changes with market or side

`processMarket`

- inferCategory (via processMarket) categorizes "Politics" from question: Will Trump win the election?
- inferCategory (via processMarket) categorizes "Crypto" from question: Will Bitcoin reach $100K?
- inferCategory (via processMarket) categorizes "Finance" from question: Will the S&P 500 close above 5000?
- inferCategory (via processMarket) categorizes "Sports" from question: Will the NBA finals go to game 7?
- inferCategory (via processMarket) categorizes "Geopolitics" from question: Will Russia and Ukraine agree to ceasefire?
- inferCategory (via processMarket) categorizes "Tech" from question: Will OpenAI release GPT-5?
- inferCategory (via processMarket) categorizes "Pop Culture" from question: Will Taylor Swift win a Grammy?
- inferCategory (via processMarket) categorizes "Science" from question: Will the hurricane hit Florida this season?
- inferCategory (via processMarket) categorizes "Legal" from question: Will the Supreme Court ruling overturn the case?
- inferCategory (via processMarket) returns "Other" for unmatched questions
- inferCategory (via processMarket) matches on slug when question has no keywords
- inferCategory (via processMarket) uses Gamma category when mapped
- inferCategory (via processMarket) falls back to regex when Gamma category is unmapped
- inferCategory (via processMarket) falls back to regex when Gamma category is empty
- processMarket falls back to events[0].createdAt for resolution analysis
- processMarket initializes _engineFailures as empty array
- processMarket tracks engine failures in _engineFailures
- processMarket sets baseRate to null (injected later by consumers)
- processMarket extracts oneDayPriceChange from API data
- processMarket defaults oneDayPriceChange and lastTradePrice to null when absent
- processMarket uses bid-ask spread when gammaBestBid and gammaBestAsk are present
- processMarket falls back to overround spread when bid/ask absent
- processMarket extracts gammaSpread from API data
- processMarket defaults gammaBestBid, gammaBestAsk, gammaSpread to null when absent
- processMarket falls back to overround when book is crossed (bestBid > bestAsk)
- processMarket extracts market metadata fields when present
- processMarket defaults metadata fields to null/false when absent
- processMarket extracts openInterest from events[0]
- processMarket defaults openInterest to null when events lacks field
- processMarket defaults openInterest to null when events is empty
- calculateEdgeScore volume 2000000 → +25
- calculateEdgeScore volume 750000 → +15
- calculateEdgeScore volume 7000000 → +15
- calculateEdgeScore volume 250000 → +10
- calculateEdgeScore volume 50000 → +0
- calculateEdgeScore volume 15000000 → +0
- calculateEdgeScore mid-range price (25-75¢) → +25
- calculateEdgeScore longshot price (5-15¢) → +15
- calculateEdgeScore extreme price (≥90¢) → +0
- calculateEdgeScore daysLeft 30 → +25
- calculateEdgeScore daysLeft 7 → +15
- calculateEdgeScore daysLeft 90 → +15
- calculateEdgeScore daysLeft 200 → +5
- calculateEdgeScore daysLeft 150 → +10
- calculateEdgeScore tight spread (&lt;2%) → +25
- calculateEdgeScore a "bias opportunity" from the price correction adds nothing
- calculateEdgeScore a "moderate edge" from the price correction adds nothing
- calculateEdgeScore high theta (>0.5¢/day) → +10
- calculateEdgeScore THETA_CRUSH_ZONE → +8
- calculateEdgeScore DEAD_MONEY → -5
- calculateEdgeScore volume efficiency SWEET_SPOT → %+d
- calculateEdgeScore volume efficiency OPPORTUNITY → %+d
- calculateEdgeScore volume efficiency MARGINAL → %+d
- calculateEdgeScore volume efficiency LOW_LIQUIDITY → %+d
- calculateEdgeScore NARRATIVE_PREMIUM with large gap → +10
- calculateEdgeScore NARRATIVE_DISCOUNT with large gap → +8
- calculateEdgeScore small gap (>5¢) → +5
- calculateEdgeScore LOW confidence base rate → +0
- calculateEdgeScore caps at 100
- calculateEdgeScore returns 0 when all inputs are null/empty
- enrichWithBaseRate returns market unchanged when baseRates is null
- enrichWithBaseRate returns market unchanged when analyzeBaseRate returns null
- enrichWithBaseRate short-circuits when base rate fields are unchanged
- enrichWithBaseRate creates new object with updated base rate when changed
- enrichWithBaseRate defensive-copies _engineFailures
- enrichWithBaseRate catches errors and returns original market
- ALL_CATEGORIES includes all rule-based categories plus Other
- ALL_CATEGORIES has no duplicates

`sizerFraction`

- the fraction next to the suggested bet the $10,000 example: $94, a quarter because the edge is small, open or collapsed
- the fraction next to the suggested bet offers at 0.74, estimate 75% {}, settings '1/8 Kelly used instead of your 1/2 because the edge is very small.': "undefined"
- the fraction next to the suggested bet offers at 0.68, estimate 75% {}, settings '1/4 Kelly used instead of your 1/2 because the edge is under 10 points.': "undefined"
- the fraction next to the suggested bet offers at 0.4, estimate 60% {}, settings '1/4 Kelly used instead of your 1/2 because your estimate is between 30% and 70%.': "undefined"
- the fraction next to the suggested bet offers at 0.6, estimate 80% { defaultFraction: 1 }, settings '1/2 Kelly used instead of your 1 because it is the most the app uses.': "undefined"

`spreadFrictionEngine`

- calculateFrictionScore returns score=0 and label Unknown for null spreadData
- calculateFrictionScore returns score=0 for null yesPrice
- calculateFrictionScore scores Clean for tight spread and deep book
- calculateFrictionScore scores Moderate for medium spread
- calculateFrictionScore scores Heavy for wide spread
- calculateFrictionScore scores Prohibitive for very wide spread and thin book
- calculateFrictionScore uses worst of yes/no spread percentage
- calculateFrictionScore handles depth penalty tiers correctly
- calculateFrictionScore applies no depth penalty when depthMetrics is null
- calculateEdgeSurvival returns empty edges for null spreadData
- calculateEdgeSurvival the price correction is not an edge, whatever its size, spread or fee
- calculateEdgeSurvival base rate edge converted from cents to fraction
- calculateEdgeSurvival base rate edge subtracts the fee at the suggested side price
- calculateEdgeSurvival theta edge accumulates over days left vs a full round trip
- calculateEdgeSurvival theta round trip includes entry and exit fees
- calculateEdgeSurvival theta-to-expiry is a lower bound on the hazard-model decay
- calculateEdgeSurvival skips theta when daysLeft is unknown
- calculateEdgeSurvival counts multiple edges correctly
- estimateSpreadFromPrices returns null spread for null yesPrice
- estimateSpreadFromPrices returns null spread for null noPrice
- estimateSpreadFromPrices calculates overround as estimated spread
- estimateSpreadFromPrices returns 0 spread when prices sum to exactly 1

`tradeFlowEngine`

- analyzeTradeFlow — volume trend uses the span the trades cover steady trading across a full 24h reads Normal (~1x)
- analyzeTradeFlow — volume trend uses the span the trades cover steady trading that covers only the last 3h is not a surge
- analyzeTradeFlow — volume trend uses the span the trades cover a burst after a quiet day is a surge (a trade older than 24h proves full coverage)
- analyzeTradeFlow — volume trend uses the span the trades cover reports the hours covered when trades span less than a day
- analyzeTradeFlow — volume trend uses the span the trades cover still flags a real surge
- fetchWalletActivity calls /v2/activity with user param and returns v1-shaped rows
- fetchWalletActivity returns cached result from localStorage
- fetchWalletActivity returns null on failure

`usePortfolio`

- usePortfolio — positions follow live price ticks a held-price tick re-prices the analysis without rebuilding its correlation structure
- usePortfolio — positions follow live price ticks rebuilds the correlation structure on a new day (its date term reads daysLeft)
- usePortfolio — positions follow live price ticks screenTrade is computed once per market until the portfolio changes
- usePortfolio — positions follow live price ticks screenTrade re-screens when the screened market's own price moves (exclusive-outcome correlation is price-implied)
- usePortfolio — positions follow live price ticks screenTrade does not cache markets without an ID under a shared key

`walletHistoryStorage`

- saved trader histories makes room before saving a new one, which is then read from storage
- saved trader histories a deleted history is downloaded again when that trader is next looked up

</details>

### Changed, with the same title

| Test file | Test | Before | Now | Reason |
|---|---|---|---|---|
| `correctionTable` | the filter panel offers no "FLB Edge" sort and no "Positive edge after fees only" | Drawn inside the maker/taker switch | Drawn alone | The switch is deleted |
| `feePipeline.integration` | crypto at p=0.50 produces correct fee fields through processMarket; zero-rate live schedule marks the market fee-free | Reads the fee fields stored in the market | Calculates the fee from the price in the market. The figures are the same | X-02: a stored fee went stale when the price moved |
| `filterAndSort` | pins found-in-loaded market to top of results regardless of sort | Sorts by edge score | Sorts by 24-hour volume | The edge score is deleted |
| `filterAndSort` | sorts ascending when sortAsc is true; applies multiple filters simultaneously | Same | Same | Same |
| `filterAndSort` | does not throw when optional filter arrays are empty; handles market with all null fields | Lists deleted filters and fields | Lists the present ones | Same |
| `filterPanel` | does not offer "FLB Opportunities Only": the price correction is for research only | Drawn inside the maker/taker switch | Drawn alone | The switch is deleted |
| `kellyExecution` | an edge that fill and fee use up is no edge, and says so | "Fill price and fees use up your edge" | "Your estimate is above the market price, but not above the cost of buying" | Plain words without "edge" |
| `ownEstimate` | are shown whether or not there is an estimate or a bet, for the side chosen | Spread guessed from the two prices | A best bid and offer are given | The guess is deleted |
| `processMarket` | calculates daysLeft as non-negative; sets daysLeft to null when endDate is missing, is invalid; falls back to events[0].endDate; prefers market.endDate | Read from the market | Calculated from the market when it is shown | PRO-13 |
| `processMarket` | calculates spread correctly | Without bid and offer | With them | The guess is deleted |
| `processMarket` | the four about trading IDs ("v2" markets, unsupported version, v2 without positionIds, malformed IDs) | An object with the IDs and two flags | The list of IDs; the flags are read from the market | The engine failure list that used the flags is deleted |
| `processMarket` | includes all expected fields; coerces string values; returns null for non-numeric values | List of all fields | List without the deleted ones | Deleted features |
| `sizerFraction` | the "(you)" row of the sensitivity table shows the suggested bet | $94 | $188 | Your fraction, 1/2, is used as set. The app used to cut it to 1/4 |
| `sizerFraction` | the four cases of "offers at %f…" | The cut fraction and its reason | Your fraction, "(your setting)" | Same. The estimate, offers and settings of each case are unchanged |
| `sizerFraction` | no bet when the best full bet is $0: no edge on any offer, or no bankroll | "No Detectable Edge" | "No Suggested Bet", with the estimate and the cost | Plain words without "edge" |
| `sizerOrderBook` | nobody bidding: buying costs the offer, not the quoted price | "No Detectable Edge … buying costs 30.0¢ a share" | "No Suggested Bet … a share costs 30.00c" | Plain words without "edge". The cost is the same |
| `tradeFlowEngine` | reports the hours covered when trades span less than a day | Beside the volume trend | By itself | The trend label is deleted |
| `unpricedHoldings` | counts $1 a share toward the limit, and nothing toward value or P&L | A win rate of 100% | 1 of 1 in profit | Every rate shows its count |
| `invariants/01-kelly` | KEL-05, KEL-12, KEL-13, KEL-17 | Robustness tier, correlation penalty; one list function | Your fraction; no penalty; the list of all entries | Deleted features; the journal keeps every entry |
| `invariants/01-kellyUi` | KEL-26 | Looks for the old disclaimer | Looks for the new one | It spoke of "real edges" |
| `invariants/04-market` | PRO-06, 10, 12, 13, 14, 16, 18 | Read deleted or renamed fields | Read the present ones | What is checked is the same |
| `invariants/09-tradeFlow` | FLO-01, FLO-03, FLO-09 | Also checked the deleted imbalances; no trader on the leaderboard | Counts and amounts; one trader on it | Deleted features; without a leaderboard the panel now says so |
| `invariants/12-filters` | FIL-03, FIL-14 | Days left as a field; drawn inside the maker/taker switch | An end date; drawn alone | PRO-13; the switch is deleted |
| `invariants/14-tooling` | DEV-03 | Counts the made-up field | Counts the field the app reads | The made-up trades are fixed |
| `invariants/15-cross` | X-06, X-13 | Spread and one category | Best offer and a list of categories | What is checked is the same |

Made-up data in `helpers/marketFixtures.js` lost the fields of deleted features. Tests that used them only as
filler are otherwise the same.

### Findings that were BROKEN and now hold

113 findings. Their tests changed only from `broken` to `tested`, except where the table above says more:

- KEL: 03, 04, 07, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 25, 28, 29, 30, 31, 33, 34
- FEE: 03, 04, 05
- EXE: 04
- SPR: 01, 02, 03
- POR: 04, 14, 16, 17, 18, 19, 23, 26, 27
- PRO: 07, 08, 09, 10, 11, 12, 13, 14, 15, 16, 18, 24
- API: 03, 04, 05, 07, 08, 09, 10, 11, 12, 13, 14, 15, 19, 22
- LIV: 03, 05, 06, 08, 09, 11, 13, 15, 16, 17, 18, 19, 20
- RAT: 03, 04
- CAT: 03, 04, 06, 08, 09, 10, 11
- FLO: 03, 04, 05, 06, 07, 09
- CAC: 01, 04
- FIL: 01, 03, 08, 10, 11, 12, 13, 16
- UI: 05, 06, 08, 09, 12
- DEV: 03
- X: 02, 05, 06, 07, 10, 14, 15

### New tests

These were written before the code and seen to fail first.

| Test file | What it covers |
|---|---|
| `onlyFacts` | The rule itself: what is deleted, what each screen shows, no promising words, plain values with units, counts beside every rate, the default sort, and that saved data of deleted features stays |
| `onScreenMarketsLive` | One new test: a market you hold is live, whichever tab is open |
| `formatters` | Prices are shown exactly. Half ticks used to be rounded: 0.25¢ and 99.75¢ read 0.3¢ and 99.8¢, and 99.95¢ read 100.0¢ |

## Tests changed when estimates were protected and measured

Two additions: export, import, permanent storage and a reminder; and an interval on My Estimates that stays valid
however often it is looked at. 1,012 tests before, 1,063 after.

### Removed

| Test file | Test | Reason |
|---|---|---|
| `estimateScoring` | uses the right table values for the interval width | It checked the table of the old interval (`t975`), which was valid for one look only. The new interval uses no table |

### Changed, with the same title

| Test file | Test | Before | Now | Reason |
|---|---|---|---|---|
| `ownEstimate` | switching sides neither creates an estimate nor changes the saved one or its score | Scored before the market's scheduled end | Scored the day after it | The new interval counts a market from its scheduled end on, also when it settled earlier. Counting it at once would make false verdicts likely, as the report shows. The expected score is unchanged |
| `ownEstimate` | an estimate entered on No is saved and scored exactly like its mirror image on Yes | Same | Same. It also checks the score itself, so that it cannot compare nothing with nothing | Same |

### New tests

These were written before the code and seen to fail first.

| Test file | What it covers |
|---|---|
| `confidenceSequence` | The interval: at most 5% false verdicts over 1,000 looks in six situations without an advantage, detection of a real one, both signs, extreme values |
| `estimateScoring` | Seven new tests: looking after every group, markets that settle early on one outcome only, groups that are not complete, late estimates in a known group |
| `estimatesPage` | Three new tests: what the page says about looking often, when a market starts to count, and that it does so while the page is open |
| `backup` | Export holds everything and changes nothing. Import adds what is missing, never replaces, removes or doubles anything (300 random pairs of browsers), refuses other files, skips damaged items, and is all or nothing when space runs out. The reminder after 7 days |
| `backupScreens` | The buttons, messages, reminder and the request for permanent storage in the running app |

## Tests changed when the search came to cover every open market

Three additions: a text search over all open markets, "+" at the top of a slider, and sports links.
1,063 tests before, 1,167 after. No test was deleted.

The text search left `filterAndSort`. `App` searches first (`src/utils/marketSearch.js`) and filters what was
found, so that it can say how many matches the filters hide.

### What the new code relies on

These conditions belong to this change, not to the audit above, and are not in its totals.

| Invariant relied on | If it breaks | Test |
|---|---|---|
| Every open event has a start date. The list is downloaded in ten parts by start date | An event without one is never found. All 13,776 open events had one on December 29, 2026 | `openMarkets`: "has every open market once, however old, and whatever its volume" |
| An event that was never traded has no volume at all, so no request may filter or sort by volume | More than half of the open events go missing without a word | The same. The made-up website drops them as the real one does |
| The words typed reach no request | The market website learns what is searched for | `searchEverything`: "nothing that was typed is sent" |
| After "too many requests", nothing asks the Gamma API for lists until the time is over. The Refresh button is the exception: it is a request by the user | The address of the user is blocked | `openMarketList`, `searchEverything`, `slowDown` |
| `description` is `null` when it was not downloaded, and `''` when the market has none | The panel says that a market has no rules when it has | `searchEverything`: "shows its rules when it is opened, and says so if they cannot be loaded" |

### Moved

| Test file | Test | Reason |
|---|---|---|
| `filterAndSort` | search is ignored when lookup is active | `App` decides this now. It is "the text of a link is not searched for: the market it names comes first, the others stay listed" in `searchEverything`, in the running app |

### Changed, with the same title

| Test file | Test | Before | Now | Reason |
|---|---|---|---|---|
| `filterAndSort`, `invariants/12-filters` | Those that search | `filterAndSort` gets the text | `searchMarkets`, then `filterAndSort`, as in `App`. What is found is the same | The search is a step of its own |
| `correctionTable`, `feePipeline.integration`, `invariants/14-tooling`, `onlyFacts` | Those that filter | Pass an empty search text | Do not | Same |
| `onlyFacts` | a processed market holds only what Polymarket sent | Without `eventTitle` | With it | The website sends it. The search and the row need it |

### New tests

| Test file | What it covers |
|---|---|
| `marketSearch` | Which markets some words find |
| `openMarkets` | The download of all open events, page by page, against a made-up website |
| `openMarketList` | When it is downloaded, renewed, continued and stopped |
| `searchEverything` | All of it in the running app, and that saved data is not touched |
| `slowDown` | The background refreshes wait too when the website says to slow down |
| `sportsLinks` | Every form of sports and esports address, and pages that name no event |
| `filterPanel` | Three new tests: the top of the volume and days-left sliders says "+" and hides nothing |

## Tests added when React's log was turned off in development

A refresh could use up the memory of the browser tab when the app was started with `npm run dev`. React's development
build wrote down the old and the new props of every row of the table, and each row has the whole list of markets in
its props. 1,167 tests before, 1,169 after. No test was changed or deleted.

### What the new code relies on

These conditions belong to this change, not to the audit above, and are not in its totals.

| Invariant relied on | If it breaks | Test |
|---|---|---|
| React's development build looks for `console.timeStamp` when it loads, and writes nothing without it. This is not documented: check it when React is updated | It writes everything again, and the tab can run out of memory | `renderLog`: "is nothing" |
| `main.jsx` imports `reactLog.js` before React | React calls a function that is gone, and the page stays empty | The same |

### New tests

They were seen to fail without the change, except the second, which shows that the first can fail.

| Test file | What it covers |
|---|---|
| `renderLog` | React writes nothing at a refresh, and everything with `?profile` in the address |

These tests cannot measure memory. `research/refresh-memory/measure.mjs` does, in a real browser.

## Tests changed when the messages came to be about the user's own markets

The pop-ups about any market that resolved and any new market are gone. In their place is a strip at the bottom,
a history, and lines beside what they concern. 1,169 tests before, 1,295 after. No test was deleted.

### Which events are reported, and how

An event is reported if it is about something the user holds, estimated, recorded, has open, or sees in a narrowed
list, and if it changes what the user does or explains what would look like a fault.

| Event | Form | Until |
|---|---|---|
| A market that is held or in the journal resolves | Strip and history | 20 seconds in which it can be seen |
| The same while nobody could see the app | One strip for all of them, and the history | The same |
| A market that is only estimated resolves | History | 200 newer entries, or 90 days |
| An estimate cannot be saved as its panel closes | Strip and history, with the reason | It is closed |
| The open market resolves or closes | In its panel and the sizer | The panel is closed |
| The open market stops passing the filters | In its panel, which stays | It is closed, or passes again |
| A market leaves a list of 50 or fewer by itself | Above the table, with the reason | The user changes the list, or × |
| The last market leaves the list by itself | In place of the table, with the reason | The same |
| A pasted link finds nothing | In place of the table, with the events whose links begin that way | The search changes |
| Any other market resolves; new markets; a refresh of the list; a market joins a list | Nothing | |

### What the new code relies on

These conditions belong to this change, not to the audit above, and are not in its totals.

| Invariant relied on | If it breaks | Test |
|---|---|---|
| Every way to learn of a result (live connection, the wallet's list, the request every 5 minutes, another tab) ends in `settled` in `resultWatch.js`, which marks the market as known before it reports | An event is reported twice | `yourMarkets`: "is told once, however the app learns of it and however often" |
| A market is known by its Gamma ID, its condition ID, or both, and `namesOf` gives every name it has | One market counts as two, and is reported twice | `yourMarkets`: "a market known by its condition ID only is the same market" |
| Only what the app saw without a result is news. A market that was settled when it became the user's is marked as known | The first start, a new wallet or an import causes a flood | `yourMarkets`: "at the first start after the update, old settled markets are not reported", "the settled markets of a wallet that was just connected are not reported", "nor are those that an import brings" |
| The browser gives one tab at a time the lock `pm_messages` (`navigator.locks`) | Two tabs show the same pop-up. Without locks each tab writes at once, and this can happen | `messages`: "report an event once: one pop-up in all, one entry in both histories" |
| A pop-up stays in the stored history as `waiting` until a visible tab shows it | One that came while the app was hidden is never seen | `messages`: "that is closed before it was visible: the message comes at the next start" |
| `listKey` in `App` changes with everything the user can change in the list, and with nothing else | A change by the user is reported as if it had happened by itself, or an event is lost | `appMessages`: "changing a filter closes it, as before", "says how many since when, and \"Show why\" says why" |
| `makeFilter` decides both what is in the list and which reason is given | The reason is not the real one | `listWatch`: "why a market is not in the list" |
| The website lets every answer be kept for 5 minutes (`max-age=300`), so a question that must have a fresh answer needs an address of its own. `fetchClosedMarkets` puts the time in it | A market that closed a moment ago is called open for up to 5 minutes, or is said to have left for an unknown reason. Found in the live check | `appMessages`: "closed without a result, and later with one", "is one pop-up at the start". The made-up website keeps its answers as the real one does |
| A market that the app knows to be closed is not opened again by an older answer: the look for new markets leaves it out, and a downloaded list has it marked again (`noteClosed`, for an hour) | "This market has resolved" disappears from an open panel, and the sizer suggests a bet again, for up to 10 minutes. Found in the live check, where it happened at 663 s | `appMessages`: "an older answer that still has it open does not open it again" |
| A market that a link or a message names is the first in the list, and the table scrolls to it once for each lookup | Clicking a message opens its market out of sight, if the list was scrolled. Found in a simulation; links had this fault before | `openMarketStaysOpen`: "a market that a link or a message names is shown at the top, however far you had scrolled" |
| A market that left a short list keeps getting live prices, from the moment it left | The line goes on giving an old price as the reason, does not see that the market resolved, and reports one that was back within 10 seconds. Only small markets were affected, which the live connection follows while they are on screen. Found in the 30-minute check | `appMessages`: "a small market, which only the search shows, is still followed after it left" |
| The website answers for a closed market only when it is asked with `closed=true` | A market that closed is called gone, for an unknown reason | `appMessages`: "a link to a market that has closed is not called empty" |
| `pm_history` and `pm_watched_results` are not data the user entered: they are not exported, and do not count for the backup reminder | An import brings old messages back, or says of a market that its result is known | `backup`: "holds all estimates with their history, the journal, positions and settings, and changes nothing" |

### Changed, with the same title

| Test file | Test | Before | Now | Reason |
|---|---|---|---|---|
| `livePriceStream` | settles prices and notifies on resolution | A pop-up about the market | No pop-up. The app gets the result with the market's ID | Any market that resolved made a pop-up |
| `searchEverything` | the text of a link is not searched for: the market it names comes first, the others stay listed | No request to the Gamma API | One: whether the market that is now open has closed | The panel says when it does |
| `searchEverything` | is not touched by a search, and a position in a market found this way is saved like any other | Compares all of `localStorage` | All but `pm_watched_results` | What the app knows of the results is not something the user saved |
| `backup` | holds all estimates with their history, the journal, positions and settings, and changes nothing | Five things are left out of the file | Also the history and what is known of the results | They are new, and not something the user entered |
| `onlyFacts` | a processed market holds only what Polymarket sent | Without `result` | With it | It follows from the website's `closed` and its final prices alone |

One title changed: in `api`, "returns null when all 5 fallback stages fail" is now "all 6". A link to a market that has
closed is looked up among the closed ones too.

### New tests

These were written before the code and seen to fail first, except `listWatch`, whose cases `appMessages` had covered in the running app.

| Test file | What it covers |
|---|---|
| `messages` | The wait, combining, hidden tabs, two tabs, and the history |
| `yourMarkets` | Every way a market of the user's can resolve, and what must not be reported |
| `listWatch` | What left a narrowed list, the words for every reason, and links that were cut off |
| `appMessages` | Every kind of message in the running app, and that nothing is said about other markets |

## Tests changed when the app came to say what it cannot vouch for

Lines beside what they concern now say what the website changed about the user's markets, how old prices and the
market list are, and what could not be saved, read or loaded. 1,295 tests before, 1,397 after. No test was deleted.

### Which events are reported, and how

| Event | Form | Until |
|---|---|---|
| The rules of a market that is held or in the journal change | Strip and history, and the old and the new text in its panel | The panel is closed |
| The same for one that is only estimated; the scheduled end or the question changes | History, and a line in the panel | The panel is closed |
| A result is proposed or disputed | A line in the panel and the Portfolio; a strip at the first dispute if it is held or in the journal | The status changes |
| A result changes within 30 days | Strip if it is held, else history; always a line on My Estimates | Always there |
| A market closes without a result, or is gone from the website for 24 hours | History, and a line beside it | It resolves, or is back |
| No live prices, no network, Auto off, waking up | At the top | It is over |
| Prices of markets that are not on screen decide what is listed | Above the table | No price or fee filter or sort is on |
| The market list is older than 20 minutes, or incomplete | Beside the time of the last refresh | A refresh works |
| The app's own server does not answer; the website asks for fewer requests | A bar on every tab | It answers; the pause ends |
| The price of a holding is older than 10 minutes; a settled holding is not collected | In the Portfolio | A newer price; it is collected |
| The suggested bet disappears, or changes for a reason that is not visible | In the sizer | The user changes an input, or it is that bet again |
| The order book or the price history does not load | In its place, with "Try again" | It loads |
| A setting, an estimate, a result or an export date is not stored | Beside its control, with the reason | A save works |
| Saved settings, journal or positions cannot be read | On their page | They can be read; for the settings, new ones are saved |
| Another tab has an estimate or a wallet that this one has not | Beside its control, with a button | It is taken over, or both are the same |

### What the new code relies on

These conditions belong to this change, not to the audit above, and are not in its totals.

| Invariant relied on | If it breaks | Test |
|---|---|---|
| What is known of a market is compared with the website's answer only after it was seen once. The first look is silent | The first start after the update reports every rule and every dispute there is | `marketFacts`: "the first time a market is seen, whatever its state: it was so before" |
| Each check also asks for a market that is not the user's. A market counts as missing only when that one came back | One bad answer of the website makes all markets "gone" | `marketFacts`: "does not count a check in which the website had nothing of other markets either" |
| A changed result replaces the one that is scored. The earlier one stays in the record with both dates | Saved data is lost, or the score uses a result that no longer holds | `marketFacts`: "scores the estimate with the new result, keeps the earlier one with both dates, and says so", "corrects what the app wrote in the journal, and keeps what was there" |
| `pm_market_facts` is not data that the user entered: it is not exported | An import reports old changes again | `backup`: "holds all estimates with their history, the journal, positions and settings, and changes nothing" |
| A request for the market list has an address of its own each time (`&_=`), as the website lets its answers be kept for 5 minutes | "Last refresh" gives the time of a list that is up to 5 minutes older | `appDataStatus`: "each refresh gets new prices, not an answer that was kept for 5 minutes" |
| The age of a price is taken from this computer's clock when it arrives. Only after sleep is the website's time of the quote compared, with itself | A clock that is wrong makes prices look old or new | `dataStatus`: "row 21: after the computer slept, until the first new price" |
| The line about old prices outlasts a connection that is back within 10 seconds (`WAIT_MS`), like the text at the top | The line goes and comes at each reconnect, and the table jumps. Found in the 30-minute check | `appDataStatus`: "a connection that is back within 10 seconds does not make the line go and come" |
| `keepSetting` keeps in memory what the browser refuses, and every reader goes through `readSetting` | The app says that a change holds until it is closed, and it does not | `appSavedData`: "the settings of the sizer", "Auto", "the wallet" |
| Text that cannot be read is copied under another key before anything is saved over it | Saved data is lost | `appSavedData`: "the settings: the defaults are used, until some are saved, and the old text is kept", "the journal and the positions, on their page, unchanged and also after something new was saved" |
| Order book requests answer 404 only when the website has no book for the market | A failure is called "no order book", or the other way round | `appSizerNews`: "row 36: that the website has no order book is not called a failure" |

### Changed

| Test file | Test | Before | Now | Reason |
|---|---|---|---|---|
| `backup` | appears 7 days after the first thing that is in no export was entered | "appears when the last export is more than 7 days old, or there was none": the days since the last export counted | The time since something new was entered counts | Somebody who saved nothing new needs no new export |
| `backupScreens` | is on every tab when something entered since the last export has waited for 7 days, and goes away after an export | "is on every tab when the last export is more than 7 days old, …" | The new condition and words | The same |
| `backupScreens` | is absent within 7 days, without anything to export, and when nothing was entered since the last export | Without the last part | With it | The same |
| `backupScreens` | speaks up when nothing was ever exported, and can be put away until the app is opened again | At once, for an estimate of today | 7 days after the estimate | The same |
| `sizerOrderBook` | no bet while the book loads, when it fails, and when there is none | One text for a failure and for a market without a book | One for each | The old one guessed |
| `searchEverything` | shows its rules when it is opened, and says so if they cannot be loaded | One "Try again" in the panel | The one of the rules | The order book and the price history have one too |
| `api` | retries a 5xx / network failure once, then ends only that band | The second try has the same address | The same page | Each request has an address of its own |

`backup` "holds all estimates with their history, the journal, positions and settings, and changes nothing" also covers `pm_market_facts`.

### New tests

Written before the code and seen to fail first.

| Test file | What it covers |
|---|---|
| `marketFacts` | What the website changes about the user's markets, and what must not be reported |
| `appMarketNews` | The same in the running app |
| `dataStatus` | The words for the state of the prices and of the market list |
| `appDataStatus` | The same in the running app, with connections and refreshes that fail |
| `appSizerNews` | The bet sizer and the panel: bets that change, estimates of another tab, what does not load |
| `appSavedData` | What is not stored or cannot be read, the reminder to export, two wallets, winnings to collect |

## Tests changed when only a price that can be relied on counts as one

The app showed the middle of the best offers to buy and to sell even when nobody could trade near it. Now it is a price
only when both offers exist and are no more than 10¢ apart. Everything else is shown as what it is: the last trade, or
where the offers say the price can be. On 1,000 open markets picked at random, the version before showed a wrong price
for more than 600 (`research/price-check/REPORT.md`). 1,397 tests before, 1,476 after, and 2 more for a mistake that was
found on the real website later: 1,485 with those of the next section.

### What the new code relies on

These conditions belong to this change, not to the audit above, and are not in its totals.

| Invariant relied on | If it breaks | Test |
|---|---|---|
| `yesPrice` and `noPrice` of a market are null unless its offers are no more than 10¢ apart, or it has paid out. `quoteFields()` and `settledFields()` in `src/utils/quotePrice.js` are the only places that set them | A filter, a value, a profit or a bet uses a price nobody can trade near | `wideQuotes`, `invariants/06-live`: LIV-01 |
| Every price of a market on screen comes from `describePrice()` | Two places say different things about one market | `pricesOnScreen`: "an open market shows the same as its row" |
| In an update, null means that there is none, and undefined that nothing is said | An offer that is gone stays on screen, or one that is there disappears | `pricesOnScreen`: "after a live update", "while polling" |
| The website's list has the last trade of Yes only, without a time. The newest trade of either side has its time | "Last trade" is not the last one | `pricesOnScreen`: "has its time once the website said it, whichever side was traded" |
| The trades of rows that show one instead of a price are downloaded before those of all others, and for all such rows on screen. Before, only ten rows got theirs at once, and then two every 5 seconds | A row shows an older last trade for up to half a minute | `pricesOnScreen`: "is looked up for the rows that show one before all other rows, however far down they are"; `backgroundFetch`: "markets whose price is their last trade come first, and all of them at once" |
| A newer order book also gives the price, unless the live connection said something later | The Spread column and the price beside it do not agree | `pricesOnScreen`: "an order book that came for the Spread column gives the price too, so the two agree" |
| `reliablePrice` is saved with each estimate and bet. One without it is from before, and is not changed | An estimate is scored against a price nobody could trade near, without saying so | `pricesUsed`: "those saved before stay exactly as they are, are scored as before, and are marked and counted" |
| A holding without a reliable price counts at the lowest offer to sell, or $1, toward the exposure limit only | The limit allows more than it should | `pricesUsed`: "a holding without a reliable price counts at the lowest offer to sell, or $1 without sellers" |

### Changed because they required the old rules

| Test file | Test (new name if renamed) | Before | Now |
|---|---|---|---|
| `wideQuotes` | a wide quote takes the price away, and a close one brings it back | "without a known trade, the last good price stays and is marked" | No price; the offers are kept |
| `wideQuotes` | the list's last trade is said, and is not a price | "the catalog's last trade is used when it has one" | It is shown with its label, and is not the price |
| `wideQuotes` | a trade on either token is the last trade of both, and is not a price | "a trade on either token sets the price while the quote is wide, and clears the mark" | It changes the last trade only |
| `wideQuotes` | a trade does not move a price that has a usable quote | The trade is the price once the quote widens | It is the last trade |
| `wideQuotes` | a wide quote on the NO token is treated the same way | Marked | No price |
| `wideQuotes` | a price of 0 or 1 is not a trade price | Marked | The range is shown |
| `wideQuotes` | a full refresh replaces older live trades with the list's last trade, if that has changed | Always | The list has only trades of Yes, so the later one of No stays until the list says something new |
| `wideQuotes` | a listed market has a price only with offers close together, whatever the website lists as its price | "a listed market with a wide quote and no trade is marked" | No price |
| `wideQuotes` | polling follows the same rule | Marked | No price |
| `wideQuotes` | suggests nothing without a reliable price, and says why | "… while the price is marked out of date, and says why" | The new reason |
| `livePriceStream` | emits the best bid and ask, not the changed book level; ignores the level price even when it is far from the touch; emits both offers from the documented payload | A midpoint | The two offers. `RefreshManager` decides whether they give a price |
| `livePriceStream` | skips entries that do not say both, or are crossed | Also skipped a bid of 0 and an ask of 1 | Those say that nobody offers on that side. A new test covers them |
| `livePriceStream` | derives NO as 1 − YES; derives YES as 1 − NO; prefers the YES-token quote; settlement replaces a quote; ignores quotes for resolved assets | A midpoint goes in | Two offers go in |
| `filterAndSort` | hides a market without any price while the price is limited | "passes markets with null yesPrice through price filter" | It is hidden |
| `invariants/12-filters` | FIL-02 | BROKEN | TESTED |
| `invariants/12-filters` | FIL-07 | No price sorts as 0 | It comes last in both directions |
| `invariants/06-live` | LIV-01, LIV-02 | The price of a wide quote is the last good one | It has none |
| `invariants/13-ui` | UI-07 | A new history can set the price of a market without a live one | It never does |
| `invariants/15-cross` | X-06 | Offers 20¢ and 60¢ with a price of 30¢ | 50¢ and 60¢, the furthest apart that still give a price |
| `portfolioEngine` | pricesFromGammaMarket reads settled prices; … has no price without offers close together, whatever outcomePrices says; priceManualPosition … never uses the price of the saved copy | Uses the website's listed price, and the price of the day the position was added | Uses the offers |
| `usePortfolio` | has no price when the lookup fails: the saved one is of the day it was added | "keeps the saved price when the lookup fails" | No price |
| `unpricedHoldings` | does not use the price in the wallet reply while it is open: it can be the middle of two offers far apart | "uses the price in the wallet reply while it is open, on the side it is held" | No price until the market's own offers are looked up. A new test covers that |
| `unpricedHoldings` | is shown as "price unavailable", and the totals say it is left out | "excludes 1 without a price" | "excludes 1 without a reliable price" |
| `unpricedHoldings` | a listed market without a price is treated the same way | Question and shares | Also what a share counts for |
| `dataStatus` | more than 10 minutes, whatever it came from; not for a price that is final, or that is not there | The time of the wallet's price | The time the market's offers were looked up |
| `kellyCalculatorSizing` | when the market has no price | "This market has no current price." | "This market has no reliable price now. Yes: no price." |
| `estimates`, `ownEstimate` | keeps the market, side, time, market price and estimate; saves the estimate, the price on screen and the moment it was set; is left out, with the reason, when it cannot be compared | `priceStale: false` is saved | `reliablePrice: true` is saved |
| `onlyFacts` | a processed market holds only what Polymarket sent | `priceStale` | `lastTradeAt` instead |
| `onlyFacts` | shows the costs of a round trip only when a real bid and offer are known | "Total Cost … —" | A sentence that there is no reliable price |
| `onlyFacts` | every rate says how many entries it is based on, and none is a verdict | No word with "reliab" | "Reliable price" is allowed |
| `processMarket` | includes all expected fields | `priceStale` | `lastTradeAt` instead |
| `processMarket` | handles "0" price without treating it as falsy | An open market | A closed one: only what a share paid can be 0 |

### Changed because their markets had no offers, which no longer gives a price

What is checked is the same. `helpers/marketFixtures.js` now gives each market offers 1¢ below and above its price, as
the website sends them.

`feePipeline.integration`, `processMarket`, `openMarkets`, `usePortfolio`, `onlyFacts` ("the spread is the best ask minus the
best bid, and unknown without both"), `invariants/04-market` (PRO-09), `invariants/06-live` (LIV-06), and `onScreenMarketsLive`
("a market that left the screen no longer has its old live price put back over a newer download", which reads the manager's
own record because `hasLivePrice` is gone).

### Removed

| Test file | Test | Reason |
|---|---|---|
| `livePriceWins` | chart history: ignored for a market with a live price, used for one without | The history never sets a price now. UI-07 covers it |
| `livePriceWins` | chart history: used again once the connection is lost | Same |

### New tests

Written before the code and seen to fail first.

| Test file | What it covers |
|---|---|
| `pricesOnScreen` | What is shown for each of the six cases, for Yes and No: when loading, live, while polling, in a search, and from a pasted link |
| `pricesUsed` | Filters, sorting, holdings, the exposure limit, the bet sizer, saved estimates, messages, and the reasons behind "Show why" |

## Tests changed when the app stopped asking for order books that do not exist

A market that has closed has no order book any more, and the website answers every request for it with "not found". The app
asked again about each one on screen every minute, so with ten of them one request went out about every 6 seconds. Now it
never asks about a closed market. When the website has none for a market that is still open, the app asks again only after
the next refresh of the market list. 1,476 tests before, 1,483 after.

In a real browser, ten markets on screen closed and three stayed open without an order book
(`research/price-check/04-closed.mjs`). Requests for them in the 3 minutes after that:

| | Before | After |
|---|---|---|
| Ten closed markets | 20 | 0 |
| Three open ones without an order book | 6 | 3, one each |
| Opening a closed one, choosing No, and ↻ | 3 | 0 |

### What the new code relies on

| Invariant relied on | If it breaks | Test |
|---|---|---|
| Order books are downloaded only through `downloadBook()` in `src/orderBooks.js` | Something asks for an order book that does not exist | `missingBooks`: all |
| Only the answer 404 means that there is none. Another failure is tried again | An order book that exists is not shown until the next refresh, or a missing one is asked for again | `missingBooks`: "a download that failed is tried again, as before" |
| Every refresh of the market list, by itself or with the button, changes `lastFetch` in `App.jsx` | An open market that gets an order book later never shows it | `missingBooks`: "asked again only after the next list refresh" |

### Changed

| Test file | Test | Before | Now |
|---|---|---|---|
| `sizerOrderBook` | no bet while the book loads, when it fails, and when there is none | The website has no order book at first, and ↻ then loads one | The case without an order book comes last, because ↻ no longer asks for it. What is checked is the same |

### New tests

| Test file | What it covers |
|---|---|
| `missingBooks` | The running app after a market closes, with a winner or without a result, and with an order book missing in an open one: the table, pointing at the row, and the opened market |
