# Conditions that the code relies on

These are true of the app as it is now. How they were found, and what was removed or changed, is history:
[INVARIANTS-HISTORY.md](INVARIANTS-HISTORY.md).

The worst that a fault can do here is suggest a wrong bet, show a wrong value or cost, or lose what the user saved.

## Conditions with a test each

They are the titles of the tests in `src/__tests__/invariants/`, one file for each part of the app. To list them:

```bash
npx vitest list src/__tests__/invariants
```

| In the title | Meaning |
|---|---|
| PROVED | The test went through every possible case that the title names. |
| TESTED | Attempts to break it failed. That is evidence, not proof. |
| BROKEN | It does not hold today. The test passes while it fails, and fails once it holds: then change `broken()` to `tested()`, and take it off the list below. |

## Broken today

Two of them can be seen: LIV-07 and API-02. To watch one fail, by its ID:

```bash
SHOW_BROKEN=1 npx vitest run src/__tests__/invariants -t "LIV-07"
```

| ID | What happens |
|---|---|
| LIV-07 | At most 5,000 markets have live prices, besides those on screen, open or held. Sorting or filtering by price uses prices up to 10 minutes old for the others. The app says so above the table |
| API-02 | An event whose volume crosses the edge of a band while the list is downloaded is missed. If it was not loaded before, it is missing until the next refresh, 10 minutes later |
| API-17 | A finished request leaves its timer running for up to 10 seconds |
| API-18 | A finished request leaves a listener on the signal of its caller |
| API-21 | An ID of 9 digits would not be recognized in the search box. There is none yet |
| RAT-02 | A second "too many requests" just before a pause ends does not make it longer |
| RAT-05 | "Too many requests" for the look for new markets, or for prices while there is no live connection, also pauses order books, which come from another server |
| RAT-07 | A request that waits for a slot still goes out when a pause has begun meanwhile |
| RAT-08 | The order book of the open market takes no slot, so the limit on parallel requests does not count it |
| RAT-09 | After a pause, up to 12 requests run in parallel, more than the 8 before it |
| CAC-03 | An order book that arrives after the user has scrolled on is thrown away, and asked for again later |
| CAC-05 | Moving off a row does not stop the download of its order book |
| CAC-07 | What the panel has loaded is removed only when the same thing is read again, so memory grows with each opened market |
| CAC-12 | Opening a row whose price chart is on its way asks for the chart a second time |
| PRO-05 | The correction in `src/FLBEngine.js` never reaches its highest level. Only the study in `research/` uses it |
| DEV-05 | The made-up website of the fetch benchmark does not answer the requests that the app makes |
| DEV-06 | `npm run bench:compare` has no baseline to compare with |
| DEV-07 | `npm run bench:compare` calls a growth from below zero faster |

## Not tested, because only the real website could show it

- A settled market has `closed: true` and prices of exactly 0 and 1, or 0.5 twice.
- The fee formula in `src/feeCalculator.js` is the one that the website uses. The tests check the examples in its documentation.
- The fields of a wallet's positions have the names that `src/dataApi.js` reads.

## Conditions between parts of the app, or outside it

### The market website

| Relied on | If it breaks | Test |
|---|---|---|
| Every open event has a start date. The list is downloaded in ten parts by start date | An event without one is never found. | `openMarkets`: "has every open market once, however old, and whatever its volume" |
| An event that was never traded has no volume at all, so no request may filter or sort by volume | More than half of the open events go missing without a word | `openMarkets`: "has every open market once, however old, and whatever its volume". The made-up website drops them as the real one does |
| The website lets every answer be kept for 5 minutes (`max-age=300`), so a question that must have a fresh answer needs an address of its own. `fetchClosedMarkets` puts the time in it | A market that closed a moment ago is called open for up to 5 minutes, or is said to have left for an unknown reason. | `appMessages`: "closed without a result, and later with one", "is one pop-up at the start". The made-up website keeps its answers as the real one does |
| The website answers for a closed market only when it is asked with `closed=true` | A market that closed is called gone, for an unknown reason | `appMessages`: "a link to a market that has closed is not called empty" |
| A request for the market list has an address of its own each time (`&_=`), as the website lets its answers be kept for 5 minutes | "Last refresh" gives the time of a list that is up to 5 minutes older | `appDataStatus`: "each refresh gets new prices, not an answer that was kept for 5 minutes" |
| Order book requests answer 404 only when the website has no book for the market | A failure is called "no order book", or the other way round | `appSizerNews`: "that the website has no order book is not called a failure" |
| Only the answer 404 means that there is none. Another failure is tried again | An order book that exists is not shown until the next refresh, or a missing one is asked for again | `missingBooks`: "a download that failed is tried again, as before" |
| The website's list has the last trade of Yes only, without a time. The newest trade of either side has its time | "Last trade" is not the last one | `pricesOnScreen`: "has its time once the website said it, whichever side was traded" |
| Each check also asks for a market that is not the user's. A market counts as missing only when that one came back | One bad answer of the website makes all markets "gone" | `marketFacts`: "does not count a check in which the website had nothing of other markets either" |
| After "too many requests", nothing asks the Gamma API for lists until the time is over. The Refresh button is the exception: it is a request by the user | The address of the user is blocked | `openMarketList`, `searchEverything`, `slowDown` |
| The words typed reach no request | The market website learns what is searched for | `searchEverything`: "nothing that was typed is sent" |
| `description` is `null` when it was not downloaded, and `''` when the market has none | The panel says that a market has no rules when it has | `searchEverything`: "shows its rules when it is opened, and says so if they cannot be loaded" |

