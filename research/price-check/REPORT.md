# Does the app show prices that nobody could trade near?

The market website gives, for every market, the best offer to buy and the best offer to sell. The app showed the middle
of the two as the price. Between offers of 11¢ and 13¢ that is a fair price. Between 2¢ and 95¢, or when one of them is
missing, nobody can trade near it.

This check reads every price that the running app shows for 1,000 open markets drawn at random, in a real browser, and
compares it with the website's own offers and trades.

## Results

**The first 1,000 markets**, which were used while the app was changed (December 30, 2026):

| Shown | Master: wrong | Changed app: wrong |
|---|---|---|
| **In any way** | **619 of 1,000** | **0 of 1,000** |
| From a pasted link | 616 of 1,000 | 0 of 1,000 |
| From a pasted link, after a live update | 605 of 1,000 | 0 of 1,000 |
| In the table, from the list alone | 119 of 282 | 0 of 282 |
| In the table, after a live update | 117 of 282 | 0 of 282 |
| In a search, from the list alone | 612 of 1,000 | 0 of 1,000 |
| In a search, after a live update | 605 of 1,000 | 0 of 1,000 |
| While polling | 605 of 1,000 | 0 of 1,000 |

The table at the start holds only markets of events with at least $15,000 of volume: 282 of the 1,000. Master's number
differs by 2 between runs, from 617 to 619: it went on showing the older midpoint after the Spread column had downloaded a
newer order book, and whether that was there in time depends on the moment.

**The second 1,000 markets**, which nobody had looked at before the change was finished and committed. The changed app was
tested on them once:

| Shown | Master: wrong | Changed app: wrong |
|---|---|---|
| **In any way** | **641 of 1,000** | **0 of 1,000** |
| From a pasted link | 632 of 1,000 | 0 of 1,000 |
| From a pasted link, after a live update | 616 of 1,000 | 0 of 1,000 |
| In the table, from the list alone | 109 of 266 | 0 of 266 |
| In the table, after a live update | 100 of 266 | 0 of 266 |
| In a search, from the list alone | 630 of 1,000 | 0 of 1,000 |
| In a search, after a live update | 616 of 1,000 | 0 of 1,000 |
| While polling | 616 of 1,000 | 0 of 1,000 |

**30 minutes on the real website**, with the same build and checker:

The script read 7,044 prices on 275 screens. 6,280 matched the website's own order books and trades at that moment. The
other 764 have these reasons, and none is a wrong price that stayed:

| Prices | Reason |
|---|---|
| 612 | The offers changed while the screen was read. The price was right at most 3 seconds before. 574 of them are in markets that ended within minutes, whose offers change several times a second |
| 128 | The text for the pointer names an earlier reliable price, but not the very last one, which was there for less than a second. The app puts prices on screen once a second, so such a price may never be shown |
| 12 | The app got a newer trade at that moment. Rows that had just come on screen showed the older trade from the website's list for up to 2.4 seconds |
| 8 | One order in market 8109682. The website's list of trades has its average price, 87.4¢, and its live connection the price of its last part, 87¢. The app showed the second |
| 4 | A reliable price came right after the screen was read |

20 markets closed while they were on screen. 1 of the 790 requests for order books was for a closed market.
The website answered that there is none, and the app did not ask again. Which market it was had not been recorded, so the
cause is not proven. The likely one: the app does not take note when a market closes that only the search has found and
that is not on screen. When it comes on screen later, the app asks once.

A second run of 16 minutes recorded such requests, and there were none: 16 markets closed on screen, and 264 order books
were requested. All 370 of its 3,174 prices that did not match had one of the reasons above. Links to 8 markets that had
really closed caused no request either.

## What counts as wrong

The rules, for Yes and for No:

| | The offers | On screen | When the pointer rests on it |
|---|---|---|---|
| 1 | Both exist, 10¢ apart or less | The middle | |
| 2 | Further apart, a trade is known | `2¢ last trade`, with its time if known | The range |
| 3 | Further apart, no trade known | `2¢ to 44.5¢` | |
| 4 | Only sellers, or only buyers | `below 25¢`, or `above 78¢` | The last trade, if known |
| 5 | None | As in 2, or `no price` | |
| 6 | There was a reliable price earlier in the session, but not now | As in 2 to 5 | `was 12¢ at 14:05` |

Each state also needs a sentence that explains it. A price is wrong when the text, the number or the time breaks a rule,
when the explanation is missing, when it carries one of the old labels (“old”, “price out of date”), or when it does not
fit in its place on screen.

## Method

