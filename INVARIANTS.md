# Implicit invariants

An implicit invariant is a condition the code relies on but does not enforce.

- Commit audited: `e01f6c6`
- Baseline before this work: 44 test files, 1042 tests, all passing

## Phase 1: module map

Ranked by the damage a bug would cause. The app never places orders, holds no
credentials and has no backend. The worst outcomes are a wrong bet size, a wrong
P&L or cost figure, and loss of the locally stored journal and portfolio.

| Rank | Module | Files | Why it ranks here | Status |
|---|---|---|---|---|
| 1 | Position sizing and journal | `src/KellyEngine.js`, `src/components/KellyCalculator.jsx`, `src/components/MultiOutcomeKelly.jsx`, `src/components/CalibrationTracker.jsx` | Money (bet size), data loss (journal) | checked |
| 2 | Fees, execution cost, yield | `src/feeCalculator.js`, `src/executionCost.js`, `src/SpreadFrictionEngine.js`, `src/yieldUtils.js`, `src/contexts/ExecutionContext.jsx`, `src/components/SpreadFrictionCard.jsx` | Money (cost of a trade) | checked |
| 3 | Portfolio | `src/PortfolioEngine.js`, `src/hooks/usePortfolio.js`, `src/contexts/PortfolioContext.jsx`, `src/components/PortfolioDashboard.jsx`, `src/components/PortfolioImpact.jsx`, `src/components/CorrelationMatrix.jsx`, `src/components/ClusterCard.jsx` | Money (P&L, exposure), stored wallet data | checked |
| 4 | Market processing and scoring | `src/processMarket.js`, `src/FLBEngine.js`, `src/scoringConfig.js`, `src/engineConfig.js`, `src/categoryPatterns.js` | Every price, fee and score passes through it | checked |
| 5 | HTTP and input parsing | `src/api.js`, `src/apiConfig.js`, `src/dataApi.js`, `src/fetchUtils.js`, `src/schemas.js`, `src/utils/detectMarketLink.js`, `vite.config.js`, `index.html` | Untrusted input, proxy boundary | checked |
| 6 | Live prices and refresh | `src/RefreshManager.js`, `src/WebSocketPriceStream.js`, `src/PriceUpdateBatcher.js`, `src/refreshWorker.js`, `src/hooks/useAutoRefresh.js`, `src/hooks/usePriceFlash.js`, `src/utils/pendingPrices.js`, `src/utils/priceSnapshot.js` | Stale or wrong prices feed sizing | checked |
| 7 | Rate limiting | `src/ApiHealthManager.js`, `src/clobRateLimit.js`, `src/clobConcurrency.js`, `src/clobErrorHandler.js` | Failure here gets the user's IP blocked | checked |
| 8 | Catalog state and workers | `src/workerManager.js`, `src/analysisWorker.js`, `src/hooks/useMarkets.js`, `src/hooks/useDirectLookup.js` | Lost or duplicated markets | checked |
| 9 | Trade flow | `src/TradeFlowEngine.js`, `src/components/TradeFlowPanel.jsx` | Misleading trading signal | checked |
| 10 | Analysis engines | `src/BaseRateEngine.js`, `src/ConjunctionEngine.js`, `src/ResolutionAnalyzer.js`, `src/ThetaEngine.js`, `src/VolumeEfficiencyEngine.js`, `src/components/AnalysisCard.jsx`, `src/components/BaseRateCard.jsx`, `src/components/ConjunctionCard.jsx`, `src/components/ResolutionCard.jsx`, `src/components/ThetaCard.jsx`, `src/components/VolumeEfficiencyCard.jsx`, `src/components/FLBCard.jsx` | Misleading trading signal | checked |
| 11 | Batch fetching and caches | `src/batchFetchUtils.js`, `src/hoverPrefetchUtils.js`, `src/detailPanelData.js`, `src/hooks/useFetchWithCache.js` | Wrong data shown for a market | checked |
| 12 | Filtering, sorting, formatting | `src/utils/filterAndSort.js`, `src/filterDefaults.js`, `src/formatters.js`, `src/components/FilterPanel.jsx`, `src/components/DualRangeSlider.jsx`, `src/hooks/useDebounce.js` | Markets hidden or misreported | checked |
| 13 | App shell and market views | `src/App.jsx`, `src/main.jsx`, `src/uiConfig.js`, `src/components/ResultsTable.jsx`, `src/components/MarketRow.jsx`, `src/components/MarketDetailPanel.jsx`, `src/components/PriceChart.jsx`, `src/components/DepthChart.jsx`, `src/components/OrderBookTable.jsx`, `src/components/ToastContainer.jsx`, `src/components/ErrorBoundary.jsx` | Display | checked |
| 14 | Developer tooling | `src/perfMonitor.js`, `src/__benchmarks__/run.js`, `src/__benchmarks__/*.bench.js` (cache, fetch, filtering, memory, memoryCreep, overhead, pipeline, processing, tradeFlow), `src/__benchmarks__/helpers/*.js` (compare, fixtures, harness, prng), `eslint.config.js` | Never shipped to users | checked |

Excluded: `node_modules/`, `dist/`, `package-lock.json`, images and SVGs,
`src/index.css`, and the existing tests in `src/__tests__/`.

## Labels and how to run the tests

| Label | Meaning here |
|---|---|
| PROVED | A test enumerated every member of the finite domain named in the row. The claim covers that domain only. |
| TESTED BUT NOT PROVED | Attempts to break it failed. |
| BROKEN | A test asserts the invariant and that assertion fails. |
| COULD NOT TEST | No test was possible here; the reason is given. |

Tests are in `src/__tests__/invariants/`. They assert each invariant as it should
hold. A BROKEN test is inverted so that `npm test` stays green, and it turns red if
the behaviour is later fixed. To watch a broken invariant fail for real, by ID:

```bash
SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-13"
```

## Phase 2: findings by module

### Module 1: position sizing and journal