### Prices

| Relied on | If it breaks | Test |
|---|---|---|
| `yesPrice` and `noPrice` of a market are null unless its offers are no more than 10¢ apart, or it has paid out. `quoteFields()` and `settledFields()` in `src/utils/quotePrice.js` are the only places that set them | A filter, a value, a profit or a bet uses a price nobody can trade near | `wideQuotes`, `invariants/06-live`: LIV-01 |
| Every price of a market on screen comes from `describePrice()` | Two places say different things about one market | `pricesOnScreen`: "an open market shows the same as its row" |
| In an update, null means that there is none, and undefined that nothing is said | An offer that is gone stays on screen, or one that is there disappears | `pricesOnScreen`: "after a live update", "while polling: every state, and “was” with the last reliable price" |
| A newer order book also gives the price, unless the live connection said something later | The Spread column and the price beside it do not agree | `pricesOnScreen`: "an order book that came for the Spread column gives the price too, so the two agree" |
| The trades of rows that show one instead of a price are downloaded before those of all others, and for all such rows on screen. | A row shows an older last trade for up to half a minute | `pricesOnScreen`: "is looked up for the rows that show one before all other rows, however far down they are"; `backgroundFetch`: "markets whose price is their last trade come first, and all of them at once" |
| The age of a price is taken from this computer's clock when it arrives. Only after sleep is the website's time of the quote compared, with itself | A clock that is wrong makes prices look old or new | `dataStatus`: "after the computer slept, until the first new price" |
| `reliablePrice` is saved with each estimate and bet. One without it is from before, and is not changed | An estimate is scored against a price nobody could trade near, without saying so | `pricesUsed`: "those saved before stay exactly as they are, are scored as before, and are marked and counted" |
| A holding without a reliable price counts at the lowest offer to sell, or $1, toward the exposure limit only | The limit allows more than it should | `pricesUsed`: "a holding without a reliable price counts at the lowest offer to sell, or $1 without sellers" |
| Order books are downloaded only through `downloadBook()` in `src/orderBooks.js` | Something asks for an order book that does not exist, or for one that is on its way already | `missingBooks`: all; `orderBookReload`: "whatever asks for it meanwhile" |
| Only `useOrderBook()` decides when the order book of the open market is downloaded, and what is wrong with it | The panel shows another state than the sizer, or a hidden tab goes on asking | `orderBookReload`: all |
| A loader says apart "nothing yet", "newer data on its way" and "newer data failed" (`useFetchWithCache()`), and only the first hides anything | Chart, table and bet disappear at each reload | `useFetchWithCache`: "showing data while newer data loads, and then that"; `orderBookReload`: "takes the place of the old one in chart, table and bet together, and until then all of it stays" |
| Price and order book come from two connections, and prices are drawn once a second. So a price outside the book counts only after 2 seconds (`SETTLE_MS`) | The suggested bet goes and comes whenever the price moves | `orderBookReload`: "and is inside the new book at once does not make the bet flash", "and stays outside after the reload gives no bet, and says why" |
| Every refresh of the market list, by itself or with the button, changes `lastFetch` in `App.jsx` | An open market that gets an order book later never shows it | `missingBooks`: "the website has none for an open market: asked again only after the next list refresh" |

### Results and messages