1. **The checker came first** ([rules.mjs](rules.mjs), [reader.mjs](reader.mjs)). It was written from the rules, before the
   app was changed, and imports nothing from the app. It reads the text on screen and what the browser shows for the
   pointer, takes the offers and the last trade from the website's data, and decides.
2. **It had to prove itself** ([02-prove.mjs](02-prove.mjs)): 262 planted errors, 131 each for Yes and No, and 74 correct
   examples, each on made-up pages in 3 places. It flagged all 786 errors, each for the right reason, and accepted all
   222 correct prices. Planted for state 1 to 6: 10, 32, 18, 76, 18 and 108.
3. **The markets** ([01-sample.mjs](01-sample.mjs)): numbers between the lowest and the highest market ID were drawn at
   random until 1,000 open markets were found, so each open market had the same chance, whatever its volume. Saved were
   what the website said about each, its order books, its price history and its newest trades. Who made the trades was
   left out.
4. **The app ran on that saved data** ([03-replay.mjs](03-replay.mjs), [website.mjs](website.mjs)), so that a price that
   changes between two requests can neither cause nor hide an error. Each market was shown in every way that the app has:
   from a pasted link, in the table, in a search, before and after a live update, and while polling. Every market had to
   be read in every way that shows it.
5. **Master** is the app as it was before the change, on the same data with the same checker.
6. **On the real website** ([05-live.mjs](05-live.mjs)), the app ran for 30 minutes in a browser while a script used it like
   a person: tables, searches, pasted links, and markets that ended within minutes. The offers came from the script's own
   requests for the order books, right before and right after it read the screen. A price that did not fit was read again
   until it did, for up to 20 seconds.

The first 1,000 markets were drawn on December 30, 2026 at 06:00 UTC, from 827 events. 611 had never been traded. In terms of
the rules, 394 were in state 1, 68 in 2, 176 in 3, 282 in 4 and 80 in 5. State 6 occurs while the app runs.

## What went wrong on the way

The checker, the rules and the sample were never changed to make a result pass. The program around them, which plays the
website and moves the browser, had six mistakes. After each, the proof and both versions of the app were run again.

| Mistake | Effect | Master | Changed app |
|---|---|---|---|
| It waited for exactly one row after a pasted link, but some links show several | 282 markets were not opened, and counted as wrong | 780 | |
| The website it played went back in time: a list saved before an order book was served again after it | False errors | 621 | 31 |
| It judged a pasted link after 1.3 seconds, but the app puts new prices on screen once a second, and later on a busy computer | One false error | 617 | 1 |
| Rows that were scrolled past before they were drawn were not read | 2 to 5 markets not read in one of the ways | 619 | 0 |
| The same while polling | The 5 that had not been read held one real error, below | 617 | 1 |
| All browsers started at the same moment, so the first price from a link came too late | One false error, on the committed code | 617 | 1 |

The last mistake was not repaired by waiting longer. The links are now opened after the rest, the limit of 2.5 seconds
stayed, and the program says how long the slowest price took: 1.1 seconds.

The real error: the website's list has the last trade of Yes only, without its time. When No was traded later, the app
knew that trade from the list of trades, but went back to the older one of Yes at the next poll (market 8085817: 0.2¢
instead of 0.1¢). It now keeps the newer trade until the list has a price that is news. Tests were written first.

A second error was found on the real website, in a trial before the second 1,000 markets were used: market 7556059 showed
`34¢ last trade`, but its newest trade was at 40.9¢. The app downloaded the trades for ten rows at once and then for two
every 5 seconds, so rows further down showed an older trade for up to half a minute. Now the rows that show a trade come
first, all at once. The saved data cannot show this, because the checker judges a price by what the app has been told.

## Requests for order books that do not exist

A market that has closed has no order book any more. [04-closed.mjs](04-closed.mjs) runs the app on the first 1,000 markets.
Ten of those on screen close, and three stay open without an order book. Then it counts the requests for them:

| | Master | Changed app |
|---|---|---|
| Ten closed markets, in 3 minutes | 20 | 0 |
| Three open markets without an order book, in 3 minutes | 6 | 3, one each |
| Opening a closed market, choosing No, and pressing ↻ | 3 | 0, and ↻ is switched off |

## Run it again

```bash
npm run build -- --outDir /tmp/app
```

```bash
cd research/price-check
```

```bash
node 02-prove.mjs
```

```bash
node 03-replay.mjs first /tmp/app fixed
```

The first command builds the app, the third proves the checker, the last checks the first 1,000 markets again. For the
requests, it is `node 04-closed.mjs /tmp/app`. For the real website, it is `node 05-live.mjs /tmp/app 30 fixed`. New markets
come from `node 01-sample.mjs <name> 1000 <seed> first second` and `node 01-history.mjs <name>`, which ask the website.