Tests: `01-kelly.test.js`, `01-kellyUi.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| KEL-01 | A sized bet has win probability above cost, a fraction in (0, 0.5], and finite non-negative growth | `KellyEngine.js:126-139` | PROVED | Enumerated 197 slider values × 999 ticks (0.001) × 7 fee schedules × 2 sides, 2.76M cases |
| KEL-02 | A NO bet at P(YES)=x sizes like a YES bet at 1−x | `KellyEngine.js:75` | PROVED | Enumerated 197 slider values × 999 ticks |
| KEL-03 | Estimate and price are numbers | `KellyEngine.js:70` | BROKEN | `NaN < 0` is false, so NaN passes validation and returns `valid: true` |
| KEL-04 | `side` is exactly `YES` or `NO` | `KellyEngine.js:75` | BROKEN | Any other value, such as `yes`, is sized as NO |
| KEL-05 | The full bet maximises expected log growth on the actual offers, fees included. The suggested bet is that times the Kelly fraction, and never exceeds the shares on offer, the bankroll or the exposure limit | `KellyEngine.js:169-235`, `executionCost.js:13-85` | TESTED BUT NOT PROVED | Fixed. The full bet matches an independent brute-force search on 3,000 random books, to within a cent or a millionth of the bankroll, whichever is larger. The reduced bet was checked separately on 3,000 more. The thin-book example now gives a $376 full bet and suggests $94 (it was $677). This replaces the original assertion: see the note below the table |
| KEL-06 | "No edge" means no size has an edge | `KellyEngine.js:216-219` | TESTED BUT NOT PROVED | Fixed with KEL-05. Only the cheapest offer decides whether there is an edge |
| KEL-07 | The sensitivity table contains your own estimate | `KellyEngine.js:324` | BROKEN | Missing for estimates of 2% or less and 98% or more, all reachable on the slider |
| KEL-08 | Later milestones fall on later dates | `KellyEngine.js:463-474` | BROKEN | With 100 days left, "75% of time elapsed" shows ~25 days from now and "90%" shows ~10. They should be 75 and 90 |
| KEL-09 | Defaults match `engineConfig.js` | `KellyEngine.js:23-30`, `engineConfig.js:101-103` | TESTED BUT NOT PROVED | Equal today, but the values are duplicated, not imported |
| KEL-10 | The outcomes passed in are the whole event | `KellyEngine.js:252-262` | BROKEN | Two of ten outcomes estimated at the market price get a 21% allocation |
| KEL-11 | Multi-outcome allocation is at most 80% | `KellyEngine.js:283` | TESTED BUT NOT PROVED | 20,000 random events |
| KEL-12 | The adjusted size never exceeds the raw size, position cap or remaining exposure | `KellyEngine.js:528-646` | TESTED BUT NOT PROVED | 50,000 random cases |
| KEL-13 | "Max Position" limits the position | `KellyEngine.js:534-542` | BROKEN | It limits each bet. Holding the full 20% already, another $110 is suggested, for 31% in total |
| KEL-14 | Stored settings are numbers | `KellyEngine.js:35` | BROKEN | A stored `null` replaces the default |
| KEL-15 | The stored journal is an array | `KellyEngine.js:653` | BROKEN | Any valid JSON is returned as is |
| KEL-16 | Saving never destroys an unreadable journal | `KellyEngine.js:654,659-671` | BROKEN | A parse error reads as `[]`, and the next save overwrites the stored text |
| KEL-17 | An open entry stays until resolved or deleted | `KellyEngine.js:670` | BROKEN | The 201st entry silently deletes the oldest one, even if it is still open |
| KEL-18 | An entry saved during auto-resolution is kept | `KellyEngine.js:976-989` | TESTED BUT NOT PROVED | Each write re-reads storage |
| KEL-19 | Auto-resolution never overwrites a manual outcome | `KellyEngine.js:690-702,977-985` | BROKEN | The due list is a snapshot. A SCRATCH entered during the lookup becomes WIN |
| KEL-20 | Every due entry is eventually looked up | `KellyEngine.js:977,986` | BROKEN | 20 newer entries whose lookups always fail block every older one permanently |
| KEL-21 | The clock never moves backwards | `KellyEngine.js:963` | BROKEN | A check stamped in the future blocks later checks until that date |
| KEL-22 | Price history arrives oldest first | `KellyEngine.js:903-904` | BROKEN | Newest-first history gives a markout of −10c where +10c is right |
| KEL-23 | Outcome 0 is YES | `KellyEngine.js:949-957` | BROKEN | `outcomes` is never read, so a `["No","Yes"]` market resolves the wrong way |
| KEL-24 | Every YES-side slider estimate lands in the bucket that contains it | `KellyEngine.js:791-794` | PROVED | Enumerated all 197 slider values |
| KEL-25 | The same P(YES) lands in the same bucket from either side | `KellyEngine.js:792`, `KellyCalculator.jsx:425` | BROKEN | `1 − 0.9` is 0.09999…, so 10% and 20% entered from the NO side fall one bucket lower |
| KEL-26 | Settled or missing prices render | `KellyCalculator.jsx:416-418` | TESTED BUT NOT PROVED | Prices 0/1, 1/0 and null/null |
| KEL-27 | A market with no price gets no size | `KellyCalculator.jsx:416-418` | TESTED BUT NOT PROVED | Fixed with X-01. The sizer shows no suggested bet and says the market has no current price |
| KEL-28 | A sizer instance shows only one market | `KellyCalculator.jsx:413,422` | BROKEN | The estimate for market A stays when the props change to market B |
| KEL-29 | All open sizers share saved settings | `KellyCalculator.jsx:404,480-483` | BROKEN | Each instance keeps its own copy from when it mounted |
| KEL-30 | One decision is recorded once | `KellyCalculator.jsx:486-509` | BROKEN | A double click stores two entries, and both count in calibration |
| KEL-31 | A failed journal write is reported | `KellyCalculator.jsx:505`, `KellyEngine.js:673` | BROKEN | With storage full, nothing is saved and nothing on screen changes |
| KEL-32 | The journal records the size on screen | `KellyCalculator.jsx:487-498` | TESTED BUT NOT PROVED | |
| KEL-33 | The journal tab renders whatever is stored | `CalibrationTracker.jsx:338-343` | BROKEN | A stored `{}` throws during render |
| KEL-34 | A re-evaluated probability is in 0–100% | `CalibrationTracker.jsx:203-208` | BROKEN | 500 is stored as 5.0; `min` and `max` do not apply to typed values |
| KEL-35 | A settled Gamma market has `closed: true` and prices of 0/1 or 0.5/0.5 | `KellyEngine.js:943-958` | COULD NOT TEST | Needs the live Gamma API, which is production data |

**KEL-05's assertion was replaced (approved by the owner).** The original test required the
suggested bet to equal the average-cost formula, (estimate − average cost) ÷ (1 − average cost) ×
fraction, at that bet's own cost. That formula is right only when every share costs the same. With
several prices on offer it treats an extra share as costing the average, when it really costs the
dearest price reached. On the test's own book (25 shares at 40c, then 100,000 at 74c, estimate 75%,
$10,000) only a $281 bet satisfied it, while a quarter of the best full bet of $376 is $94. The
replacement compares the full bet with a brute-force search that shares no code with the app, and
checks the fraction and the limits separately. The fraction is judged on the full bet's average cost.

### Module 2: fees, execution cost, yield

Tests: `02-costs.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| FEE-01 | All-in cost rises with price and stays below $1 | `feeCalculator.js:140-143` | PROVED | Enumerated 9,999 ticks (0.0001) × the 6 fee schedules in the catalog table, plus no fee |
| FEE-02 | The three fee units agree; complementary prices pay equal fees | `feeCalculator.js:146-169` | PROVED | Same enumeration, tolerance 1e-12 |
| FEE-03 | A null exponent means "not given" | `feeCalculator.js:101` | BROKEN | `Number(null)` is 0, so the fee at 50c is 7.00c a share, not 1.75c |
| FEE-04 | A fee rate is a fraction | `feeCalculator.js:99-100` | BROKEN | A rate of 700 (basis points) is accepted. It fails safe: cost exceeds $1, so no bet is suggested |
| FEE-05 | A category slug never matches a built-in property | `feeCalculator.js:112` | BROKEN | The slug `constructor` finds `Object`, so a fee-paying market is treated as fee-free |
| EXE-01 | A book with no sellers cannot fill a buy | `executionCost.js:28-46`, `SpreadFrictionEngine.js:71` | TESTED BUT NOT PROVED | Fixed. An empty offer side is reported as unfillable. The sizer shows no bet: nobody is selling |
| EXE-02 | A buy is priced from the asks | `SpreadFrictionEngine.js:71` | TESTED BUT NOT PROVED | Fixed. Only the offers are needed to price a buy. With a 30c offer and no bids, the cost is 30c |
| EXE-03 | Book and quoted price are from the same moment | `executionCost.js:28-37` | TESTED BUT NOT PROVED | Fixed. A price more than 1c above the best offer is no longer filled below that price. The sizer shows no bet while the book is loading, missing, more than 60 seconds old, or more than 1c away from the price, and asks for a reload |
| EXE-04 | The price is a number | `executionCost.js:39-46` | BROKEN | A null price with a 2c spread gives a 1c fill |
| EXE-05 | Cost never falls with order size or beats the best offer | `SpreadFrictionEngine.js:67-177` | TESTED BUT NOT PROVED | 3,000 random books × 6 sizes × 2 sides |
| EXE-06 | Every dollar is spent or reported unfilled | `SpreadFrictionEngine.js:86-122` | TESTED BUT NOT PROVED | 3,000 random books |
| EXE-07 | NO on the YES book costs the same as on the mirrored NO book | `executionCost.js:31` | TESTED BUT NOT PROVED | 3,000 random books |
| SPR-01 | "Within 5c" treats levels exactly 5c away alike | `SpreadFrictionEngine.js:198,202` | BROKEN | Floating point drops the level for 37 of 92 best-bid prices |
| SPR-02 | Book prices are between 0 and 1 | `SpreadFrictionEngine.js:26-33` | BROKEN | A level at price 0 counts as free shares and halves the average fill |
| SPR-03 | Best bid is below best ask | `SpreadFrictionEngine.js:53,231-238` | BROKEN | A crossed book has a negative spread and scores "Clean" |
| SPR-04 | A base rate edge is shown on the side it favours | `SpreadFrictionEngine.js:302` | BROKEN | Gaps under 3c are typed `FAIR` and always shown as a YES edge, priced as YES |
| YLD-01 | A favourite's yield is finite and positive, and falls with price and with time | `yieldUtils.js:28-37` | PROVED | Enumerated 200 ticks from 80c × 7 fee schedules × 365 whole days |
| YLD-02 | Days to resolution do not depend on the local time zone | `yieldUtils.js:40-44` | TESTED BUT NOT PROVED | 4 time zones, with the zone switch confirmed |
| EXC-01 | A stored execution style is `maker` or `taker` | `ExecutionContext.jsx:15-21` | TESTED BUT NOT PROVED | Unknown values fall back to taker |
| FEE-06 | The fee table and formula match what Polymarket charges today | `feeCalculator.js:49-65` | COULD NOT TEST | Needs the live fee schedule. Existing tests pin the documented examples only |

### Module 3: portfolio

