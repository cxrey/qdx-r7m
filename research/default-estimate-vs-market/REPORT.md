# Do the app's default estimates beat Polymarket's own prices?

@@VERDICT@@

## 1. How the default estimate is calculated

When a market opens in the position sizer, the slider starts at

    estimate = price + correction(price), kept between 1% and 99%

(`modelEstimate`, [`KellyCalculator.jsx:413`](../../src/components/KellyCalculator.jsx);
`getAdjustedProbability`, [`FLBEngine.js:17`](../../src/FLBEngine.js)). The correction is a
fixed table of 23 points with straight lines between them (`FLBEngine.js:4-11`):

| Price | 1% | 5% | 8% | 10% | 20% | 30% | 40–60% | 70% | 80% | 90% | 92% | 95% | 99% |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Correction, points | −0.8 | −2.5 | −2.8 | −2.7 | −1.6 | −0.5 | 0 | +0.5 | +1.6 | +2.7 | +2.8 | +2.5 | +0.8 |

It says that unlikely outcomes are overpriced and favourites underpriced, the "favourite-longshot
bias". Three things follow:

- **The price is the only input.** Category, time left, volume, news and the app's own base
  rates play no part. Two markets at 90% both get 92.7%.
- **It never disagrees about the direction.** The suggested bet is always on the favourite.
  Between 40% and 60% there is no correction and no bet.
- **Below 1% and above 99% the limits take over.** A 0.2% price becomes a 1% estimate.

