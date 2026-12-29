# Do the app's default estimates beat Polymarket's own prices?

**Verdict: there is not enough data to tell.**

On 34,828 prices from April to December 2026 (8,672 independent groups of markets), the app's estimates and
the market's own prices were equally accurate, as far as this test can see. The app's error was 0.3 per
10,000 worse, and the 95% interval runs from 1.9 worse to 1.3 better.

- **Why so many markets do not settle it.** The app barely moves the price. If its correction were exactly
  right, the gain would be 1.7 per 10,000, and the uncertainty here is ±1.6. If the true difference is
  the −0.3 measured, it would take about 28 times as many independent groups to see it.
- **What can be said.** About 40% of the app's correction showed up in the outcomes, with an interval of −6% to
  88%. The app needs more than 50% to beat the price. So the correction looks too large, but it may
  still be right often enough to help.
- **The suggested bets** returned +1.1% after estimated costs (+0.4% to +1.7%). All of that came from markets
  where no buy and sell had happened close together in the previous day, so nothing shows the price was available.
  Where both were happening, the return was 0.0% (−1.3% to +1.1%).
- **My first result said the app beat the market. I do not think it holds.** It rested on archived
  "prices" that were the middle of nearly empty order books. I repaired them after seeing that result, which is a
  weaker position than getting it right the first time, so [both results are shown](#a-fault-in-the-first-result).

In practice, nothing here supports treating the default estimate as an edge.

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
| Period | Closes at | Horizon | Markets | Groups | Paid 50/50 | Median real lead, days |
|---|---|---|---:|---:|---:|---:|
| Older (fitting) | scheduled end | 1 day | 1,042 | 420 | 1 | 1.0 |
| Older (fitting) | scheduled end | 7 days | 2,246 | 1,105 | 7 | 7.0 |
| Older (fitting) | scheduled end | 30 days | 3,417 | 1,217 | 9 | 30.0 |
| Older (fitting) | actual close | 1 day | 1,537 | 578 | 5 | 1.3 |
| Older (fitting) | actual close | 7 days | 2,322 | 749 | 3 | 7.3 |
| Older (fitting) | actual close | 30 days | 4,166 | 1,396 | 12 | 30.3 |
| Newer (test) | scheduled end | 1 day | 19,049 | 5,616 | 54 | 1.2 |
| Newer (test) | scheduled end | 7 days | 11,858 | 5,825 | 89 | 7.2 |
| Newer (test) | scheduled end | 30 days | 4,073 | 1,321 | 9 | 30.2 |
| Newer (test) | actual close | 1 day | 27,371 | 7,473 | 163 | 1.2 |
| Newer (test) | actual close | 7 days | 12,441 | 3,710 | 21 | 7.2 |
| Newer (test) | actual close | 30 days | 5,386 | 1,657 | 11 | 30.2 |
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
|  | Prices | Groups | Price's error | App's error | App's gain (95% interval) | Share of correction seen (95% interval) |
|---|---:|---:|---:|---:|---:|---:|
| **A. All prices** | 34,828 | 8,672 | 1171.2 | 1171.5 | −0.30 (−1.90 to +1.27) | 0.41 (−0.06 to 0.88) |
| 1 day before | 18,995 | 5,578 | 1195.7 | 1197.1 | −1.38 (−2.90 to +0.09) | −0.03 (−0.62 to 0.54) |
| 7 days before | 11,769 | 5,745 | 1503.9 | 1504.2 | −0.29 (−1.65 to +1.04) | 0.37 (−0.21 to 0.94) |
| 30 days before | 4,064 | 1,319 | 813.9 | 813.2 | +0.76 (−2.95 to +4.30) | 0.65 (−0.07 to 1.32) |
| **B. Only markets trading both ways** | 20,716 | 6,935 | 1533.6 | 1535.3 | −1.71 (−4.87 to +1.31) | 0.00 (−0.93 to 0.88) |
| 1 day before | 12,438 | 3,732 | 1568.9 | 1571.5 | −2.58 (−4.73 to −0.38) | −0.36 (−1.08 to 0.37) |
| 7 days before | 6,943 | 3,963 | 1893.0 | 1892.9 | +0.09 (−1.74 to +1.78) | 0.54 (−0.30 to 1.32) |
| 30 days before | 1,335 | 456 | 1138.8 | 1141.4 | −2.63 (−11.35 to +5.27) | −0.02 (−1.74 to 1.52) |
<!-- /table -->

**Actual close**

<!-- table:headlineClose -->
|  | Prices | Groups | Price's error | App's error | App's gain (95% interval) | Share of correction seen (95% interval) |
|---|---:|---:|---:|---:|---:|---:|
| **A. All prices** | 45,003 | 7,390 | 937.6 | 940.1 | −2.51 (−4.33 to −0.79) | −0.15 (−0.62 to 0.29) |
| 1 day before | 27,208 | 7,361 | 1095.5 | 1096.9 | −1.41 (−2.73 to −0.15) | −0.01 (−0.49 to 0.44) |
| 7 days before | 12,420 | 3,697 | 812.7 | 815.5 | −2.82 (−4.91 to −0.86) | −0.28 (−0.86 to 0.26) |
| 30 days before | 5,375 | 1,654 | 904.7 | 907.9 | −3.29 (−7.23 to +0.39) | −0.13 (−0.89 to 0.57) |
| **B. Only markets trading both ways** | 24,303 | 5,376 | 1213.2 | 1214.1 | −0.97 (−3.83 to +1.78) | 0.27 (−0.41 to 0.93) |
| 1 day before | 17,120 | 4,982 | 1416.0 | 1417.1 | −1.14 (−2.93 to +0.66) | 0.12 (−0.46 to 0.72) |
| 7 days before | 5,491 | 1,521 | 1096.2 | 1097.6 | −1.47 (−5.27 to +2.34) | 0.19 (−0.60 to 1.00) |
| 30 days before | 1,692 | 586 | 1127.3 | 1127.6 | −0.29 (−7.00 to +6.05) | 0.44 (−0.96 to 1.76) |
<!-- /table -->

**Neither side wins.** Both intervals that decide the verdict contain zero (A and B, scheduled end). So does the
second score, log loss: +7.7 per 10,000 in the app's favour, −5.5 to +19.6.

Measured from the actual close, the price did better in A, clearly so, but not in B. This does not decide the
verdict, because that timing works against the app: "by June 30" markets that close early are the ones where the
unlikely thing happened. One row of the first table also favours the price clearly (B, 1 day before).

![Share of the correction that showed up](charts/share-of-correction.svg)

### A fault in the first result

The test as first registered gave the opposite answer: the app **beat** the market, +4.87 per 10,000 (+3.28
to +6.35). Before accepting that I looked at where the gain came from.

Polymarket's price archive stores the middle of the bid and the offer. In a nearly empty market that number
means little: with a bid at 1c and an offer at 49c the archive says 25%, even if every trade was at 2c. Such
errors pull prices towards 50%, and the app's curve pushes them away from 50%. So the app was scoring by
undoing a measurement error, not by beating a price anyone could trade at. Among markets that were trading both
ways, the same archived prices gave the app no gain at all.

The app does not use such midpoints itself: when bid and offer are over 10c apart it takes the last trade
(`src/utils/quotePrice.js`). The repair copies that. The archive has no quote widths, so a quote counts as wide
when the midpoint is over 5c from the last trade: 2,193 of the 34,828 prices.

**I wrote this rule after seeing the first result and the split by trading, but before calculating the repaired
one** (METHOD.md, Deviation 3, commit `d34c3a2`). It changes the verdict, so here is everything it touches:

<!-- table:registered -->
|  | Prices | Groups | Price's error | App's error | App's gain (95% interval) | Share of correction seen (95% interval) |
|---|---:|---:|---:|---:|---:|---:|
| As registered: archived midpoints | 34,828 | 8,672 | 1168.4 | 1163.5 | +4.87 (+3.28 to +6.35) | 1.75 (1.34 to 2.13) |
| … of which trading both ways | 20,716 | 6,935 | 1528.8 | 1530.0 | −1.18 (−4.35 to +1.78) | 0.15 (−0.78 to 1.02) |
| … of which not | 14,112 | 3,323 | 656.7 | 646.1 | +10.57 (+8.67 to +12.47) | 2.79 (2.38 to 3.19) |
| Midpoint over 5c from the last trade | 2,193 | 1,224 | 1279.9 | 1256.7 | +23.18 (+17.83 to +28.11) | 5.43 (4.37 to 6.39) |
| … the same markets at the last trade | 2,193 | 1,224 | 1380.1 | 1398.6 | −18.47 (−29.50 to −9.07) | −9.32 (−14.66 to −4.49) |
| All other markets | 32,635 | 7,855 | 1219.9 | 1218.8 | +1.13 (−0.53 to +2.70) | 0.81 (0.35 to 1.24) |
| **A. Repaired: all prices** | 34,828 | 8,672 | 1171.2 | 1171.5 | −0.30 (−1.90 to +1.27) | 0.41 (−0.06 to 0.88) |
<!-- /table -->

On average the last trade was much nearer the truth in those 2,193 cases: for the side the midpoint called
unlikely, the midpoint said 26%, the last trade 17%, and 17% happened. But it is not better everywhere. Where the
last trade was between 2c and 35c it was too low, and that counts against the app:

<!-- table:wide -->
| Last trade, cheaper side | Prices | Groups | Archived midpoint | Last trade | Happened |
|---|---:|---:|---:|---:|---:|
| 0–2c | 1,425 | 790 | 24.3% | 0.9% | 2.1% |
| 2–5c | 50 | 43 | 30.8% | 3.0% | 13.1% |
| 5–10c | 56 | 51 | 28.3% | 7.4% | 14.4% |
| 10–20c | 137 | 112 | 24.6% | 14.7% | 27.1% |
| 20–35c | 264 | 200 | 40.9% | 26.8% | 51.1% |
| 35–50c | 261 | 201 | 45.8% | 42.6% | 45.4% |
<!-- /table -->

So the repair is a judgement, not a fact. The verdict does not depend on its details: with any version below, the
scheduled-end interval contains zero. Leaving those markets out leans to the app, but not clearly.

<!-- table:repairChecks -->
|  | Prices | Groups | Price's error | App's error | App's gain (95% interval) | Share of correction seen (95% interval) |
|---|---:|---:|---:|---:|---:|---:|
| **Scheduled end: rule used, 5c cut-off** | 34,828 | 8,672 | 1171.2 | 1171.5 | −0.30 (−1.90 to +1.27) | 0.41 (−0.06 to 0.88) |
| 2c cut-off | 34,828 | 8,672 | 1172.0 | 1172.3 | −0.29 (−1.89 to +1.30) | 0.41 (−0.06 to 0.89) |
| 10c cut-off | 34,828 | 8,672 | 1169.8 | 1169.7 | +0.09 (−1.50 to +1.63) | 0.53 (0.07 to 0.97) |
| Last trade for every market | 34,828 | 8,672 | 1171.8 | 1172.0 | −0.22 (−1.85 to +1.38) | 0.44 (−0.04 to 0.91) |
| Wide quotes left out | 32,635 | 7,855 | 1219.9 | 1218.8 | +1.13 (−0.53 to +2.70) | 0.81 (0.35 to 1.24) |
| **Actual close: rule used, 5c cut-off** | 45,003 | 7,390 | 937.6 | 940.1 | −2.51 (−4.33 to −0.79) | −0.15 (−0.62 to 0.29) |
| 2c cut-off | 45,003 | 7,390 | 938.6 | 941.0 | −2.37 (−4.17 to −0.71) | −0.12 (−0.60 to 0.32) |
| 10c cut-off | 45,003 | 7,390 | 936.9 | 939.1 | −2.23 (−4.05 to −0.51) | −0.07 (−0.53 to 0.37) |
| Last trade for every market | 45,003 | 7,390 | 937.7 | 939.9 | −2.22 (−4.01 to −0.51) | −0.08 (−0.54 to 0.37) |
| Wide quotes left out | 42,394 | 6,644 | 913.3 | 914.3 | −0.99 (−2.90 to +0.83) | 0.27 (−0.19 to 0.69) |
<!-- /table -->

These two tables were added after seeing the repaired result. For 540 prices the last trade was too far back to
fetch, and the midpoint was kept.

<details><summary>Price ranges as first registered, favourite's side</summary>

<!-- table:registeredFavourite -->
| Favourite's archived midpoint | Markets | Groups | Market price | App's estimate | Happened | 95% interval | Closer |
|---|---:|---:|---:|---:|---:|---:|---:|
| 50–60% | 4,231 | 3,445 | 54.7% | 54.7% | 56.2% | 54.3% to 58.1% | same |
| 60–70% | 2,760 | 2,143 | 64.4% | 64.6% | 66.9% | 64.4% to 69.3% | app |
| 70–80% | 2,697 | 1,953 | 75.0% | 76.0% | 79.0% | 76.5% to 81.4% | app † |
| 80–85% | 1,451 | 1,063 | 82.5% | 84.4% | 87.4% | 84.3% to 90.0% | app * |
| 85–90% | 1,864 | 1,255 | 87.2% | 89.6% | 93.0% | 90.9% to 94.7% | app † |
| 90–95% | 2,184 | 1,071 | 92.7% | 95.4% | 94.6% | 92.4% to 96.1% | app |
| 95–97% | 1,919 | 951 | 96.0% | 98.2% | 99.1% | 98.1% to 99.6% | app * |
| 97–99% | 3,784 | 1,355 | 98.1% | 99.0% | 99.5% | 98.8% to 99.8% | app * |
| 99–100% | 8,462 | 1,299 | 99.7% | 99.0% | 99.8% | 99.4% to 100.0% | price * |
<!-- /table -->

</details>

### By price range

From the favourite's side, no range from 60% to 95% clearly supports the correction. At 70–80% favourites won less often than the price
said, and the app moves the wrong way. The curve fits best at 95–99%: those favourites won about 99% of
the time, close to the app's number and above the price.

A price exactly on a boundary counts in the higher range. That matters once: 1,466 prices are exactly 1%, so they
fall in 1–3% in the first table and in 99–100% in the favourite's table.

**Scheduled end, all horizons**

<!-- table:ranges -->
| Price range | Markets | Groups | Market price | App's estimate | Happened | 95% interval | Closer |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0–1% | 7,386 | 1,161 | 0.3% | 1.0% | 0.2% | 0.1% to 0.7% | price * |
| 1–3% | 3,711 | 1,858 | 1.4% | 1.0% | 1.5% | 1.0% to 2.3% | price * |
| 3–5% | 1,369 | 714 | 3.8% | 1.7% | 1.8% | 0.7% to 4.5% | app |
| 5–10% | 1,523 | 761 | 6.9% | 4.2% | 6.6% | 4.7% to 9.3% | price * |
| 10–15% | 1,016 | 641 | 12.3% | 9.8% | 11.5% | 8.2% to 15.7% | price |
| 15–20% | 798 | 565 | 17.4% | 15.4% | 16.9% | 12.8% to 21.9% | price |
| 20–30% | 1,342 | 985 | 24.9% | 23.8% | 22.9% | 19.6% to 26.5% | app |
| 30–40% | 1,572 | 1,275 | 35.2% | 35.0% | 34.8% | 31.7% to 38.1% | app |
| 40–60% | 4,196 | 3,429 | 49.6% | 49.6% | 49.4% | 47.5% to 51.3% | same |
| 60–70% | 1,112 | 1,002 | 64.6% | 64.8% | 64.5% | 60.4% to 68.4% | price |
| 70–80% | 931 | 809 | 74.8% | 75.8% | 63.0% | 58.1% to 67.7% | price † |
| 80–85% | 437 | 392 | 82.5% | 84.4% | 83.5% | 77.5% to 88.2% | app |
| 85–90% | 475 | 399 | 87.4% | 89.8% | 87.2% | 81.2% to 91.5% | price |
| 90–95% | 616 | 478 | 92.7% | 95.4% | 95.7% | 92.8% to 97.4% | app * |
| 95–97% | 544 | 435 | 96.0% | 98.1% | 99.4% | 98.1% to 99.8% | app * |
| 97–99% | 918 | 608 | 98.0% | 99.0% | 99.5% | 98.6% to 99.8% | app * |
| 99–100% | 1,036 | 337 | 99.5% | 99.0% | 99.5% | 97.4% to 99.9% | price |
<!-- /table -->

"Closer" says which number is nearer to what happened. `*` = the interval rules out exactly one of
the two; `†` = it rules out both; no mark = it rules out neither.

**The same data, seen from the favourite's side.** The curve is symmetric, so a 10% YES is counted as
a 90% NO.

<!-- table:favourite -->
| Favourite's price | Markets | Groups | Market price | App's estimate | Happened | 95% interval | Closer |
|---|---:|---:|---:|---:|---:|---:|---:|
| 50–60% | 4,173 | 3,416 | 54.7% | 54.7% | 55.7% | 53.8% to 57.6% | same |
| 60–70% | 2,649 | 2,038 | 64.6% | 64.8% | 64.6% | 61.9% to 67.1% | price |
| 70–80% | 2,265 | 1,553 | 74.8% | 75.8% | 70.1% | 66.9% to 73.2% | price † |
| 80–85% | 1,220 | 831 | 82.5% | 84.4% | 83.2% | 79.3% to 86.5% | price |
| 85–90% | 1,489 | 880 | 87.5% | 89.9% | 88.0% | 84.4% to 90.9% | price |
| 90–95% | 2,111 | 995 | 92.8% | 95.5% | 94.2% | 91.9% to 95.8% | app |
| 95–97% | 1,928 | 958 | 96.0% | 98.2% | 99.0% | 98.0% to 99.5% | app * |
| 97–99% | 3,818 | 1,380 | 98.1% | 99.0% | 99.2% | 98.2% to 99.7% | app * |
| 99–100% | 9,268 | 2,066 | 99.4% | 99.0% | 98.9% | 98.4% to 99.3% | app * |
<!-- /table -->

![Favourites: how often they won, minus the price](charts/favourites.svg)

<details><summary>Scheduled end, 1 day before</summary>

<!-- table:rangesH1 -->
| Price range | Markets | Groups | Market price | App's estimate | Happened | 95% interval | Closer |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0–1% | 6,473 | 1,024 | 0.3% | 1.0% | 0.1% | 0.0% to 0.6% | price * |
| 1–3% | 2,413 | 1,449 | 1.3% | 1.0% | 2.0% | 1.3% to 2.9% | price † |
| 3–5% | 669 | 388 | 3.8% | 1.7% | 2.6% | 1.1% to 6.1% | app |
| 5–10% | 780 | 463 | 7.0% | 4.4% | 5.9% | 3.8% to 9.3% | price |
| 10–15% | 559 | 404 | 12.3% | 9.8% | 15.2% | 10.9% to 20.7% | price * |
| 15–20% | 413 | 328 | 17.4% | 15.4% | 19.2% | 14.2% to 25.3% | price |
| 20–30% | 772 | 589 | 25.0% | 24.0% | 23.7% | 19.8% to 28.1% | app |
| 30–40% | 794 | 623 | 35.3% | 35.1% | 34.0% | 29.8% to 38.4% | app |
| 40–60% | 2,121 | 1,552 | 49.8% | 49.8% | 49.4% | 46.8% to 52.0% | same |
| 60–70% | 595 | 529 | 64.6% | 64.8% | 62.2% | 57.2% to 67.0% | price |
| 70–80% | 538 | 480 | 74.8% | 75.8% | 67.3% | 62.0% to 72.2% | price † |
| 80–85% | 233 | 213 | 82.6% | 84.5% | 80.6% | 73.2% to 86.3% | price |
| 85–90% | 265 | 221 | 87.3% | 89.8% | 89.5% | 83.7% to 93.4% | app |
| 90–95% | 378 | 276 | 92.7% | 95.4% | 95.8% | 91.9% to 97.9% | app |
| 95–97% | 281 | 197 | 96.1% | 98.2% | 99.2% | 96.7% to 99.8% | app * |
| 97–99% | 738 | 454 | 98.1% | 99.0% | 99.6% | 98.4% to 99.9% | app * |
| 99–100% | 973 | 290 | 99.5% | 99.0% | 100.0% | 98.7% to 100.0% | price |
<!-- /table -->

</details>

<details><summary>Scheduled end, 7 days before</summary>

<!-- table:rangesH7 -->
| Price range | Markets | Groups | Market price | App's estimate | Happened | 95% interval | Closer |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0–1% | 2,889 | 606 | 0.3% | 1.0% | 0.2% | 0.0% to 1.0% | price |
| 1–3% | 1,765 | 1,167 | 1.3% | 1.0% | 2.0% | 1.3% to 3.2% | price † |
| 3–5% | 539 | 332 | 3.8% | 1.7% | 2.8% | 1.3% to 6.3% | price |
| 5–10% | 578 | 338 | 7.0% | 4.4% | 6.4% | 3.8% to 10.4% | price |
| 10–15% | 359 | 255 | 12.4% | 10.0% | 8.5% | 5.3% to 13.4% | app |
| 15–20% | 280 | 223 | 17.4% | 15.4% | 17.0% | 11.5% to 24.4% | price |
| 20–30% | 500 | 421 | 25.0% | 24.0% | 23.1% | 18.7% to 28.1% | app |
| 30–40% | 721 | 664 | 35.7% | 35.5% | 40.7% | 36.8% to 44.8% | price † |
| 40–60% | 2,102 | 1,965 | 49.4% | 49.4% | 47.9% | 45.7% to 50.2% | same |
| 60–70% | 511 | 495 | 64.2% | 64.4% | 64.7% | 60.0% to 69.2% | app |
| 70–80% | 379 | 351 | 74.8% | 75.8% | 63.6% | 57.8% to 69.1% | price † |
| 80–85% | 151 | 142 | 82.6% | 84.5% | 86.4% | 78.9% to 91.5% | app |
| 85–90% | 177 | 165 | 87.4% | 89.9% | 86.5% | 79.2% to 91.5% | price |
| 90–95% | 215 | 193 | 92.8% | 95.4% | 97.2% | 93.8% to 98.8% | app * |
| 95–97% | 254 | 238 | 96.0% | 98.1% | 99.8% | 98.1% to 100.0% | app * |
| 97–99% | 247 | 236 | 97.9% | 99.0% | 98.7% | 95.9% to 99.6% | app |
| 99–100% | 102 | 88 | 99.5% | 99.0% | 97.8% | 88.7% to 99.6% | app |
<!-- /table -->

</details>

<details><summary>Scheduled end, 30 days before</summary>

<!-- table:rangesH30 -->
| Price range | Markets | Groups | Market price | App's estimate | Happened | 95% interval | Closer |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0–1% | 1,260 | 291 | 0.4% | 1.0% | 0.2% | 0.0% to 1.7% | price |
| 1–3% | 584 | 324 | 1.8% | 1.0% | 0.3% | 0.1% to 1.7% | app * |
| 3–5% | 296 | 210 | 3.9% | 1.8% | 1.3% | 0.3% to 4.8% | app |
| 5–10% | 305 | 198 | 6.8% | 4.1% | 7.1% | 4.1% to 11.8% | price * |
| 10–15% | 166 | 126 | 12.1% | 9.6% | 10.5% | 5.5% to 19.1% | app |
| 15–20% | 137 | 101 | 17.4% | 15.5% | 14.9% | 7.9% to 26.3% | app |
| 20–30% | 175 | 140 | 24.6% | 23.5% | 21.6% | 14.6% to 30.9% | app |
| 30–40% | 141 | 120 | 34.2% | 34.0% | 24.2% | 16.4% to 34.4% | app |
| 40–60% | 215 | 167 | 49.8% | 49.8% | 55.2% | 47.2% to 62.9% | same |
| 60–70% | 107 | 102 | 65.2% | 65.5% | 67.2% | 55.8% to 76.9% | app |
| 70–80% | 118 | 110 | 74.9% | 75.9% | 57.5% | 45.9% to 68.3% | price † |
| 80–85% | 80 | 74 | 82.4% | 84.3% | 83.9% | 72.1% to 91.3% | app |
| 85–90% | 77 | 71 | 87.3% | 89.8% | 86.2% | 74.7% to 93.0% | price |
| 90–95% | 124 | 122 | 92.7% | 95.4% | 95.0% | 89.6% to 97.7% | app |
| 95–97% | 154 | 153 | 96.0% | 98.1% | 99.2% | 96.2% to 99.9% | app * |
| 97–99% | 114 | 108 | 97.9% | 99.0% | 100.0% | 96.6% to 100.0% | app |
| 99–100% | 11 | 11 | 99.6% | 99.0% | 100.0% | 74.1% to 100.0% | price |
<!-- /table -->

</details>

<details><summary>Actual close: all horizons, favourite's side, and each horizon</summary>

All horizons

<!-- table:rangesClose -->
| Price range | Markets | Groups | Market price | App's estimate | Happened | 95% interval | Closer |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0–1% | 10,628 | 1,866 | 0.3% | 1.0% | 0.2% | 0.1% to 0.6% | price * |
| 1–3% | 4,515 | 2,213 | 1.4% | 1.0% | 1.8% | 1.2% to 2.5% | price * |
| 3–5% | 1,843 | 1,013 | 3.8% | 1.7% | 3.6% | 2.2% to 5.9% | price * |
| 5–10% | 1,956 | 980 | 7.0% | 4.3% | 8.7% | 6.6% to 11.3% | price * |
| 10–15% | 1,244 | 757 | 12.2% | 9.8% | 17.2% | 13.0% to 22.3% | price † |
| 15–20% | 941 | 655 | 17.2% | 15.3% | 23.9% | 19.1% to 29.4% | price † |
| 20–30% | 1,589 | 1,060 | 24.8% | 23.7% | 26.9% | 23.4% to 30.6% | price |
| 30–40% | 1,490 | 1,053 | 34.9% | 34.7% | 37.2% | 33.4% to 41.2% | price |
| 40–60% | 3,239 | 2,243 | 49.9% | 49.9% | 51.3% | 48.6% to 53.9% | same |
| 60–70% | 1,122 | 891 | 64.7% | 64.9% | 66.9% | 62.5% to 71.1% | app |
| 70–80% | 1,077 | 861 | 74.9% | 75.9% | 68.3% | 63.4% to 72.8% | price † |
| 80–85% | 576 | 485 | 82.3% | 84.2% | 84.3% | 78.5% to 88.7% | app |
| 85–90% | 675 | 516 | 87.4% | 89.8% | 90.9% | 86.5% to 93.9% | app |
| 90–95% | 890 | 658 | 92.7% | 95.3% | 95.2% | 92.3% to 97.0% | app |
| 95–97% | 772 | 607 | 96.0% | 98.2% | 99.3% | 98.3% to 99.7% | app † |
| 97–99% | 1,339 | 946 | 98.0% | 99.0% | 98.8% | 96.3% to 99.6% | app |
| 99–100% | 1,806 | 820 | 99.6% | 99.0% | 99.6% | 98.8% to 99.9% | price |
<!-- /table -->

Favourite's side

<!-- table:favouriteClose -->
| Favourite's price | Markets | Groups | Market price | App's estimate | Happened | 95% interval | Closer |
|---|---:|---:|---:|---:|---:|---:|---:|
| 50–60% | 3,207 | 2,227 | 54.7% | 54.7% | 54.3% | 51.7% to 57.0% | same |
| 60–70% | 2,558 | 1,647 | 64.7% | 64.9% | 64.7% | 61.6% to 67.7% | price |
| 70–80% | 2,658 | 1,625 | 74.9% | 75.9% | 70.4% | 67.3% to 73.4% | price † |
| 80–85% | 1,500 | 963 | 82.4% | 84.3% | 79.4% | 75.1% to 83.0% | price * |
| 85–90% | 1,902 | 1,070 | 87.5% | 89.9% | 86.4% | 82.8% to 89.3% | price * |
| 90–95% | 2,828 | 1,328 | 92.7% | 95.4% | 92.8% | 90.8% to 94.4% | price * |
| 95–97% | 2,634 | 1,354 | 96.1% | 98.2% | 97.9% | 96.9% to 98.6% | app * |
| 97–99% | 5,031 | 1,939 | 98.1% | 99.0% | 99.0% | 98.0% to 99.5% | app |
| 99–100% | 13,291 | 2,942 | 99.5% | 99.0% | 98.9% | 98.4% to 99.2% | app * |
<!-- /table -->

1 day before

<!-- table:rangesCloseH1 -->
| Price range | Markets | Groups | Market price | App's estimate | Happened | 95% interval | Closer |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0–1% | 10,338 | 1,801 | 0.3% | 1.0% | 0.2% | 0.1% to 0.5% | price * |
| 1–3% | 2,899 | 1,677 | 1.3% | 1.0% | 2.2% | 1.5% to 3.1% | price † |
| 3–5% | 956 | 602 | 3.8% | 1.7% | 3.1% | 1.7% to 5.5% | price * |
| 5–10% | 1,054 | 639 | 7.0% | 4.3% | 7.2% | 4.9% to 10.4% | price * |
| 10–15% | 688 | 491 | 12.3% | 9.9% | 13.9% | 10.1% to 18.7% | price * |
| 15–20% | 521 | 412 | 17.3% | 15.4% | 25.2% | 19.7% to 31.6% | price † |
| 20–30% | 972 | 719 | 25.1% | 24.1% | 23.2% | 19.7% to 27.2% | app |
| 30–40% | 1,003 | 767 | 35.3% | 35.1% | 36.7% | 32.7% to 40.8% | price |
| 40–60% | 2,691 | 1,917 | 49.7% | 49.7% | 49.6% | 47.2% to 51.9% | same |
| 60–70% | 776 | 669 | 64.5% | 64.7% | 62.5% | 57.9% to 67.0% | price |
| 70–80% | 704 | 583 | 74.8% | 75.8% | 69.2% | 64.4% to 73.7% | price † |
| 80–85% | 328 | 294 | 82.6% | 84.5% | 87.8% | 82.3% to 91.7% | app |
| 85–90% | 422 | 335 | 87.4% | 89.9% | 89.7% | 84.7% to 93.2% | app |
| 90–95% | 558 | 407 | 92.8% | 95.4% | 95.6% | 92.3% to 97.6% | app |
| 95–97% | 420 | 303 | 96.0% | 98.1% | 97.8% | 94.9% to 99.1% | app |
| 97–99% | 1,105 | 774 | 98.1% | 99.0% | 98.9% | 97.5% to 99.5% | app |
| 99–100% | 1,773 | 787 | 99.6% | 99.0% | 99.9% | 99.3% to 100.0% | price * |
<!-- /table -->

7 days before

<!-- table:rangesCloseH7 -->
| Price range | Markets | Groups | Market price | App's estimate | Happened | 95% interval | Closer |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0–1% | 4,415 | 923 | 0.3% | 1.0% | 0.4% | 0.1% to 1.0% | price * |
| 1–3% | 2,091 | 1,350 | 1.3% | 1.0% | 2.2% | 1.5% to 3.3% | price † |
| 3–5% | 661 | 402 | 3.8% | 1.7% | 5.6% | 3.3% to 9.5% | price * |
| 5–10% | 739 | 420 | 7.1% | 4.5% | 8.9% | 6.0% to 13.1% | price * |
| 10–15% | 429 | 286 | 12.3% | 9.8% | 14.2% | 9.6% to 20.6% | price |
| 15–20% | 321 | 244 | 17.2% | 15.3% | 24.7% | 17.7% to 33.3% | price † |
| 20–30% | 494 | 371 | 24.6% | 23.5% | 33.1% | 27.3% to 39.5% | price † |
| 30–40% | 413 | 317 | 34.9% | 34.6% | 44.3% | 37.7% to 51.2% | price † |
| 40–60% | 589 | 444 | 50.1% | 50.1% | 52.4% | 47.2% to 57.5% | same |
| 60–70% | 328 | 273 | 64.4% | 64.6% | 66.5% | 59.2% to 73.1% | app |
| 70–80% | 339 | 307 | 75.2% | 76.2% | 63.4% | 56.5% to 69.8% | price † |
| 80–85% | 172 | 147 | 82.4% | 84.3% | 89.5% | 82.5% to 93.9% | app * |
| 85–90% | 208 | 176 | 87.4% | 89.9% | 89.5% | 82.2% to 94.0% | app |
| 90–95% | 309 | 259 | 92.6% | 95.3% | 96.6% | 93.4% to 98.3% | app * |
| 95–97% | 332 | 304 | 96.1% | 98.2% | 100.0% | 98.7% to 100.0% | app † |
| 97–99% | 376 | 333 | 98.0% | 99.0% | 99.4% | 96.9% to 99.9% | app |
| 99–100% | 204 | 181 | 99.5% | 99.0% | 99.7% | 97.3% to 100.0% | price |
<!-- /table -->

30 days before

<!-- table:rangesCloseH30 -->
| Price range | Markets | Groups | Market price | App's estimate | Happened | 95% interval | Closer |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0–1% | 1,681 | 384 | 0.3% | 1.0% | 0.1% | 0.0% to 1.2% | price |
| 1–3% | 732 | 406 | 1.8% | 1.0% | 0.3% | 0.1% to 1.5% | app * |
| 3–5% | 388 | 285 | 3.9% | 1.8% | 2.8% | 1.2% to 6.5% | app |
| 5–10% | 413 | 262 | 6.9% | 4.3% | 9.2% | 6.0% to 13.8% | price * |
| 10–15% | 222 | 168 | 12.1% | 9.6% | 20.7% | 13.7% to 30.2% | price † |
| 15–20% | 172 | 137 | 17.2% | 15.3% | 22.5% | 14.8% to 32.6% | price |
| 20–30% | 271 | 206 | 24.7% | 23.6% | 25.0% | 18.5% to 32.9% | price |
| 30–40% | 190 | 158 | 34.4% | 34.2% | 31.8% | 23.4% to 41.6% | app |
| 40–60% | 295 | 225 | 50.0% | 50.0% | 54.3% | 47.3% to 61.1% | same |
| 60–70% | 150 | 132 | 65.1% | 65.3% | 72.8% | 63.0% to 80.8% | app |
| 70–80% | 165 | 143 | 74.8% | 75.8% | 71.8% | 62.1% to 79.9% | price |
| 80–85% | 105 | 98 | 82.1% | 84.0% | 79.0% | 67.5% to 87.2% | price |
| 85–90% | 115 | 106 | 87.3% | 89.8% | 92.5% | 85.1% to 96.3% | app |
| 90–95% | 151 | 147 | 92.6% | 95.3% | 93.9% | 88.0% to 97.0% | price |
| 95–97% | 176 | 175 | 96.0% | 98.2% | 99.3% | 96.6% to 99.9% | app * |
| 97–99% | 131 | 128 | 97.9% | 99.0% | 97.9% | 92.3% to 99.5% | price |
| 99–100% | 18 | 17 | 99.3% | 99.0% | 96.8% | 76.6% to 99.6% | app |
<!-- /table -->

</details>

### Surprises

Surprises are in every figure above. Some large ones, with the price at the time:

- "Iran x Israel/US conflict ends by April 7?" stood at 0.65% a day before its scheduled end, and settled Yes.
- "Will Bulgaria win Eurovision 2026?" stood at 0.65% a week before, and settled Yes.
- "US x Iran permanent peace deal by June 15, 2026?" stood at 8.5% a week before, and settled Yes.
- "Will Spain win on 2026-06-15?" (against Cabo Verde) stood at 90.5% a week before, and settled No.

Favourites at 90% or more lost 2.0% of the time. The price implied 2.5% and the app 1.7%, so the truth
lay between them. Measured from the actual close they lost 2.4%, just as the price implied. Shares give each group
equal weight. All 2,133 cases of a favourite at 80% or more losing are in `data/surprises.json.gz`.

<!-- table:surprises -->
|  | Favourite priced at | Prices | Lost | Different groups | Share lost | Price implied | App implied |
|---|---|---:|---:|---:|---:|---:|---:|
| Scheduled end | 80% or more | 25,066 | 743 | 417 | 4.21% | 4.71% | 3.68% |
| Scheduled end | 90% or more | 22,180 | 323 | 185 | 1.99% | 2.49% | 1.69% |
| Scheduled end | 95% or more | 19,828 | 164 | 97 | 1.11% | 1.65% | 1.17% |
| Actual close | 80% or more | 35,661 | 1,062 | 534 | 4.70% | 4.41% | 3.45% |
| Actual close | 90% or more | 31,985 | 494 | 267 | 2.43% | 2.44% | 1.69% |
| Actual close | 95% or more | 28,774 | 249 | 142 | 1.40% | 1.58% | 1.16% |
<!-- /table -->

### Does the answer change if the test is cut differently?

No. Much coarser groups and equal weight per market give the same answer. Sports lean to the price and
politics to the app, each just clear of zero; with this many cuts, one or two like that are expected by chance.

Older markets do not support the curve either. The version of it that fits them best is −0.19 times the app's, so
close to no correction at all, and that version did not help on newer markets.

<!-- table:robustness -->
|  | Prices | Groups | Price's error | App's error | App's gain (95% interval) | Share of correction seen (95% interval) |
|---|---:|---:|---:|---:|---:|---:|
| Much coarser groups | 34,828 | 444 | 1171.2 | 1171.5 | −0.30 (−2.54 to +1.39) | 0.41 (−0.44 to 0.85) |
| Equal weight per market | 34,828 | 8,672 | 800.6 | 801.1 | −0.50 (−1.79 to +0.68) | 0.36 (−0.01 to 0.69) |
| Sports only | 11,531 | 6,299 | 1577.7 | 1581.0 | −3.28 (−6.46 to −0.42) | −1.10 (−2.67 to 0.30) |
| Everything but sports | 23,297 | 2,374 | 652.0 | 650.0 | +2.01 (−0.42 to +4.33) | 0.91 (0.41 to 1.38) |
| Prices from 1% to 99% | 23,143 | 8,392 | 1307.4 | 1308.1 | −0.68 (−2.59 to +1.20) | 0.32 (−0.19 to 0.82) |
| Volume by t0 known exactly | 34,385 | 8,663 | 1141.1 | 1141.1 | −0.02 (−1.68 to +1.62) | 0.50 (0.02 to 0.97) |
<!-- /table -->

<details><summary>By category, actual close, and older markets</summary>

By category, scheduled end

<!-- table:category -->
|  | Prices | Groups | Price's error | App's error | App's gain (95% interval) | Share of correction seen (95% interval) |
|---|---:|---:|---:|---:|---:|---:|
| Sports | 11,531 | 6,299 | 1577.7 | 1581.0 | −3.28 (−6.46 to −0.42) | −1.10 (−2.67 to 0.30) |
| Politics | 5,534 | 1,174 | 648.9 | 645.1 | +3.86 (+0.37 to +7.06) | 1.24 (0.57 to 1.85) |
| Culture & tech | 2,837 | 515 | 726.0 | 724.1 | +1.95 (−5.05 to +8.37) | 0.89 (−0.50 to 2.15) |
| Finance & economy | 3,305 | 242 | 859.1 | 866.2 | −7.07 (−15.35 to +0.29) | −1.14 (−2.98 to 0.57) |
| Geopolitics | 3,656 | 223 | 543.5 | 541.4 | +2.09 (−3.86 to +7.48) | 0.96 (−0.36 to 2.13) |
| Crypto | 4,932 | 121 | 502.6 | 503.4 | −0.76 (−8.27 to +5.57) | 0.30 (−1.71 to 2.00) |
| Weather | 377 | 99 | 625.0 | 622.2 | +2.83 (−7.08 to +10.96) | 1.22 (−1.55 to 3.13) |
| Tweets & mentions | 2,623 | 49 | 363.4 | 363.0 | +0.48 (−11.66 to +9.89) | 0.64 (−2.63 to 3.14) |
| Other | 33 | 15 | 817.5 | 823.9 | −6.37 (−47.72 to +17.22) | −1.05 (−11.51 to 4.27) |
<!-- /table -->

Actual close, same cuts

<!-- table:robustnessClose -->
|  | Prices | Groups | Price's error | App's error | App's gain (95% interval) | Share of correction seen (95% interval) |
|---|---:|---:|---:|---:|---:|---:|
| Much coarser groups | 45,003 | 468 | 937.6 | 940.1 | −2.51 (−5.99 to +0.24) | −0.15 (−1.30 to 0.55) |
| Equal weight per market | 45,003 | 7,390 | 674.4 | 676.5 | −2.11 (−3.53 to −0.72) | −0.06 (−0.45 to 0.31) |
| Sports only | 13,077 | 4,312 | 1223.2 | 1229.2 | −6.02 (−9.67 to −2.74) | −1.93 (−3.37 to −0.62) |
| Everything but sports | 31,926 | 3,081 | 681.1 | 682.1 | −1.03 (−3.28 to +1.19) | 0.28 (−0.20 to 0.75) |
| Prices from 1% to 99% | 26,624 | 6,866 | 1115.1 | 1118.0 | −2.82 (−4.84 to −0.81) | −0.13 (−0.57 to 0.32) |
| Volume by t0 known exactly | 44,537 | 7,381 | 910.7 | 913.1 | −2.31 (−4.10 to −0.52) | −0.09 (−0.54 to 0.37) |
<!-- /table -->

Older markets (2024 to March 2026). Not part of the test: whoever wrote the curve could have known them.

<!-- table:older -->
|  | Prices | Groups | Price's error | App's error | App's gain (95% interval) | Share of correction seen (95% interval) |
|---|---:|---:|---:|---:|---:|---:|
| Scheduled end, all horizons | 6,688 | 2,194 | 1034.1 | 1036.6 | −2.46 (−5.31 to +0.25) | −0.19 (−1.00 to 0.57) |
| 1 day before | 1,041 | 419 | 1086.1 | 1092.9 | −6.79 (−13.21 to −0.93) | −1.89 (−4.19 to 0.18) |
| 7 days before | 2,239 | 1,099 | 1372.8 | 1376.7 | −3.94 (−8.24 to +0.06) | −0.90 (−2.39 to 0.52) |
| 30 days before | 3,408 | 1,213 | 643.5 | 640.1 | +3.35 (−0.57 to +7.16) | 1.16 (0.39 to 1.90) |
| Actual close, all horizons | 8,005 | 2,021 | 861.1 | 864.7 | −3.53 (−6.66 to −0.47) | −0.40 (−1.19 to 0.38) |
| Newer markets, curve multiplied by −0.19 | 34,828 | 8,672 | 1171.2 | 1171.5 | −0.32 (−0.61 to −0.02) | −2.19 (−4.66 to 0.32) |
<!-- /table -->

</details>

## 5. The app's suggested bets

The app suggested 8,379 bets on the 34,980 prices, $39 each on average, at an average price of 93%. It
expected +1.30% and got +1.11%. In total: $2,242 on $325,963 staked.

**That profit comes from the quiet markets.** This split was made after seeing the result:

<!-- table:bettingSplit -->
|  | Bets | Groups | Won | App expects | Return on stake (95% interval) |
|---|---:|---:|---:|---:|---:|
| Scheduled end, trading both ways | 5,417 | 1,573 | 93.2% | +1.43% | −0.02% (−1.32% to +1.09%) |
| Scheduled end, not | 2,962 | 1,165 | 96.7% | +1.21% | +1.42% (+0.53% to +2.21%) |
| … not, at double the spread | 956 | 520 | 97.2% | +0.84% | +1.37% (+0.21% to +2.34%) |
| Actual close, trading both ways | 7,021 | 1,913 | 92.6% | +1.43% | −0.41% (−1.52% to +0.63%) |
| Actual close, not | 4,055 | 1,664 | 94.8% | +1.23% | +0.38% (−0.48% to +1.16%) |
| … not, at double the spread | 1,439 | 774 | 94.8% | +0.88% | −0.33% (−1.75% to +0.92%) |
<!-- /table -->

I do not count it as money that could have been made:

- In those markets no buy and sell came within 30 minutes of each other in the previous 24 hours, so there
  is no trade evidence of the bid-offer gap. The gap used is borrowed from markets that did trade.
- Today's order books suggest it is too small there. At 2–5 points from certainty, small markets show 1.37c
  against the 0.75c assumed.
- Measured from the actual close, the profit is no longer clear of zero.

Against that, doubling the assumed gap does not remove it. Strong favourites in quiet markets are the best lead
for the app, and only recorded order books could settle it.

All prices

<!-- table:betting -->
| Scenario | Prices checked | Bets | Groups | Won | App expects | Return on stake (95% interval) | Total profit ÷ total staked |
|---|---:|---:|---:|---:|---:|---:|---:|
| Base: estimated spread, real fee | 34,980 | 8,379 | 2,284 | 94.4% | +1.30% | +1.11% (+0.41% to +1.75%) | +0.69% |
| No spread, no fee | 34,980 | 11,349 | 3,115 | 92.4% | +2.25% | +1.88% (+1.09% to +2.61%) | +1.39% |
| 0.1c spread, real fee | 34,980 | 10,457 | 2,803 | 93.2% | +2.10% | +1.69% (+0.91% to +2.43%) | +1.27% |
| Double spread, real fee | 34,980 | 3,554 | 1,128 | 95.2% | +0.95% | +0.73% (−0.15% to +1.53%) | +0.44% |
| Estimated spread, app's current fee table | 34,980 | 7,798 | 2,196 | 94.8% | +1.22% | +0.95% (+0.25% to +1.56%) | +0.58% |
<!-- /table -->

Only markets trading both ways in the previous 24 hours

<!-- table:bettingTraded -->
| Scenario | Prices checked | Bets | Groups | Won | App expects | Return on stake (95% interval) | Total profit ÷ total staked |
|---|---:|---:|---:|---:|---:|---:|---:|
| Base: estimated spread, real fee | 20,859 | 5,417 | 1,573 | 93.2% | +1.43% | −0.02% (−1.32% to +1.09%) | +0.14% |
| No spread, no fee | 20,859 | 7,437 | 2,307 | 90.9% | +2.40% | +0.27% (−1.31% to +1.75%) | +0.81% |
| 0.1c spread, real fee | 20,859 | 6,762 | 2,000 | 91.8% | +2.23% | +0.03% (−1.61% to +1.44%) | +0.67% |
| Double spread, real fee | 20,859 | 2,598 | 787 | 94.5% | +1.05% | +0.12% (−1.22% to +1.27%) | +0.10% |
| Estimated spread, app's current fee table | 20,859 | 4,975 | 1,491 | 93.6% | +1.35% | −0.22% (−1.54% to +0.92%) | +0.04% |
<!-- /table -->

![Return on the suggested bets](charts/betting.svg)

<details><summary>Actual close, and each horizon</summary>

Actual close

<!-- table:bettingClose -->
| Scenario | Prices checked | Bets | Groups | Won | App expects | Return on stake (95% interval) | Total profit ÷ total staked |
|---|---:|---:|---:|---:|---:|---:|---:|
| Base: estimated spread, real fee | 45,198 | 11,076 | 2,917 | 93.4% | +1.31% | +0.29% (−0.35% to +0.89%) | −0.15% |
| No spread, no fee | 45,198 | 14,724 | 3,674 | 91.8% | +2.23% | +1.02% (+0.31% to +1.70%) | +0.53% |
| 0.1c spread, real fee | 45,198 | 13,660 | 3,405 | 92.4% | +2.09% | +0.82% (+0.10% to +1.54%) | +0.32% |
| Double spread, real fee | 45,198 | 4,951 | 1,516 | 93.9% | +0.95% | −0.57% (−1.48% to +0.30%) | −0.77% |
| Estimated spread, app's current fee table | 45,198 | 10,334 | 2,796 | 93.8% | +1.23% | +0.12% (−0.55% to +0.73%) | −0.22% |
<!-- /table -->

Actual close, only markets trading both ways

<!-- table:bettingTradedClose -->
| Scenario | Prices checked | Bets | Groups | Won | App expects | Return on stake (95% interval) | Total profit ÷ total staked |
|---|---:|---:|---:|---:|---:|---:|---:|
| Base: estimated spread, real fee | 24,455 | 7,021 | 1,913 | 92.6% | +1.43% | −0.41% (−1.52% to +0.63%) | −0.51% |
| No spread, no fee | 24,455 | 9,404 | 2,557 | 90.5% | +2.38% | +0.26% (−0.97% to +1.42%) | +0.18% |
| 0.1c spread, real fee | 24,455 | 8,678 | 2,314 | 91.2% | +2.22% | −0.08% (−1.37% to +1.14%) | −0.05% |
| Double spread, real fee | 24,455 | 3,512 | 1,022 | 93.5% | +1.03% | −1.42% (−3.01% to −0.02%) | −1.01% |
| Estimated spread, app's current fee table | 24,455 | 6,466 | 1,802 | 93.1% | +1.34% | −0.64% (−1.72% to +0.41%) | −0.60% |
<!-- /table -->

Each horizon, base scenario

<!-- table:bettingHorizon -->
| Base scenario | Bets | Groups | App expects | Return on stake (95% interval) |
|---|---:|---:|---:|---:|
| Scheduled end, 1 day | 4,044 | 1,495 | +1.27% | +0.57% (−0.33% to +1.36%) |
| Scheduled end, 7 days | 2,840 | 1,263 | +1.31% | +1.37% (+0.49% to +2.18%) |
| Scheduled end, 30 days | 1,495 | 743 | +1.32% | +1.36% (+0.33% to +2.29%) |
| … trading both ways, 1 day | 3,220 | 1,072 | +1.38% | +0.13% (−1.03% to +1.16%) |
| … trading both ways, 7 days | 1,682 | 715 | +1.45% | +0.72% (−0.86% to +2.17%) |
| … trading both ways, 30 days | 515 | 241 | +1.46% | −0.89% (−3.79% to +1.77%) |
| Actual close, 1 day | 5,547 | 2,146 | +1.27% | +0.02% (−0.80% to +0.77%) |
| Actual close, 7 days | 3,592 | 1,486 | +1.31% | +0.17% (−0.79% to +1.04%) |
| Actual close, 30 days | 1,937 | 930 | +1.35% | +0.67% (−0.32% to +1.59%) |
| … trading both ways, 1 day | 4,380 | 1,503 | +1.35% | −0.22% (−1.26% to +0.79%) |
| … trading both ways, 7 days | 2,017 | 752 | +1.44% | −0.34% (−1.86% to +1.10%) |
| … trading both ways, 30 days | 624 | 292 | +1.50% | −0.66% (−3.19% to +1.63%) |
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
   ($39 on average), but this still flatters the app.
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
| Price distance from 0% or 100%, points | Volume by t0, shares | Used: older markets | Same method, newer markets | Order books today, $50 buy, median | Books today |
|---|---|---:|---:|---:|---:|
| 0–2 | 15–50K | 0.31c | 0.57c | 0.30c | 468 |
| 0–2 | 50–250K | 0.21c | 0.36c | 0.15c | 430 |
| 0–2 | over 250K | 0.15c | 0.16c | 0.05c | 306 |
| 2–5 | 15–50K | 0.75c | 0.80c | 1.37c | 185 |
| 2–5 | 50–250K | 0.50c | 0.49c | 0.95c | 83 |
| 2–5 | over 250K | 0.33c | 0.35c | 0.18c | 37 |
| 5–10 | 15–50K | 1.20c | 0.99c | 1.00c | 127 |
| 5–10 | 50–250K | 0.70c | 0.59c | 0.55c | 48 |
| 5–10 | over 250K | 0.87c | 0.48c | 0.50c | 39 |
| 10–20 | 15–50K | 1.17c | 1.01c | 1.00c | 155 |
| 10–20 | 50–250K | 0.72c | 0.70c | 0.50c | 97 |
| 10–20 | over 250K | 0.76c | 0.54c | 0.50c | 42 |
| 20–35 | 15–50K | 1.15c | 0.75c | 1.50c | 186 |
| 20–35 | 50–250K | 0.92c | 0.66c | 1.00c | 73 |
| 20–35 | over 250K | 0.82c | 0.58c | 0.50c | 26 |
| 35–50 | 15–50K | 1.36c | 0.59c | 1.50c | 152 |
| 35–50 | 50–250K | 0.93c | 0.62c | 0.85c | 58 |
| 35–50 | over 250K | 0.76c | 0.54c | 0.50c | 20 |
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
| Reason | Market-horizons left out |
|---|---:|
| under 15,000 shares by then | 379,519 |
| before open | 50,714 |
| no snapshot | 49,888 |
| stale | 17,778 |
| not settled to 0, 1 or 50/50 | 7 |
| snapshot falls outside the period | 4 |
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

After this study the default estimate and the default bet were taken out of the app; the correction table is kept
for research only. One check, `sizer.check.js`, compares the study's bet with the sizer's default bet, so it needs
the app as it was studied, commit `6868c8a`. There, the command above runs it too:

```bash
git worktree add ../app-as-studied 6868c8a && cd ../app-as-studied && npm ci
```

```bash
python3 research/default-estimate-vs-market/checks/crosscheck.py
```

To collect everything again, run `01-list-markets.mjs` to `06-dataset.mjs` in order with `node`. That downloads
about a million market listings and takes over an hour. Raw downloads go to `raw/`, which git ignores.