Tests: `03-portfolio.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| POR-01 | The correlation of two exclusive outcomes is in [−1, 1] and flips sign with the side | `PortfolioEngine.js:874-878` | PROVED | Enumerated all 999 × 999 pairs of 0.001 ticks |
| POR-02 | Value is size × price, P&L is value − cost | `PortfolioEngine.js:238-251,267-287` | TESTED BUT NOT PROVED | 5,000 random positions, wallet and manual |
| POR-03 | Clusters partition the positions, conserve value, and use the same correlation as the pair function | `PortfolioEngine.js:456-470,644-775` | TESTED BUT NOT PROVED | 200 random portfolios of up to 25 positions |
| POR-04 | Every holding's token ID is one of its market's two tokens | `PortfolioEngine.js:126-129` | BROKEN | An unrecognised token is priced as YES. A NO holding bought at 10c shows at 90c |
| POR-05 | Entity names match whole words | `PortfolioEngine.js:291-305` | BROKEN | "virus" gives `us`, "Indiana" gives `india`, "metal" gives `meta`, "under" gives `un`, "Who" gives the WHO |
| POR-06 | Markets with nothing in common are uncorrelated | `PortfolioEngine.js:291-305,460` | BROKEN | "Who will win the Indiana primary?" and "Whole Foods strike before August?" score 0.5, enough to cluster them |
| POR-07 | A portfolio with positions has a value above zero | `PortfolioEngine.js:786-792` | BROKEN | If every position is worth $0 the dashboard says "No Positions" |
| POR-08 | Fetches finish in the order they start | `usePortfolio.js:62-84` | TESTED BUT NOT PROVED | Fixed with POR-11. A reply for a wallet that is no longer connected is ignored |
| POR-09 | No fetch is in flight when the wallet disconnects | `usePortfolio.js:54-59,62-84` | TESTED BUT NOT PROVED | Fixed with POR-11, the same way as POR-08 |
| POR-10 | The cached positions belong to the connected wallet | `usePortfolio.js:87-94`, `PortfolioEngine.js:1221-1244` | TESTED BUT NOT PROVED | Fixed with POR-11. The cache stores the wallet address and is used only for that wallet |
| POR-11 | A failed refresh does not change what you hold | `usePortfolio.js:68-70,78-80` | TESTED BUT NOT PROVED | Fixed. The last known positions stay. The sizer shows no bet and says why until a refresh succeeds |
| POR-12 | A partly fetched portfolio is reported | `PortfolioEngine.js:54-57`, `usePortfolio.js:68-76` | TESTED BUT NOT PROVED | Fixed with POR-11. The error is shown and the sizer shows no bet until the whole portfolio loads |
| POR-13 | Every wallet position's market is in the loaded catalog | `usePortfolio.js:188` | TESTED BUT NOT PROVED | Fixed with POR-11. The holding is kept, at its settlement value once resolved, or else at the price in the wallet reply. With no price at all it shows "price unavailable" and counts $1 a share toward the exposure limit only |
| POR-14 | A holding is in the wallet or entered by hand, not both | `usePortfolio.js:185-189` | BROKEN | It is counted twice |
| POR-15 | Adding a position keeps those added in another tab | `PortfolioEngine.js:1203-1208` | TESTED BUT NOT PROVED | Storage is re-read before each add |
| POR-16 | Stored manual positions are readable when a new one is added | `PortfolioEngine.js:1195-1208` | BROKEN | Unreadable text reads as `[]`, then the add overwrites it |
| POR-17 | Stored manual positions are an array | `PortfolioEngine.js:1197`, `usePortfolio.js:37` | BROKEN | `{}` in storage throws while the app starts |
| POR-18 | Storage has room for another position | `PortfolioEngine.js:1206` | BROKEN | A full quota throws inside the form's submit handler |
| POR-19 | The list has not changed since the index was read | `PortfolioEngine.js:1210-1215` | BROKEN | It removes the wrong position. No UI calls this function today |
| POR-20 | An alert's text is stable, so it identifies the alert | `usePortfolio.js:244-252`, `PortfolioEngine.js:1128-1139` | BROKEN | The text contains the live P&L, so a 1c move brings back a dismissed alert |
| POR-21 | The dismissed-alert list stays small | `PortfolioEngine.js:1256-1260` | BROKEN | It never shrinks: 2,000 dismissals left 2,000 stored entries |
| POR-22 | The table's row order matches the order of `positionSignals` | `PortfolioDashboard.jsx:228,275-279` | BROKEN | Rows are sorted and signals are not. "Time decay is working against this position" appears under a different position |
| POR-23 | A mistaken manual entry can be corrected | `usePortfolio.js:117`, `PortfolioDashboard.jsx` | BROKEN | `removeManualPosition` exists, but nothing in the UI calls it. A typo of 1,000,000 shares stays until site data is cleared |
| POR-24 | Positions arrive grouped by cluster | `CorrelationMatrix.jsx:49-57` | BROKEN | They arrive in holding order, so cluster borders are drawn in the wrong places |
| POR-25 | The form's suggested entry price equals the market price | `MarketRow.jsx:134-148` | TESTED BUT NOT PROVED | 101 prices on both sides, all on 0.001 ticks |
| POR-26 | No price is finer than 0.1c | `MarketRow.jsx:135` | BROKEN | A price of 0.9996 is suggested, and saved, as 100c |
| POR-27 | The user enters a share count | `MarketRow.jsx:146` | BROKEN | An empty field is saved as a 0-share position |
| POR-28 | Field names in `/v2/positions` match `normalizePosition` | `dataApi.js:53-63`, `PortfolioEngine.js:72-88` | COULD NOT TEST | Needs the live Data API, which this audit must not call |

### Module 4: market processing and scoring

Tests: `04-market.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| PRO-01 | YES and NO corrections mirror each other | `FLBEngine.js:17-44` | PROVED | Enumerated 999 ticks × 1 to 40 conditions |
| PRO-02 | A higher price never gets a lower adjusted probability | `FLBEngine.js:17-44` | PROVED | Enumerated 999 ticks, for single-condition markets |
| PRO-03 | Each "and" in the rules is a separate condition | `ResolutionAnalyzer.js:77-81,129-147` | TESTED BUT NOT PROVED | Fixed. "And" counts only in sentences that state a requirement ("must", "requires", "only if" and similar). "Both", "as well as" and similar phrases still count as 3 conditions. The count is a label and feeds no estimate (PRO-04) |
| PRO-04 | The sizer's bet depends on your estimate and the market, not on how the rules are worded | `KellyCalculator.jsx` | TESTED BUT NOT PROVED | Fixed. There is no default bet any more. Six entered estimates give the same bets for two wordings of the same rules |
| PRO-05 | A normal market can reach the 3-point "bias opportunity" level | `FLBEngine.js:4-11,108` | BROKEN | The curve peaks at 2.8 points. Nothing in the app reads the level any more: the correction is kept for research only |
| PRO-06 | Odd or missing fields do not crash processing, and prices are finite or null | `processMarket.js:166-366` | TESTED BUT NOT PROVED | 3,000 markets with random damage |
| PRO-07 | Volume is a readable number | `processMarket.js:207-208` | BROKEN | `n/a` becomes NaN. Every other number uses `safeNum` |
| PRO-08 | Prices are between 0 and 1 | `processMarket.js:189-190` | BROKEN | 55 and 45 are accepted as prices |
| PRO-09 | The first outcome is "Yes" | `processMarket.js:189-190` | BROKEN | `outcomes` is never read. With `["No","Yes"]` the two prices are swapped |
| PRO-10 | `outcomePrices` is JSON text | `processMarket.js:176` | BROKEN | A real array gives null prices, though arrays are accepted for the ID fields |
| PRO-11 | A market without quotes has no spread | `processMarket.js:218-225,399-408` | BROKEN | It gets a spread of 0 and the top spread score: 100, against 72 for a 10c spread |
| PRO-12 | End dates are in the future | `processMarket.js:196` | BROKEN | A market 20 days past its end date shows 0 days left, like one ending today |
| PRO-13 | `daysLeft` is read soon after it is computed | `processMarket.js:195-196` | BROKEN | It is computed once per processing. A day later it is off by one |
| PRO-14 | The viewer's time zone does not change the end date | `processMarket.js:326` | BROKEN | An end of 1 Jan 00:00 UTC shows as 12/31 in New York |
| PRO-15 | Tag names are not JavaScript object keys | `processMarket.js:143` | BROKEN | A tag called `constructor` throws outside the engine guard |
| PRO-16 | At most one of an event's tags sets a fee | `processMarket.js:137-146` | BROKEN | With `crypto` and `geopolitics`, the order decides between 7% and 0% |
| PRO-17 | Category keywords match whole words | `processMarket.js:28-48` | BROKEN | "conflict" is Sports (`nfl`), "Hegseth" is Crypto (`eth`), "Coinbase" is Sports (`nba`), "Apollo" is Politics (`poll`) |
| PRO-18 | The inferred category is right enough to choose a fee | `processMarket.js:88-97,258` | BROKEN | "Will Pete Hegseth leave office?" is charged the 7% crypto rate; with "Smith" it is 5% |
| PRO-19 | The two category classifiers agree | `processMarket.js:28-38`, `categoryPatterns.js:7-17` | BROKEN | 3 of 5 sample questions differ |
| PRO-20 | Volumes are whole dollars | `scoringConfig.js:15-20` | BROKEN | $5,000,000.50 falls between two bands and loses 15 points or more |
| PRO-21 | Day bands cover every value as documented | `scoringConfig.js:35-43` | PROVED | Enumerated 0 to 4,000 days |
| PRO-22 | The edge score is between 0 and 100 | `processMarket.js:463` | BROKEN | Only the top is capped. A thin favourite with no end date scores −5 |
| PRO-23 | An unchanged base rate means an unchanged gap | `processMarket.js:478-481` | BROKEN | After a move from 50c to 90c the gap still reads 20c instead of 60c |
| PRO-24 | Changing `engineConfig.js` changes the engines | `engineConfig.js` | BROKEN | 37 of its 57 constants are never imported. Engines have their own copies |

### Module 5: HTTP and input parsing

