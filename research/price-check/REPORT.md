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
| **In any way** | **617 of 1,000** | **0 of 1,000** |
| From a pasted link | 615 of 1,000 | 0 of 1,000 |
| From a pasted link, after a live update | 605 of 1,000 | 0 of 1,000 |
| In the table, from the list alone | 119 of 282 | 0 of 282 |
| In the table, after a live update | 117 of 282 | 0 of 282 |
| In a search, from the list alone | 611 of 1,000 | 0 of 1,000 |
| In a search, after a live update | 605 of 1,000 | 0 of 1,000 |
| While polling | 605 of 1,000 | 0 of 1,000 |

The table at the start holds only markets of events with at least $15,000 of volume: 282 of the 1,000.

**The second 1,000 markets**, which nobody had looked at before the change was finished: this test runs once the change is
committed, and its result follows here.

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

The first 1,000 markets were drawn on December 30, 2026 at 06:00 UTC, from 827 events. 611 had never been traded. In terms of
the rules, 394 were in state 1, 68 in 2, 176 in 3, 282 in 4 and 80 in 5. State 6 occurs while the app runs.

## What went wrong on the way

The checker, the rules and the sample were never changed to make a result pass. The program around them, which plays the
website and moves the browser, had five mistakes. After each, the proof and both versions of the app were run again.

| Mistake | Effect | Master | Changed app |
|---|---|---|---|
| It waited for exactly one row after a pasted link, but some links show several | 282 markets were not opened, and counted as wrong | 780 | |
| The website it played went back in time: a list saved before an order book was served again after it | False errors | 621 | 31 |
| It judged a pasted link after 1.3 seconds, but the app puts new prices on screen once a second, and later on a busy computer | One false error | 617 | 1 |
| Rows that were scrolled past before they were drawn were not read | 2 to 5 markets not read in one of the ways | 619 | 0 |
| The same while polling | The 5 that had not been read held one real error, below | 617 | 1 |

The real error: the website's list has the last trade of Yes only, without its time. When No was traded later, the app
knew that trade from the list of trades, but went back to the older one of Yes at the next poll (market 8085817: 0.2¢
instead of 0.1¢). It now keeps the newer trade until the list has a price that is news. Tests were written first.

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

The first command builds the app, the third proves the checker, the last checks the first 1,000 markets again. New markets
come from `node 01-sample.mjs <name> 1000 <seed> first second` and `node 01-history.mjs <name>`, which ask the website.