**Where the numbers come from: nowhere that can be checked.** The table was typed into the first
commit (`3338a63`, 2026-03-28) and has not changed since. Its only explanation is the code comment
"additive adjustments based on prediction market literature". No commit, document or script in the
repository's history names a study, a data set or a fit. It became the sizer's starting estimate in
`a447f3a` (2026-10-26); before that the slider started at the price plus 5 points.
I could not trace it to a published table. Published work does not settle the direction either: search
summaries show one large Polymarket study finding this bias
([Princeton thesis](https://theses-dissertations.princeton.edu/entities/publication/d5708372-5ea3-4252-b669-7f9cee07387c))
and another finding the reverse a week before settlement
([766 million trades](https://arxiv.org/pdf/2612.15568)). I could not open either paper from here, so
treat that as a pointer, not a finding.

## 2. The data

Every closed market came from Polymarket's own listing, whatever its outcome, so surprises are in the data
at their natural rate and none were picked by hand. The listing holds 1,016,695 closed markets that ran for
at least a day and traded at least 1,000 shares.

For each one: the price 1, 7 and 30 days before it closed, the shares traded up to that moment, the last
trade before it, and how it settled. The test uses **all** qualifying markets from 1 April to 21 December
2026. The older period uses a random draw of whole events (5%, 15% and 60% at 1, 7 and 30 days).

<!-- table:sample -->
<!-- /table -->

## 3. The method

Written and committed before any price was compared with any outcome ([METHOD.md](METHOD.md),
commit `34de715`). In short:

- **Two meanings of "closed".** The scheduled end is known in advance, so "7 days before" is a
  moment a trader can act on. The actual close is not: "Will X happen by June 30?" closes early
  only if X happens, so "1 day before it closed" picks out the eve of surprises. **The scheduled
  end decides the verdict; the actual close is reported in full beside it.**
- **Only what was known at the time.** The price is the last archived midpoint at or before the horizon.
  Where the bid and offer were probably more than 10c apart, it is the last trade instead, as in the app.
  A market counts if 15,000 shares (the app's default filter) had traded *by then*, not by the end.
- **Related markets are one group.** All markets on one match, one event, or one story in one
  period (a week of crypto prices, a month of the Middle East) count once. Intervals are 95% and
  come from redrawing whole groups.
- **Old and new are separate.** The app's estimate needs no fitting. Bid-offer costs do, and were
  fitted on markets closed before 1 April 2026. Everything is tested on prices from 1 April 2026.
- **Verdict rule.** Compare squared errors of the price and of the estimate. *Beat*: the whole
  interval favours the app. *Do not beat*: the whole interval favours the price. *Not enough
  data*: it contains zero. The rule is applied to (A) all prices and (B) only markets that were
  trading both ways in the previous 24 hours; a win or a loss needs both.

**Three changes were made after that commit**, all listed in METHOD.md. The test sample was enlarged to every
qualifying market (before any outcome was looked at). The trade window for spreads was capped. And one
matters for the verdict: see "A fault in the first result" below.

## 4. Accuracy

Errors are mean squared errors × 10,000; lower is better. "Share of correction seen" asks how much
of the app's correction really showed up in the outcomes: 1 means the curve is right, 0 means the
price was right, and the app comes out ahead only above 0.5.

**Scheduled end (decides the verdict)**

<!-- table:headline -->
<!-- /table -->

**Actual close**

<!-- table:headlineClose -->
<!-- /table -->

@@ACCURACY@@

![Share of the correction that showed up](charts/share-of-correction.svg)

### A fault in the first result

@@FAULT@@

<!-- table:registered -->
<!-- /table -->

<details><summary>Price ranges as first registered, favourite's side</summary>

<!-- table:registeredFavourite -->
<!-- /table -->

</details>

### By price range

@@RANGES@@

**Scheduled end, all horizons**

<!-- table:ranges -->
<!-- /table -->

"Closer" says which number is nearer to what happened. `*` = the interval rules out exactly one of
the two; `†` = it rules out both; no mark = it rules out neither.

**The same data, seen from the favourite's side.** The curve is symmetric, so a 10% YES is counted as
a 90% NO.

<!-- table:favourite -->
<!-- /table -->

![Favourites: how often they won, minus the price](charts/favourites.svg)

<details><summary>Scheduled end, 1 day before</summary>

<!-- table:rangesH1 -->
<!-- /table -->

</details>

<details><summary>Scheduled end, 7 days before</summary>

<!-- table:rangesH7 -->
<!-- /table -->

</details>

<details><summary>Scheduled end, 30 days before</summary>

<!-- table:rangesH30 -->
<!-- /table -->

</details>

<details><summary>Actual close: all horizons, favourite's side, and each horizon</summary>

All horizons

<!-- table:rangesClose -->
<!-- /table -->

Favourite's side

<!-- table:favouriteClose -->
<!-- /table -->

1 day before

<!-- table:rangesCloseH1 -->
<!-- /table -->

7 days before

<!-- table:rangesCloseH7 -->
<!-- /table -->

30 days before

<!-- table:rangesCloseH30 -->
<!-- /table -->

</details>

### Surprises

@@SURPRISES@@

<!-- table:surprises -->
<!-- /table -->

### Does the answer change if the test is cut differently?

@@ROBUST@@

<!-- table:robustness -->
<!-- /table -->

<details><summary>By category, actual close, and older markets</summary>

By category, scheduled end

<!-- table:category -->
<!-- /table -->

Actual close, same cuts

<!-- table:robustnessClose -->
<!-- /table -->

Older markets (2024 to March 2026). Not part of the test: whoever wrote the curve could have known them.

<!-- table:older -->
<!-- /table -->

</details>

## 5. The app's suggested bets

@@BETS@@

All prices

<!-- table:betting -->
<!-- /table -->

Only markets trading both ways in the previous 24 hours

<!-- table:bettingTraded -->
<!-- /table -->

![Return on the suggested bets](charts/betting.svg)

<details><summary>Actual close, and each horizon</summary>

Actual close

<!-- table:bettingClose -->
<!-- /table -->

Actual close, only markets trading both ways

<!-- table:bettingTradedClose -->
<!-- /table -->

Each horizon, base scenario

<!-- table:bettingHorizon -->
<!-- /table -->

</details>

### Assumptions

Polymarket has no public archive of order books, so every cost below is an estimate.

1. **The archived price is the midpoint** between bid and offer. Checked against trades; it can be the
   middle of a very wide quote.
2. **Fill price = midpoint + half the bid-offer gap.** The gap comes from real trades: a buyer pays the
   offer, a seller gets the bid, so half the difference between a buy and a nearby sell (within 30
   minutes, in the 24 hours before the decision) is the half-spread. Averaged on older markets by price
   and volume, then applied unchanged to newer ones (table below).
3. **The whole bet fills at that price.** No queue, no price impact, no thin books. Bets are small
   (@@STAKE@@ on average), but this still flatters the app.
4. **The app sees the same gap** when it decides, and skips the bet if the edge left is under half a
   point, as it does live. Where the quote was probably over 10c wide there is no bet: the real offer is
   far above the price.
5. **Fees** are each market's own recorded schedule, charged by the app's own fee code on every bet, as
   a taker. Many categories had no fee before spring 2026. One scenario charges today's table to all.
6. **The app's default settings**: $1,000 bankroll, at most a quarter of the Kelly stake (an eighth when
   the edge is under 2 points), at most 20% per bet, at least $5, and no other positions.
7. **Each bet is sized from $1,000.** Wins and losses do not change the next bet, and the 80% total
   exposure limit is not applied across bets.
8. **Bets are held to settlement.** A 50/50 settlement pays 50c. No interest on tied-up money, no gas or
   deposit costs, no unpaid or disputed settlements.
9. **Returns are weighted by group**, like the accuracy scores: at each horizon, every group with at least
   one bet counts once. The last column of the table is the plain total instead.

<details><summary>Half-spreads used, against newer trades and today's order books</summary>

The order books are a snapshot of open markets on 29 December 2026: the cost of a $50 buy of the favourite
above the midpoint. They are a check and were not used in the simulation.

<!-- table:spread -->
<!-- /table -->

‡ Fewer than 10 groups in this cell, so the average for the price band is used.

</details>

## 6. Limits

- **No historical order books**, so quote widths are inferred and fills are assumed.
- **The scheduled end is the one on record today.** A date changed before the market closed cannot be seen.
  Of the questions that state a deadline, 84% match it to within a day.
- **For many sports markets the scheduled end is a week after the match**, so "7 days before" is about match
  time, and at "1 day before" they have already closed.
- **62 markets with a scheduled end in the test period are still unresolved** and are missing.
- **Some archived prices are missing**, mostly in early April 2026.
- **Volume can be faked.** Some markets passed the 15,000-share filter on a few large trades that went back and
  forth between wallets. The app's own volume filter has the same weakness.
- **Nine months of one year.** The result says nothing about other periods.

<details><summary>Prices left out, and why</summary>

<!-- table:drops -->
<!-- /table -->

"Stale" means the last archived price was over 24 hours older than the decision time; "no snapshot", that
there was none; "before open", that the market did not exist yet or had already closed.

</details>

## 7. Run it again

From the repository root, after `npm ci`. The analysis alone needs no network: `data/` holds every price,
outcome, group and fee used.

```bash
npx tsx research/default-estimate-vs-market/07-analyse.mjs
```

```bash
node research/default-estimate-vs-market/08-charts.mjs && node research/default-estimate-vs-market/09-tables.mjs
```

Checks: the study's own tests, then an independent re-calculation in Python (needs numpy).

```bash
npx vitest run --config research/default-estimate-vs-market/checks/vitest.config.js
```

```bash
python3 research/default-estimate-vs-market/checks/crosscheck.py
```

To collect everything again, run `01-list-markets.mjs` to `06-dataset.mjs` in order with `node`. That downloads
about a million market listings and takes over an hour. Raw downloads go to `raw/`, which git ignores.