Tests: `05-http.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| API-01 | A crawl returns each listed market once | `api.js:82-179` | TESTED BUT NOT PROVED | 730 simulated events over 5 bands, with an unchanging catalog |
| API-02 | A crawl marked complete holds the whole catalog | `api.js:151-156` | BROKEN | An event whose volume crosses a band edge mid-crawl is missed by both bands, and the crawl still says complete |
| API-03 | An HTTP 200 reply has an events list | `api.js:117,129` | BROKEN | `{"error": …}` with status 200 counts as the natural end, so an empty catalog is reported as complete |
| API-04 | Every page returns a new cursor | `api.js:84-130` | BROKEN | One repeated cursor uses all 200 pages, the budget shared with the other bands |
| API-05 | All markets fit the schema | `schemas.js:85-92` | BROKEN | One market with `description: null` turns off validation and number conversion for the entire catalog |
| API-06 | API paths reach the API, not the app's own page | `api.js:108-115` | TESTED BUT NOT PROVED | HTML replies give an empty catalog marked incomplete, with no exception |
| API-07 | Text search finds the market a link names | `api.js:331-342` | BROKEN | A dead link shows up to 5 unrelated markets as the result |
| API-08 | Trailing numbers in a slug carry no meaning | `api.js:308-318`, `detectMarketLink.js:93-104` | BROKEN | A link to `…-above-900` opens the event for `…-above-500` |
| API-09 | The market returned is the market requested | `api.js:266-271` | BROKEN | The ID is not compared, although the condition and token lookups do compare theirs |
| API-10 | Market IDs are plain digits | `api.js:268` | BROKEN | The ID goes into the URL unencoded |
| API-11 | A null result means "not found" | `api.js:269-275` | BROKEN | HTTP 429 and 404 both give null, so callers cannot back off |
| API-12 | An abort means the user cancelled | `api.js:398-400` | BROKEN | A timeout on the first ID type looks the same, so the second type is never tried |
| API-13 | A failed later page keeps the earlier pages | `dataApi.js:86-89,127` | BROKEN | The comment promises this, but a page that is not JSON throws everything away |
| API-14 | A row appears on one page only | `dataApi.js:130` | BROKEN | A position repeated across two pages is counted twice: 200 shares instead of 100 |
| API-15 | Price history arrives oldest first | `api.js:247-253` | BROKEN | It is not sorted, and readers take the last point as the newest |
| API-16 | A rate limit pauses background requests, and the longer pause wins | `dataApi.js:26-39` | TESTED BUT NOT PROVED | 429 then 403, both orders of time checked with a simulated clock |
| API-17 | Finished requests leave no timers | `fetchUtils.js:10-31` | BROKEN | 50 finished requests leave 50 timers running for up to 10 s each |
| API-18 | Finished requests leave no listeners | `fetchUtils.js:20-23` | BROKEN | One listener per request stays on the caller's signal for as long as that signal lives |
| API-19 | A 4 to 8 digit search is a market ID | `detectMarketLink.js:67-69` | BROKEN | Searching for `2026` looks up market number 2026 instead |
| API-20 | Digits are classified by their length alone | `detectMarketLink.js:67-79` | PROVED | Enumerated lengths 1 to 80 for repeated digits 1 to 9 |
| API-21 | Market IDs have at most 8 digits | `detectMarketLink.js:67` | BROKEN | 9 digits match neither ID type |
| API-22 | The event slug is enough to identify a linked market | `detectMarketLink.js:37-43` | BROKEN | The second path segment, which names the market, is dropped |
| API-23 | Each API path has a matching proxy | `apiConfig.js:5-7`, `vite.config.js:8-29` | TESTED BUT NOT PROVED | All three paths, for dev and preview |

### Module 6: live prices and refresh

Tests: `06-live.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| LIV-01 | A live price lies between bid and ask, and YES + NO = 1 | `WebSocketPriceStream.js:334-345`, `RefreshManager.js:584-609` | PROVED | Enumerated all 499,500 pairs bid ≤ ask on 0.001 ticks. Quotes more than 10c apart no longer set the price (LIV-02) |
| LIV-02 | The midpoint of any two-sided book is a fair price | `WebSocketPriceStream.js:334-345` | TESTED BUT NOT PROVED | Fixed. When the bid and offer are more than 10c apart, the last traded price is used. If no trade is known, the last good price stays, is marked out of date, and the sizer shows no bet |
| LIV-03 | Quotes arrive in time order | `PriceUpdateBatcher.js:32-34` | BROKEN | The timestamp is carried but never compared, so an older quote overwrites a newer one |
| LIV-04 | The batcher keeps the latest quote per token and loses none | `PriceUpdateBatcher.js:15-46` | TESTED BUT NOT PROVED | 500 random runs |
| LIV-05 | Polled prices are numbers | `RefreshManager.js:364-372`, `pendingPrices.js:6-14` | BROKEN | Unreadable text becomes NaN and is applied as a price change |
| LIV-06 | Every polled market has a price list | `RefreshManager.js:365-367` | BROKEN | One market with `outcomePrices: "null"` throws, and all updates in that cycle are lost |
| LIV-07 | Every loaded market has a live price | `WebSocketPriceStream.js:31,143-146` | BROKEN | Subscriptions stop at 10,000 tokens (5,000 markets) while the header says "Live". The rest, held markets included, wait for the 10-minute refresh. Partly fixed: markets on screen, and the open one, are now always live (`onScreenMarketsLive.test.js`) |
| LIV-08 | Nothing important arrives while the tab is hidden | `WebSocketPriceStream.js:178-200,280` | BROKEN | Messages are dropped. If the tab returns within 5 minutes, nothing asks for the missed prices |
| LIV-09 | Markets do not resolve while the tab is hidden | `WebSocketPriceStream.js:280,300-302` | BROKEN | The settlement message is dropped and the market still looks open |
| LIV-10 | A dead connection is noticed within 20 s | `WebSocketPriceStream.js:25-26,359-375` | TESTED BUT NOT PROVED | Fixed. The timeout now runs from the first unanswered ping, and the app no longer waits for a dead server to confirm the close (Chromium waits another 60 s for that). Confirmed in real Chromium: reported at 20 s, reconnected at 21 s |
| LIV-11 | A connection that opens is a working one | `WebSocketPriceStream.js:80-82,388-406` | BROKEN | Opening resets the attempt count. A server that accepts and drops 100 times never triggers the polling fallback |
| LIV-12 | Repeated failures to connect lead to polling | `WebSocketPriceStream.js:388-394` | TESTED BUT NOT PROVED | Error status after 10 retries |
| LIV-13 | Subscriptions are not changed while they are being sent | `WebSocketPriceStream.js:163-175,227-259` | BROKEN | A market removed mid-send is subscribed again afterwards |
| LIV-14 | Prices from a full refresh are newer than the live ones | `RefreshManager.js:513-553` | TESTED BUT NOT PROVED | Fixed. The latest live price of each market is kept while the stream is connected and the tab visible, and put back after a full refresh or the Refresh button. The 80c stays |
| LIV-15 | No market resolves during a full refresh | `RefreshManager.js:269,274-293,553` | BROKEN | The refresh reopens it at the old price. Later quotes for it are ignored, so the wrong price stays until the next refresh |
| LIV-16 | No market is discovered during a full refresh | `RefreshManager.js:534-553` | BROKEN | The new market is removed again |
| LIV-17 | If no price changed, nothing changed | `RefreshManager.js:538,564-566,684-717` | BROKEN | New volume and days left are discarded when no price, addition or removal is seen |
| LIV-18 | A complete crawl is never empty | `RefreshManager.js:535,652-656` | BROKEN | An empty crawl marked complete removes all 50 markets. API-03 shows how one can happen |
| LIV-19 | A new load changes the market count by more than 10 | `useAutoRefresh.js:137-149` | BROKEN | Replacing all 50 markets with 50 others leaves the new ones without subscriptions |
| LIV-20 | Every resolution names a winner | `WebSocketPriceStream.js:347-355` | BROKEN | A resolution without one is ignored and the market stays open |
| LIV-21 | A market shows the current price once it is subscribed | `WebSocketPriceStream.js:28-30,331-342` | TESTED BUT NOT PROVED | Added after a check on live data. The order book that Polymarket sends for each subscribed market was ignored, so a quiet market kept the market list's older price until its next quote, after a reconnect too (64.5c while Polymarket had 63.5c). It now sets the price. All 10,000 tokens are requested in 7 seconds (it was 20) |

### Module 7: rate limiting

Tests: `07-rateLimit.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| RAT-01 | A second 429 or 403 never shortens a pause, and a 403 restarts it at 5 minutes | `ApiHealthManager.js:55-88` | PROVED | Enumerated all 4 orders of 429 and 403, at every whole second of the first pause (720 cases) |
| RAT-02 | No new 429 arrives during a pause | `ApiHealthManager.js:63` | BROKEN | A 429 at second 59 is ignored, so requests resume 1 s later |
| RAT-03 | The recovery time shown is the time left | `ApiHealthManager.js:47-49`, `ResultsTable.jsx:410` | BROKEN | Always the full length: still "300s" after 4 of 5 minutes |
| RAT-04 | Listeners never throw | `ApiHealthManager.js:73-85` | BROKEN | Listeners run before the recovery timer is set. One exception leaves order books paused until a reload |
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
| CAT-03 | `processMarket` never throws | `workerManager.js:106-113`, `processMarket.js:232` | BROKEN | The fallback runs the same code again with nothing to catch the second error. One bad market and loading never finishes, although the comment says it always does |
| CAT-04 | A refresh that returns markets returned all of them | `useMarkets.js:73-77,119-130`, `api.js:182-184` | BROKEN | `fetchAllMarkets` drops the "incomplete" flag, so a partly failed manual refresh cut 3 markets to 1 |
| CAT-05 | A refresh that fails entirely keeps the current markets | `useMarkets.js:89-94` | TESTED BUT NOT PROVED | Simulated HTTP 500 on every page |
| CAT-06 | An empty result is worth retrying at once | `useMarkets.js:70-87` | BROKEN | After a 429 the whole crawl is repeated twice, 2 s apart: 15 requests instead of 5 |
| CAT-07 | When refreshes overlap, only the newest is shown | `useMarkets.js:35-37,96-117` | TESTED BUT NOT PROVED | Older reply delivered last |
| CAT-08 | The first partial match is the right market | `useDirectLookup.js:58-79` | BROKEN | A link to `fed-cut-in-march` opens `fed-cut` when that comes first in the list, although the exact market is loaded |
| CAT-09 | A slug that starts the same is the same market | `useDirectLookup.js:70-72` | BROKEN | A link to `btc-above-100k` opens `btc-above-100k-by-june-30` and never asks the API |
| CAT-10 | Every title has some Latin letters or digits | `useDirectLookup.js:74-78` | BROKEN | A title in another script is reduced to nothing, which then matches every link |
| CAT-11 | One link means one market | `useDirectLookup.js:58-72`, `processMarket.js:229` | BROKEN | Markets carry their event's slug, so an event link pins only the first of its 3 markets |

### Module 9: trade flow

Tests: `09-tradeFlow.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| FLO-01 | Imbalances stay within -1 to 1, and Yes plus No volume equals the total | `TradeFlowEngine.js:241-593` | TESTED BUT NOT PROVED | 1,000 random trade lists |
| FLO-02 | A wallet's history says which trades won | `TradeFlowEngine.js:196-209` | BROKEN | Naming an outcome is taken to mean the market has resolved, and nothing says who won. Every trader with 3 or more matching trades shows "0% win rate", and the "relevant expert" label can never appear |
| FLO-03 | Holders without an outcome index hold Yes | `TradeFlowEngine.js:613-615` | BROKEN | A No holder without the field is listed under Yes, although the group names its token |
| FLO-04 | Every trade has a wallet address | `TradeFlowEngine.js:269,364-387` | BROKEN | 30 trades without one count as a single trader and raise the "Single Wallet Dominance" warning |
| FLO-05 | The newest 200 trades are from the last 24 hours | `TradeFlowEngine.js:263-265,537`, `TradeFlowPanel.jsx:256-265` | BROKEN | When there are none, older ones are used and marked `isStaleData`, which no component reads. Trades from 40 days ago are shown as "in the last 24h", with high reliability |
| FLO-06 | A cached analysis is a full one | `batchFetchUtils.js:216-220,286-288`, `TradeFlowPanel.jsx:51-57` | BROKEN | The background fetch stores results without holders or trader histories. The panel shows those for 5 minutes and never asks for the rest |
| FLO-07 | The panel is never reused for another market | `TradeFlowPanel.jsx:76,154,175-179` | BROKEN | Market A's late reply is displayed under market B |
| FLO-08 | `size` is in dollars | `TradeFlowPanel.jsx:102-105` | BROKEN | It is in shares, so a $10 trade of 1,000 shares passes the $1,000 filter and costs an extra request |
| FLO-09 | 100 leaderboard traders are loaded | `TradeFlowEngine.js:88`, `TradeFlowPanel.jsx:399` | BROKEN | 50 are, but the text says "No top-100 leaderboard traders" |
| FLO-10 | Saved wallet histories stay small | `TradeFlowEngine.js:111-135` | TESTED BUT NOT PROVED | Fixed. Histories over 24 hours old are deleted when the app starts and before each save, and at most the 20 newest are kept: about 1.5 MB of the 5 MB. They are only a cache: deleted ones downloaded again from Polymarket came back identical. No other saved data is touched |
| FLO-11 | The flow cache holds 500 markets for 5 minutes, least recently used out first | `TradeFlowEngine.js:718-762` | TESTED BUT NOT PROVED | One run at the limit |
| FLO-12 | A failed request is not mistaken for "no trades" | `TradeFlowEngine.js:40-58` | TESTED BUT NOT PROVED | HTTP 500 compared with an empty list |