| Relied on | If it breaks | Test |
|---|---|---|
| Every way to learn of a result (live connection, the wallet's list, the request every 5 minutes, another tab) ends in `settled` in `resultWatch.js`, which marks the market as known before it reports | An event is reported twice | `yourMarkets`: "is told once, however the app learns of it and however often" |
| A market is known by its Gamma ID, its condition ID, or both, and `namesOf` gives every name it has | One market counts as two, and is reported twice | `yourMarkets`: "a market known by its condition ID only is the same market" |
| Only what the app saw without a result is news. A market that was settled when it became the user's is marked as known | The first start, a new wallet or an import causes a flood | `yourMarkets`: "at the first start after the update, old settled markets are not reported", "the settled markets of a wallet that was just connected are not reported", "nor are those that an import brings" |
| The browser gives one tab at a time the lock `pm_messages` (`navigator.locks`) | Two tabs show the same pop-up. Without locks each tab writes at once, and this can happen | `messages`: "report an event once: one pop-up in all, one entry in both histories" |
| A pop-up stays in the stored history as `waiting` until a visible tab shows it | One that came while the app was hidden is never seen | `messages`: "that is closed before it was visible: the message comes at the next start" |
| `listKey` in `App` changes with everything the user can change in the list, and with nothing else | A change by the user is reported as if it had happened by itself, or an event is lost | `appMessages`: "changing a filter closes it, as before", "says how many since when, and \"Show why\" says why" |
| `makeFilter` decides both what is in the list and which reason is given | The reason is not the real one | `listWatch`: "why a market is not in the list" |
| A market that the app knows to be closed is not opened again by an older answer: the look for new markets leaves it out, and a downloaded list has it marked again (`noteClosed`, for an hour) | "This market has resolved" disappears from an open panel, and the sizer suggests a bet again, for up to 10 minutes. | `appMessages`: "an older answer that still has it open does not open it again (known from %s)" |
| A market that a link or a message names is the first in the list, and the table scrolls to it once for each lookup | Clicking a message opens its market out of sight, if the list was scrolled. | `openMarketStaysOpen`: "a market that a link or a message names is shown at the top, however far you had scrolled" |
| A market that left a short list keeps getting live prices, from the moment it left | The line goes on giving an old price as the reason, does not see that the market resolved, and reports one that was back within 10 seconds. | `appMessages`: "a small market, which only the search shows, is still followed after it left" |
| What is known of a market is compared with the website's answer only after it was seen once. The first look is silent | The first start after the update reports every rule and every dispute there is | `marketFacts`: "the first time a market is seen, whatever its state: it was so before" |
| The line about old prices outlasts a connection that is back within 10 seconds (`WAIT_MS`), like the text at the top | The line goes and comes at each reconnect, and the table jumps. | `appDataStatus`: "a connection that is back within 10 seconds does not make the line go and come" |

### Saved data

| Relied on | If it breaks | Test |
|---|---|---|
| A changed result replaces the one that is scored. The earlier one stays in the record with both dates | Saved data is lost, or the score uses a result that no longer holds | `marketFacts`: "scores the estimate with the new result, keeps the earlier one with both dates, and says so", "corrects what the app wrote in the journal, and keeps what was there" |
| Text that cannot be read is copied under another key before anything is saved over it | Saved data is lost | `appSavedData`: "the settings: the defaults are used, until some are saved, and the old text is kept", "the journal and the positions, on their page, unchanged and also after something new was saved" |
| `keepSetting` keeps in memory what the browser refuses, and every reader goes through `readSetting` | The app says that a change holds until it is closed, and it does not | `appSavedData`: "the settings of the sizer", "Auto", "the wallet" |
| `pm_history` and `pm_watched_results` are not data the user entered: they are not exported, and do not count for the backup reminder | An import brings old messages back, or says of a market that its result is known | `backup`: "holds all estimates with their history, the journal, positions and settings, and changes nothing" |
| `pm_market_facts` is not data that the user entered: it is not exported | An import reports old changes again | `backup`: "holds all estimates with their history, the journal, positions and settings, and changes nothing" |

### Development

| Relied on | If it breaks | Test |
|---|---|---|
| React's development build looks for `console.timeStamp` when it loads, and writes nothing without it. This is not documented: check it when React is updated | It writes everything again, and the tab can run out of memory | `renderLog`: "is nothing" |
| `main.jsx` imports `reactLog.js` before React | React calls a function that is gone, and the page stays empty | `renderLog`: "is nothing" |
