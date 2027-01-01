# Tests

```bash
npm test                 # every test, once
npm run test:watch       # again whenever a file changes
npm test -- marketFacts  # the files with this in their name
npm run lint             # fails on a warning too
```

On each pull request, GitHub runs the lint check and all tests. It also fails when tests or checks change and the description does not say so under the heading "Changes to tests and checks".

## Where a test belongs

Each file in `src/__tests__/` is named after what it tests, and the titles of its tests say what must hold.

| Kind | Where | What is real, and what is made up |
|---|---|---|
| Calculations and rules | `kellyEngine`, `processMarket`, `filterAndSort`, `messages` and most others | Only the module itself |
| The running app, on a made-up website | `appDataStatus`, `appMarketNews`, `appMessages`, `appSavedData`, `appSizerNews`, `missingBooks`, `orderBookReload`, `pricesOnScreen`, `pricesUsed` | The real `App` with its live prices. `fetch` and `WebSocket` answer from `helpers/app.js`. The filter panel and the charts are replaced, and in all but `appDataStatus` the download of the market list (`useMarkets`) too |
| The running app, with parts replaced | `searchEverything`, `estimatesPage`, `backupScreens`, `sizerOrderBook`, `onScreenMarketsLive`, `invariants/15-cross` | The real `App`. Most modules that ask the website are replaced by functions, and in all but `onScreenMarketsLive` the live prices too. `searchEverything` really downloads its list of open markets, from a made-up `fetch` |
| Conditions that the code relies on | `src/__tests__/invariants/`, see [INVARIANTS.md](INVARIANTS.md) | Either |
| The code itself | `onePlaceForPrices`, `silencedWarnings`, `repositoryRules`, `documents`, `onlyFacts`, `correctionTable` | The files of this repository |

`onlyFacts` holds the app to its first rule: it shows, filters by or sorts by something only if that is a measured fact or an exact calculation from facts or from what the user entered. A new number on screen needs a reason under that rule first.

## The made-up website

`src/__tests__/helpers/app.js` runs the real `App` against `site`, which answers like the market website: also with answers that it keeps for 5 minutes, and with closed markets only when it is asked for them.

- Time is made up. `wait(ms)` lets it pass in steps of half a second, because React shows a change at the end of each `act()`. `until(check)` waits for a state: use it, and not a longer `wait`, when the moment does not matter.
- Import the components that load lazily in the test file. Made-up time gives them no real time to load.
- The clock begins at the real time of day. A test that expects a time on screen without its date must first set the clock to noon, or it fails around midnight.
- Another tab is a change of `localStorage` with a `storage` event. A browser that stores nothing is `Storage.prototype.setItem` throwing what a real one throws.

The other helpers are `marketFixtures.js` (a market as the website sends it, and as the app uses it), `dataApiV2Fixtures.js` (trades, holders, positions), `priceCases.js` (one market for each thing that can be shown as a price), `mockLocalStorage.js`, and `invariant.js`.

## What these tests cannot show

They run without a browser, on made-up markets. These checks use a real browser and the real website:

| Question | Check |
|---|---|
| Is every price on screen one that somebody could trade near? | [research/price-check](research/price-check/REPORT.md) |
| Does the search find every open market? | [research/search-coverage](research/search-coverage/REPORT.md) |
| How much memory does a refresh take? | [research/refresh-memory](research/refresh-memory/REPORT.md) |
| Do the README's steps for Linux work? | [research/linux-install](research/linux-install/REPORT.md) |