### Module 10: analysis engines and cards

Tests: `10-analysis.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| ANA-01 | Time passing never raises the Yes price | `ThetaEngine.js:69-140` | TESTED BUT NOT PROVED | All 0.001 ticks from 0.02 to 0.95, 3 structures, 67 horizons up to 400 days |
| ANA-02 | The projection starts at today's price | `ThetaEngine.js:20-22,174-183` | BROKEN | The daily chance is capped at 50%, so a 60c market with 1 day left is projected at 50c today |
| ANA-03 | Weekly decay is 7 times daily decay | `ThetaEngine.js:134-135`, `ThetaCard.jsx:274` | BROKEN | With 2 days left, a 50c market shows weekly decay of 145c |
| ANA-04 | "Cumulative" markets gain value over time | `ThetaCard.jsx:36-41`, `ThetaEngine.js:90-100` | BROKEN | The badge says "Yes Builds" while the engine and the figures say Yes decays |
| ANA-05 | The decay figure and the chart use the same rate | `ThetaEngine.js:107-109,174` | BROKEN | The 0.85 correction for daily-close markets is applied to the figure only: 3.4c against 3.6c a day |
| ANA-06 | "All" is at most the least likely part, "any" at least the likeliest | `ConjunctionEngine.js:276-298` | TESTED BUT NOT PROVED | 20,000 random cases |
| ANA-07 | Needing more conditions is never likelier | `ConjunctionEngine.js:320` | BROKEN | With correlation at 100% and chances of 10%, 50% and 90%, "1 of 3" gives 10% but "3 of 3" gives 90% |
| ANA-08 | The "fair" chance per condition reproduces the market price | `ConjunctionEngine.js:460-468`, `ConjunctionCard.jsx:264-269` | BROKEN | For a two-step sequence at 50c, the chance shown leads to 36%, not 50% |
| ANA-09 | The sensitivity table follows the correlation slider | `ConjunctionCard.jsx:278,283`, `ConjunctionEngine.js:470` | BROKEN | The heading changes to the new value, the numbers stay at 0.3 |
| ANA-10 | A market has only a few conditions | `ConjunctionEngine.js:79-83,156-171`, `ConjunctionCard.jsx:123` | BROKEN | "218 of 435 House seats" gives 435 conditions, each with its own slider |
| ANA-11 | Durations in the rules are days, weeks or months | `ResolutionAnalyzer.js:236-241,445-447,587-589` | BROKEN | "24 consecutive hours" is treated as 24 days, which raises strictness and warns that Yes may be overpriced |
| ANA-12 | The first date in the text is the deadline | `ResolutionAnalyzer.js:344-360,396` | BROKEN | "Between January 1 and December 31, 2027" shows January 1 as the deadline |
| ANA-13 | Any length of time is a period the event must last | `ResolutionAnalyzer.js:41-48,163-175` | BROKEN | "Results are expected within 2 weeks" makes it a 14-day continuous market |
| ANA-14 | The strictness score is between 0 and 100 | `ResolutionAnalyzer.js:217-293` | TESTED BUT NOT PROVED | 20,000 random rule sets |
| ANA-15 | 20 resolved markets mean the download worked | `BaseRateEngine.js:194-198` | BROKEN | A download cut short by a rate limit at 100 of 5,000 is kept for 24 hours. The comment says this must not happen |
| ANA-16 | A closed market has a settled price | `BaseRateEngine.js:274-280` | BROKEN | Prices of `["0","0"]` count as "No" |
| ANA-17 | A base rate is between 0 and 1, and the gap is price minus rate | `BaseRateEngine.js:286-380` | TESTED BUT NOT PROVED | 2,000 random histories |
| ANA-18 | More volume never means more expected edge | `VolumeEfficiencyEngine.js:27-68,113-196` | TESTED BUT NOT PROVED | $1 to $1bn in steps of about 1.2%, and every tick at 37 volumes |
| ANA-19 | The confidence on the base rate card is the base rate's own | `BaseRateEngine.js` | PROVED | Enumerated all 27 combinations of suggestion, confidence and price-correction side. The correction no longer raises or lowers it |

### Module 11: batch fetching and caches

Tests: `11-caches.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| CAC-01 | A failing market does not hold up the ones after it | `batchFetchUtils.js:30,258-260` | BROKEN | The gap filler always takes the first 3 rows with no spread. If those keep failing, later rows are never tried: 20 passes, 60 requests, all for the same 3 |
| CAC-02 | A request slot is always given back | `batchFetchUtils.js:114-139` | TESTED BUT NOT PROVED | 5,000 random batches with failures, cancellations and rate limits |
| CAC-03 | A finished download is used | `batchFetchUtils.js:124` | BROKEN | If the user scrolls while a book is loading, the book is thrown away and requested again later |
| CAC-04 | The spread in the table is recent | `batchFetchUtils.js:31-32,49-51` | BROKEN | Once found it is never looked up again, except by opening the market |
| CAC-05 | Moving off a row cancels its prefetch | `hoverPrefetchUtils.js:84,100-105` | BROKEN | The book request is not given the cancel signal. It runs on and holds its slot |
| CAC-06 | The same book is not downloaded twice at once | `useFetchWithCache.js:61-90` | BROKEN | Opening a row while its hover prefetch is running sends a second request |
| CAC-07 | Expired panel data is removed | `useFetchWithCache.js:9-20` | BROKEN | It is removed only when the same key is read again, so memory grows with every market opened or hovered |
| CAC-08 | Nothing is served after its lifetime | `useFetchWithCache.js:14` | TESTED BUT NOT PROVED | Checked 1 ms either side of the limit for 4 lifetimes |
| CAC-09 | Each timeframe has its own cache key | `detailPanelData.js:12-31` | PROVED | Enumerated all 6 timeframes and the book key |
| CAC-10 | No history converts to Yes prices point by point | `detailPanelData.js:38-41` | TESTED BUT NOT PROVED | Every 0.001 tick; prices can be finer |
| CAC-11 | Every history point has a price | `detailPanelData.js:40` | BROKEN | A point with `null` becomes a Yes price of 100% |

### Module 12: filtering, sorting and formatting

Tests: `12-filters.test.js`

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| FIL-01 | Price times 100 is exact | `filterAndSort.js:62-67` | BROKEN | 0.29 * 100 is slightly under 29, so a 29c market is hidden by a "29c and up" range. Also affects 7, 14, 28, 55, 56, 57 and 58c |
| FIL-02 | Every market has a price | `filterAndSort.js:61-68` | BROKEN | Markets without one pass every price range. An existing test expects this |
| FIL-03 | The top of a slider means "no limit" | `filterAndSort.js:60,70`, `filterDefaults.js:3,9,12` | BROKEN | By default, markets with over $50M volume or more than 365 days left are hidden, and the sliders cannot be set to show them |
| FIL-04 | Every filter in the panel does something | `FilterPanel.jsx:425-453` | BROKEN | "Flow Direction", "Leaderboard Active" and "Relevant Expert Active" are never read. Neither is "Show portfolio fit" |
| FIL-05 | Every sort option sorts | `filterAndSort.js:161-162` | BROKEN | "Wallet Flow Imbalance" reads `_flowImbalance`, which nothing sets |
| FIL-06 | Conjunction types can be combined | `filterAndSort.js:104-110` | BROKEN | "None" overrides the other ticked types |
| FIL-07 | Sorting is right with missing values | `filterAndSort.js:130-174` | TESTED BUT NOT PROVED | 15 of the 17 options, both directions, 300 random lists |
| FIL-08 | Lower-casing the search text does not change what it matches | `App.jsx:247`, `filterAndSort.js:41` | BROKEN | "İstanbul" does not find "İstanbul", because its lower-case form has an extra character |
| FIL-09 | Any text can be searched for | `filterAndSort.js:40-42` | TESTED BUT NOT PROVED | 50,000 random strings |
| FIL-10 | A slider is always moved by mouse or touch | `DualRangeSlider.jsx:210-240,261-266` | BROKEN | With the arrow keys the box shows the new value but the filter is never applied |
| FIL-11 | The lower thumb stays below the upper one | `DualRangeSlider.jsx:201-221` | BROKEN | Dragged past it while both are at the same value, it stays there and no longer matches its box |
| FIL-12 | Leaving a box reports a change only if there was one | `DualRangeSlider.jsx:164-173` | BROKEN | It always does. The table then treats the filters as new and closes the open market (see module 13) |
| FIL-13 | The volume box shows the volume in use | `formatters.js:48-53`, `DualRangeSlider.jsx:52-63` | BROKEN | At 268 of 1,001 positions it shows a rounded one, for example "$10K" for $9,800 |
| FIL-14 | "Reset filters" appears whenever a filter is on | `filterDefaults.js`, `FilterPanel.jsx` | TESTED BUT NOT PROVED | Fixed. The only filter without a default, "Positive edge after fees only", is gone. The test turns on every tick box and button of the panel, one at a time |
| FIL-15 | The debounced value is the last one typed | `useDebounce.js:3-12` | TESTED BUT NOT PROVED | 2,000 random runs |
| FIL-16 | Rounding does not reach the next unit | `formatters.js:6-11` | BROKEN | $999,990 is shown as "$1000.0K" |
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
| UI-05 | A price flash stays with its market | `usePriceFlash.js:25-48` | BROKEN | After a re-sort, the market now in that row flashes |
| UI-06 | A row is redrawn when anything it shows changes | `MarketRow.jsx:383-413` | BROKEN | Changes to spread, fee, end date (yield) or link alone are ignored, so the old value stays |
| UI-07 | The last point of the price history is the newest price | `MarketDetailPanel.jsx:125-133,149-161` | TESTED BUT NOT PROVED | Fixed. Only a newly downloaded history can update the price, never one from the 60-second cache. The live 70c stays. On live data a newly downloaded history was minutes old too (it showed 32.5c while Polymarket had 19.5c), so it now counts only for a market without a live price: `livePriceWins.test.js` |
| UI-08 | The panel shows live prices | `MarketDetailPanel.jsx:153-161` | BROKEN | Once the history has loaded, the panel's "Share Price", yields and header stay at its last point while the table and the sizer move on |
| UI-09 | No card ever fails | `App.jsx:424-434` | BROKEN | One error boundary covers the whole table, so a fault in one card replaces every market with an error message |
| UI-10 | Odd data from the API does not crash the panel | `MarketDetailPanel.jsx`, all cards | TESTED BUT NOT PROVED | 1,000 random markets with missing or strange fields |
| UI-11 | The order book table shows the best prices, in any input order | `OrderBookTable.jsx:13-40` | TESTED BUT NOT PROVED | 500 random books |
| UI-12 | The search box is empty before a paste | `App.jsx:233-239` | BROKEN | Pasting "tariffs" after "trump " leaves only "tariffs" |

### Module 14: developer tooling

Tests: `14-tooling.test.js`. None of this ships to users.

| ID | Invariant relied on | Where | Label | Result |
|---|---|---|---|---|
| DEV-01 | The same seed gives the same markets | `helpers/prng.js`, `helpers/fixtures.js:19-80` | TESTED BUT NOT PROVED | 20 seeds, 200 markets each |
| DEV-02 | The made-up base rates have the shape the app uses | `helpers/fixtures.js:137-158`, `processing.bench.js:49-82`, `memory.bench.js:47-60` | BROKEN | They do not, so none of 200 markets is enriched and these benchmarks time an early return |
| DEV-03 | The made-up trades have the fields the app reads | `helpers/fixtures.js:106-120`, `tradeFlow.bench.js` | BROKEN | They use `maker_address`; the app reads another field, so every market has one wallet |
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
| X-02 | Same as X-01 | Edge score, fair-price gap, theta and fee shown in a row belong to the price in that row | `MarketRow.jsx`, `App.jsx:169-186` | BROKEN | After a move from 85c to 50c the row shows the new price next to the old gap and theta |
| X-03 | `App.jsx` applied price updates only to markets in the catalog | A market opened from a link gets live prices like any other | `App.jsx:196-202`, `useDirectLookup.js:117` | TESTED BUT NOT PROVED | Fixed. The markets on screen, one opened from a link included, are always subscribed, and their prices are applied to the link's market too: `onScreenMarketsLive.test.js`. On live data the app had kept 86.5c while Polymarket was at 55c |
| X-05 | The panel passes the order book of the selected side | The book is the Yes book | `MarketDetailPanel.jsx:382`, `SpreadFrictionCard.jsx:81-88` | BROKEN | With "No" selected, "Buy Yes" shows 81c where it costs 21c. The labels are swapped; the sizer is not affected because it is told the side |
| X-06 | `spread` is the best offer minus the best bid; the price can be a last trade outside the middle | The price is the midpoint, so price plus half the spread is the best offer | `processMarket.js:219-220`, `executionCost.js:39-42` | BROKEN | Price 30c, bid 20c, offer 60c: the estimated cost is 50c although the 60c offer is known |
| X-07 | `spread` comes from the real bid and ask when both are known | `spread` is an estimate from the overround | `processMarket.js:219-222`, `SpreadFrictionCard.jsx:45-55` | BROKEN | A real 2c spread is shown as "~2.0c, estimated from overround" |
| X-08 | A failed refresh returns an empty portfolio (POR-11) | `totalValue` is what you hold | `usePortfolio.js:68-70`, `KellyEngine.js:545-557` | TESTED BUT NOT PROVED | Fixed with POR-11. After the same HTTP 503 the sizer still allows $0 |
| X-09 | Entity names match inside other words (POR-05) | A correlation above 0.5 is real | `PortfolioEngine.js:291-305`, `KellyEngine.js:603-616` | BROKEN | A $100 bet is cut to $90 because "Indiana" and "virus" share an entity with the new market |
| X-10 | The number of loaded markets changes often | A change in that number means a new catalog | `usePortfolio.js:87-99` | BROKEN | 10 catalog additions cause 10 portfolio downloads |
| X-11 | Validation coerces and checks fields | Processing reads the same values either way | `schemas.js:15-34,83-90`, `processMarket.js` | TESTED BUT NOT PROVED | 3,000 random markets, clock frozen |
| X-12 | The worker returns a structured clone | Nothing is lost in the copy | `analysisWorker.js:10`, `workerManager.js:151` | TESTED BUT NOT PROVED | 3,000 random markets |
| X-13 | Processing assigns a category | The filter offers every category | `processMarket.js:50`, `FilterPanel.jsx` | TESTED BUT NOT PROVED | 3,000 random markets |
| X-14 | An HTTP 200 error reply is a complete, empty crawl (API-03) | A complete crawl is the whole catalog | `api.js`, `RefreshManager.js:652-656` | BROKEN | End to end: every loaded market is removed |
| X-15 | A lookup by ID returns whatever market the server sent (API-09) | It is the market that was asked for | `api.js:266-273`, `KellyEngine.js:976-988` | BROKEN | A reply for another, settled market resolves the journal entry |
| X-16 | A live price is the midpoint of any two-sided book (LIV-02) | A live price is what a holding is worth | `WebSocketPriceStream.js:334-345`, `usePortfolio.js:185-189` | TESTED BUT NOT PROVED | Fixed with LIV-02. The holding stays at $50 |
| X-17 | Order sizes are in shares | Total depth can be compared across markets | `VolumeEfficiencyCard.jsx:108-121`, `VolumeEfficiencyEngine.js:126-134` | BROKEN | Two books holding $600 each get different adjustments, because one is priced at 1c and the other at 50c |
| X-18 | Past markets are filed with one category list | Open markets are looked up with the same list | `BaseRateEngine.js:231,295`, `processMarket.js:29-48` | BROKEN | 3 of 8 sample questions differ. World Cup markets are filed under Other and looked up under Sports |

Hand-offs came from a list of all 46 pairs of modules where one imports from the other, plus the
props `App` passes on. That list was read by hand, so a mismatch in one of them could have been
missed. These hand-offs were already tested in Phase 2:

| Hand-off | Tests |
|---|---|
| Fees and order book into sizing | FEE-01, FEE-02, EXE-01 to EXE-07, KEL-05 |
| Server replies into processing | PRO-07 to PRO-10, PRO-15, API-05 |
| Rules analysis into the sizer | PRO-03, PRO-04 |
| Price history into the table and the sizer | UI-07, UI-08, API-15, KEL-22, CAC-10 |
| Full refresh into the live catalog | LIV-14 to LIV-19 |
| Live prices into rows | UI-05, UI-06 |
| Pasted links into the loaded catalog | CAT-08 to CAT-11, API-07, API-08, API-22 |
| Base rates into processing | PRO-23, ANA-15 to ANA-17 |
| Background fetches into the trade flow panel | FLO-06 |
| Portfolio analysis into its table | POR-22, POR-24 |
| Rate limiting into every caller | RAT-05 to RAT-08, CAC-01, CAC-02 |
| Filters into the table | UI-04, FIL-12 |
| Shared browser storage | FLO-10, KEL-31, POR-18 |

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

### A. Wrong bet size, cost or holding value in ordinary use

| ID | Invariant | Trigger | How | Intentional? | Command |
|---|---|---|---|---|---|
| X-06 | The price is the midpoint, so price plus half the spread is the best offer | Yes | Until the order book loads, or if it fails to | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "X-06"` |
| LIV-15 | No market resolves during a full refresh | Yes | A market resolves during a full refresh | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-15"` |
| LIV-07 | Every loaded market has a live price | Yes | More than 5,000 markets loaded | Yes for the cap, no for showing "Live" | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-07"` |
| LIV-08 | Nothing important arrives while the tab is hidden | Yes | Leave the tab for under 5 minutes | Possibly: pausing is deliberate, the missing catch-up is not | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-08"` |
| UI-08 | The panel shows live prices | Yes | Keep a panel open while the price moves | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "UI-08"` |
| X-02 | Edge score, fair-price gap, theta and fee shown in a row belong to the price in that row | Yes | Any price move | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "X-02"` |
| X-05 | The book is the Yes book | Yes | Select "No" in the panel | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "X-05"` |
| KEL-13 | "Max Position" limits the position | Yes | Bet again on a market already held | Possibly: a comment says "any single bet", the label says "Max Position" | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-13"` |
| POR-14 | A holding is in the wallet or entered by hand, not both | Yes | Enter by hand a position the wallet also holds | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-14"` |
| X-09 | A correlation above 0.5 is real | Yes | Hold any market with a matching letter sequence | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "X-09"` |
| POR-05 | Entity names match whole words | Yes | Same; this is the cause of X-09 | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-05"` |
| POR-06 | Markets with nothing in common are uncorrelated | Yes | Same | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-06"` |
| POR-23 | A mistaken manual entry can be corrected | Yes | Mistype a manual position | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-23"` |
| POR-26 | No price is finer than 0.1c | Yes | Add a market priced finer than 0.1c | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-26"` |
| CAC-04 | The spread in the table is recent | Yes | Scroll back to a market later | Yes: `batchFetchUtils.js:31-32` | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAC-04"` |
| KEL-29 | All open sizers share saved settings | Yes | Change settings in a second browser tab | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-29"` |

### B. Wrong bet size, cost or holding value, only with unusual data

| ID | Invariant | Trigger | How | Intentional? | Command |
|---|---|---|---|---|---|
| PRO-09 | The first outcome is "Yes" | Unusual | The API lists "No" first | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-09"` |
| KEL-23 | Outcome 0 is YES | Unusual | Same | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-23"` |
| PRO-08 | Prices are between 0 and 1 | Unusual | The API sends prices outside 0 to 1 | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-08"` |
| FEE-03 | A null exponent means "not given" | Unusual | A fee schedule with a null exponent | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FEE-03"` |
| FEE-05 | A category slug never matches a built-in property | Unusual | A category named like a JavaScript built-in | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FEE-05"` |
| PRO-18 | The inferred category is right enough to choose a fee | Unusual | A fee-paying market with no schedule, type, category or tags | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-18"` |
| PRO-16 | At most one of an event's tags sets a fee | Unusual | Two fee tags and no fee schedule | Possibly: a comment calls it "currently safe" | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-16"` |
| POR-04 | Every holding's token ID is one of its market's two tokens | Unusual | A token ID that is not one of the market's two | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-04"` |
| X-15 | It is the market that was asked for | Unusual | The server returns a different market | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "X-15"` |
| API-09 | The market returned is the market requested | Unusual | Same; this is the cause of X-15 | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-09"` |
| API-14 | A row appears on one page only | Unusual | Positions shift between pages | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-14"` |
| SPR-02 | Book prices are between 0 and 1 | Unusual | A book level priced at 0 | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "SPR-02"` |
| SPR-03 | Best bid is below best ask | Unusual | A crossed book | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "SPR-03"` |
| LIV-03 | Quotes arrive in time order | Unusual | Quotes arrive out of order | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-03"` |
| LIV-05 | Polled prices are numbers | Unusual | Unreadable price text | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-05"` |
| API-15 | Price history arrives oldest first | Unusual | The API sends history out of order | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-15"` |
| KEL-22 | Price history arrives oldest first | Unusual | Same | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-22"` |
| KEL-14 | Stored settings are numbers | Unusual | Damaged browser storage | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-14"` |
| FEE-04 | A fee rate is a fraction | Unusual | A fee rate in basis points; fails safe | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FEE-04"` |
| PRO-07 | Volume is a readable number | Unusual | Volume sent as text such as "n/a" | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-07"` |
| PRO-10 | `outcomePrices` is JSON text | Unusual | Prices sent as an array | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-10"` |
| EXE-04 | The price is a number | No | Every caller checks the price first | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "EXE-04"` |
| KEL-03 | Estimate and price are numbers | No | No caller passes NaN | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-03"` |
| KEL-04 | `side` is exactly `YES` or `NO` | No | Every caller passes YES or NO | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-04"` |
| KEL-28 | A sizer instance shows only one market | No | The table closes a panel before opening the next (UI-03) | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-28"` |
| KEL-10 | The outcomes passed in are the whole event | No | `MultiOutcomeKelly` is not used anywhere | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-10"` |
| CAC-11 | Every history point has a price | No | `api.js:250` removes points without a price | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAC-11"` |

### C. Saved data lost or wrong

| ID | Invariant | Trigger | How | Intentional? | Command |
|---|---|---|---|---|---|
| KEL-31 | A failed journal write is reported | Yes | Record a bet once storage is full | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-31"` |
| POR-18 | Storage has room for another position | Yes | Add a position once storage is full | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-18"` |
| KEL-17 | An open entry stays until resolved or deleted | Yes | Record a 201st bet | Yes for the cap; there is no notice | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-17"` |
| KEL-19 | Auto-resolution never overwrites a manual outcome | Yes | Resolve an entry while the automatic check runs | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-19"` |
| KEL-30 | One decision is recorded once | Yes | Double-click "record" | Possibly: a second bet is allowed | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-30"` |
| KEL-34 | A re-evaluated probability is in 0–100% | Yes | Type a number over 100 | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-34"` |
| POR-27 | The user enters a share count | Yes | Submit the form with no size | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-27"` |
| KEL-16 | Saving never destroys an unreadable journal | Unusual | Damaged browser storage | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-16"` |
| POR-16 | Stored manual positions are readable when a new one is added | Unusual | Same | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-16"` |
| KEL-15 | The stored journal is an array | Unusual | Same | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-15"` |
| KEL-33 | The journal tab renders whatever is stored | Unusual | Same | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-33"` |
| POR-17 | Stored manual positions are an array | Unusual | Same | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-17"` |
| KEL-20 | Every due entry is eventually looked up | Unusual | 20 entries whose lookups always fail | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-20"` |
| KEL-21 | The clock never moves backwards | Unusual | The computer clock was set ahead | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-21"` |
| KEL-25 | The same P(YES) lands in the same bucket from either side | Yes | Estimate 10% or 20% from the No side | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-25"` |
| POR-20 | An alert's text is stable, so it identifies the alert | Yes | Dismiss an alert, then the price moves | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-20"` |
| POR-21 | The dismissed-alert list stays small | Yes | Dismiss many alerts over time | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-21"` |
| POR-19 | The list has not changed since the index was read | No | No UI calls it | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-19"` |

### D. Missing, stale or wrong markets

| ID | Invariant | Trigger | How | Intentional? | Command |
|---|---|---|---|---|---|
| CAT-09 | A slug that starts the same is the same market | Yes | Paste a link whose name starts like a loaded one | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAT-09"` |
| CAT-08 | The first partial match is the right market | Yes | Same, with the exact market also loaded | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAT-08"` |
| X-14 | A complete crawl is the whole catalog | Unusual | The server answers 200 with an error | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "X-14"` |
| LIV-18 | A complete crawl is never empty | Unusual | Same; this is the cause of X-14 | Yes in part: "a complete crawl is authoritative" | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-18"` |
| API-03 | An HTTP 200 reply has an events list | Unusual | Same | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-03"` |
| CAT-03 | `processMarket` never throws | Unusual | One market with a non-text category | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAT-03"` |
| CAT-04 | A refresh that returns markets returned all of them | Yes | A manual refresh that partly fails | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAT-04"` |
| API-02 | A crawl marked complete holds the whole catalog | Yes | An event crosses a volume band during the crawl | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-02"` |
| LIV-09 | Markets do not resolve while the tab is hidden | Yes | A market resolves while the tab is hidden | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-09"` |
| LIV-20 | Every resolution names a winner | Yes | A 50/50 settlement | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-20"` |
| LIV-11 | A connection that opens is a working one | Unusual | A server that accepts and then drops connections | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-11"` |
| LIV-16 | No market is discovered during a full refresh | Yes | A market is found during a full refresh | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-16"` |
| LIV-13 | Subscriptions are not changed while they are being sent | Yes | A market is removed while subscribing | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-13"` |
| LIV-19 | A new load changes the market count by more than 10 | Yes | A manual refresh that swaps markets | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-19"` |
| LIV-17 | If no price changed, nothing changed | Yes | A quiet full refresh | Possibly: skipped to save work | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-17"` |
| LIV-06 | Every polled market has a price list | Unusual | One market with a null price list | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-06"` |
| UI-09 | No card ever fails | Unusual | A card throws; UI-10 found no input that does | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "UI-09"` |
| API-08 | Trailing numbers in a slug carry no meaning | Yes | A link that differs only in its last number | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-08"` |
| API-07 | Text search finds the market a link names | Yes | A dead link | Possibly: text search is a last resort | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-07"` |
| API-22 | The event slug is enough to identify a linked market | Yes | A link to one market of an event | Possibly: the event is the target | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-22"` |
| CAT-11 | One link means one market | Yes | A link to an event with several markets | Possibly | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAT-11"` |
| API-19 | A 4 to 8 digit search is a market ID | Yes | Search for a year | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-19"` |
| CAT-10 | Every title has some Latin letters or digits | Yes | A loaded title in a non-Latin script | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAT-10"` |
| FIL-03 | The top of a slider means "no limit" | Yes | Default filters | Possibly: a default range, though no setting shows them | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FIL-03"` |
| FIL-01 | Price times 100 is exact | Yes | Set a price range at one of the 8 values | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FIL-01"` |
| FIL-10 | A slider is always moved by mouse or touch | Yes | Move a slider with the keyboard | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FIL-10"` |
| FIL-02 | Every market has a price | Yes | Any market without a price | Yes: an existing test requires it | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FIL-02"` |
| PRO-12 | End dates are in the future | Yes | A market past its end date | Possibly: clamped to 0 on purpose | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-12"` |
| PRO-13 | `daysLeft` is read soon after it is computed | Yes | Keep the app open overnight without a refresh | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-13"` |
| PRO-14 | The viewer's time zone does not change the end date | Yes | View from another time zone | Possibly: local dates | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-14"` |
| PRO-15 | Tag names are not JavaScript object keys | Unusual | A tag named `constructor` | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-15"` |
| API-05 | All markets fit the schema | Unusual | One market that fails the schema | Possibly: falls back to raw data on purpose | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-05"` |
| API-04 | Every page returns a new cursor | Unusual | The server repeats a cursor | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-04"` |
| API-13 | A failed later page keeps the earlier pages | Unusual | A later page is not JSON | No: a comment promises the opposite | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-13"` |
| API-12 | An abort means the user cancelled | Unusual | The first lookup times out | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-12"` |
| API-11 | A null result means "not found" | Yes | A rate limit during a lookup | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-11"` |
| API-10 | Market IDs are plain digits | Unusual | Damaged browser storage | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-10"` |
| API-21 | Market IDs have at most 8 digits | No | Market IDs have not reached 9 digits | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-21"` |
| FIL-12 | Leaving a box reports a change only if there was one | Yes | Same; this is the cause of UI-04 | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FIL-12"` |
| RAT-02 | No new 429 arrives during a pause | Yes | A second rate limit during a pause | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "RAT-02"` |
| RAT-07 | The limit is not hit while a request waits for a slot | Yes | A rate limit while requests wait | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "RAT-07"` |
| RAT-08 | All order book requests go through the slots | Yes | Open markets while the table loads | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "RAT-08"` |
| RAT-09 | Recovery returns to the previous limit | Yes | Recover from a rate limit | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "RAT-09"` |
| RAT-05 | Gamma and the CLOB share one rate limit | Yes | A rate limit from the market server | Possibly: `RefreshManager.js:345-347` describes one shared manager | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "RAT-05"` |
| CAT-06 | An empty result is worth retrying at once | Yes | A rate limit on first load | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAT-06"` |
| CAC-01 | A failing market does not hold up the ones after it | Yes | Three visible rows whose books keep failing | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAC-01"` |
| RAT-04 | Listeners never throw | No | No listener throws today | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "RAT-04"` |

### E. Misleading analysis

| ID | Invariant | Trigger | How | Intentional? | Command |
|---|---|---|---|---|---|
| FLO-05 | The newest 200 trades are from the last 24 hours | Yes | A market with no trades in 24 hours | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FLO-05"` |
| FLO-02 | A wallet's history says which trades won | Yes | Any trader with 3 or more matching trades | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FLO-02"` |
| FLO-06 | A cached analysis is a full one | Yes | Open a market the table has already scanned | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FLO-06"` |
| X-18 | Open markets are looked up with the same list | Yes | World Cup, Dogecoin and similar questions | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "X-18"` |
| PRO-19 | The two category classifiers agree | Yes | Same; this is the cause of X-18 | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-19"` |
| PRO-17 | Category keywords match whole words | Yes | Names that contain a keyword | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-17"` |
| ANA-15 | 20 resolved markets mean the download worked | Yes | A rate limit while base rates load | No: a comment says this must not happen | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "ANA-15"` |
| ANA-11 | Durations in the rules are days, weeks or months | Yes | Rules that count hours | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "ANA-11"` |
| ANA-13 | Any length of time is a period the event must last | Yes | Rules that mention any length of time | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "ANA-13"` |
| ANA-10 | A market has only a few conditions | Yes | "218 of 435 seats" | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "ANA-10"` |
| ANA-12 | The first date in the text is the deadline | Yes | Rules with a start and an end date | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "ANA-12"` |
| ANA-08 | The "fair" chance per condition reproduces the market price | Yes | Sequential conditions | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "ANA-08"` |
| ANA-07 | Needing more conditions is never likelier | Yes | Set correlation to 100% | Possibly: an approximation | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "ANA-07"` |
| ANA-09 | The sensitivity table follows the correlation slider | Yes | Move the correlation slider | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "ANA-09"` |
| ANA-03 | Weekly decay is 7 times daily decay | Yes | 1 or 2 days left | Possibly: a simple rate | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "ANA-03"` |
| ANA-02 | The projection starts at today's price | Yes | Priced above 50c with 1 day left | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "ANA-02"` |
| ANA-04 | "Cumulative" markets gain value over time | Yes | "Cumulative" markets | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "ANA-04"` |
| ANA-05 | The decay figure and the chart use the same rate | Yes | Daily-close markets | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "ANA-05"` |
| ANA-16 | A closed market has a settled price | Unusual | A void market with prices 0 and 0 | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "ANA-16"` |
| PRO-11 | A market without quotes has no spread | Yes | A market without quotes | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-11"` |
| PRO-20 | Volumes are whole dollars | Yes | Volume between two bands | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-20"` |
| PRO-22 | The edge score is between 0 and 100 | Yes | A thin favourite with no end date | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-22"` |
| PRO-23 | An unchanged base rate means an unchanged gap | Yes | A price moves, then base rates arrive again | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-23"` |
| PRO-05 | A normal market can reach the 3-point "bias opportunity" level | No | The app no longer uses the correction | Possibly: a strict threshold | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-05"` |
| POR-22 | The table's row order matches the order of `positionSignals` | Yes | Sort the portfolio table | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-22"` |
| POR-07 | A portfolio with positions has a value above zero | Yes | Every position is worth $0 | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-07"` |
| SPR-04 | A base rate edge is shown on the side it favours | Yes | A base-rate gap under 3c | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "SPR-04"` |
| SPR-01 | "Within 5c" treats levels exactly 5c away alike | Yes | 37 of 92 best-bid prices | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "SPR-01"` |
| X-07 | `spread` is an estimate from the overround | Yes | Any row before its book loads | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "X-07"` |
| X-17 | Total depth can be compared across markets | Yes | Markets priced near 0 or 100c | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "X-17"` |
| UI-06 | A row is redrawn when anything it shows changes | Yes | Spread, fee or end date changes | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "UI-06"` |
| KEL-08 | Later milestones fall on later dates | Yes | Open the re-evaluation list | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-08"` |
| KEL-07 | The sensitivity table contains your own estimate | Yes | An estimate of 2% or less, or 98% or more | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "KEL-07"` |
| FLO-03 | Holders without an outcome index hold Yes | Unusual | Holder data without an outcome | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FLO-03"` |
| FLO-04 | Every trade has a wallet address | Unusual | Trades without a wallet | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FLO-04"` |
| FLO-07 | The panel is never reused for another market | No | The table closes a panel before opening the next (UI-03) | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FLO-07"` |

### F. Display, wasted work, developer tools

| ID | Invariant | Trigger | How | Intentional? | Command |
|---|---|---|---|---|---|
| FIL-04 | Every filter in the panel does something | Yes | Use any of the four controls | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FIL-04"` |
| FIL-05 | Every sort option sorts | Yes | Sort by "Wallet Flow Imbalance" | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FIL-05"` |
| FIL-06 | Conjunction types can be combined | Yes | Tick "None" with another type | Possibly | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FIL-06"` |
| FIL-11 | The lower thumb stays below the upper one | Yes | Drag one thumb past the other | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FIL-11"` |
| FIL-08 | Lower-casing the search text does not change what it matches | Yes | Search for text with a Turkish İ | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FIL-08"` |
| UI-12 | The search box is empty before a paste | Yes | Paste into a search box that has text | Possibly: paste starts a new search | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "UI-12"` |
| UI-05 | A price flash stays with its market | Yes | The table re-sorts during a flash | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "UI-05"` |
| FIL-13 | The volume box shows the volume in use | Yes | Set certain volume values | Possibly: rounded for display | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FIL-13"` |
| FIL-16 | Rounding does not reach the next unit | Yes | Volumes just under a million | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FIL-16"` |
| FLO-09 | 100 leaderboard traders are loaded | Yes | Open trade flow | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FLO-09"` |
| FLO-08 | `size` is in dollars | Yes | Trades at low prices | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "FLO-08"` |
| POR-24 | Positions arrive grouped by cluster | Yes | Hold several clusters | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "POR-24"` |
| RAT-03 | The recovery time shown is the time left | Yes | Any pause | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "RAT-03"` |
| X-10 | A change in that number means a new catalog | Yes | Markets are added while a wallet is connected | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "X-10"` |
| CAC-03 | A finished download is used | Yes | Scroll while books load | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAC-03"` |
| CAC-05 | Moving off a row cancels its prefetch | Yes | Move the mouse across rows | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAC-05"` |
| CAC-06 | The same book is not downloaded twice at once | Yes | Click a row soon after pointing at it | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAC-06"` |
| CAC-07 | Expired panel data is removed | Yes | A long session | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "CAC-07"` |
| API-17 | Finished requests leave no timers | Yes | Normal use | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-17"` |
| API-18 | Finished requests leave no listeners | Yes | Normal use | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "API-18"` |
| PRO-24 | Changing `engineConfig.js` changes the engines | Developers | Edit `engineConfig.js` | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "PRO-24"` |
| DEV-05 | The fake server answers the requests the app makes | Developers | `npm run bench` | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "DEV-05"` |
| DEV-02 | The made-up base rates have the shape the app uses | Developers | Same | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "DEV-02"` |
| DEV-03 | The made-up trades have the fields the app reads | Developers | Same | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "DEV-03"` |
| DEV-07 | Baseline values are positive | Developers | `npm run bench:compare` | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "DEV-07"` |
| DEV-06 | A baseline is saved in the repository | Developers | Same | – | `SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "DEV-06"` |

## Totals

- Modules checked: 14 of 14
- Tests: 266 in 16 files (KEL-05 has two)

| Label | Count |
|---|---|
| PROVED | 16 |
| TESTED BUT NOT PROVED | 79 |
| BROKEN | 170 |
| COULD NOT TEST | 3 |
| **Total** | **268** |

Of the 170 BROKEN: 109 can be caused by ordinary use, 44 need unusual conditions, 11 cannot be caused today and 6 affect developers only.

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
