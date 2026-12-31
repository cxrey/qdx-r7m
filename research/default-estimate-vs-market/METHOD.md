# Method: does the app's default estimate beat Polymarket's price?

Written on 2026-12-29 and committed before any price was compared with any outcome.
Later changes, if any, are listed at the end under "Deviations"; nothing above that
heading is edited after the first commit.

**Seen before writing this:** the app's code; market metadata (dates, volume, tags, fee
schedules) and counts; API behaviour on a few hundred markets (what a history price is,
how trades are listed). No calibration, error score or betting result.

## 1. What is tested

The number the position sizer shows before the user touches the slider
(`modelEstimate` in `src/components/KellyCalculator.jsx`):

    estimate = clamp(price + curve(price), 1%, 99%)

`curve` is the fixed table `CORRECTION_CURVE` in `src/FLBEngine.js`. The estimate depends
on the price and nothing else. It is compared with the market price itself.

The app's own functions are imported and run, not re-written, except for the two short
helpers inside the React component that are not exported (`modelEstimate`, `defaultSide`);
those are copied and checked against the rendered component.

## 2. Decision times

Horizons: 1, 7 and 30 days before the market closes. "Closes" can mean two things:

- **Scheduled end (primary).** `endDate`, which is published in advance. A trader can act
  on "7 days before the scheduled end".
- **Actual close (secondary, the literal reading).** `closedTime`. A trader cannot know
  this date in advance. "Will X happen by June 30" closes early only if X happens, so
  "1 day before the actual close" picks out the eve of surprises. That is look-ahead, and
  it works against the app's curve. It is reported in full next to the primary.

History prices are midpoint snapshots on a 6- or 12-hour grid (checked: the value belongs
to the start of its bucket). The decision time t0 is the last snapshot at or before
"anchor − h days". So the real lead is h days plus 0–12 hours, never less than h days.

An observation is one market at one horizon. It needs, using only facts known at t0:

- the market was open (accepting orders at or before t0, closing after t0);
- the snapshot is at most 24 hours older than "anchor − h days";
- at least 15,000 shares had been traded **by t0** (the app's default volume filter).
  Final volume is not used, because surprises attract volume. Volume by t0 = final volume
  − shares traded after t0, from the trade list. If the market has more than 15,000 trades
  after t0 the count stops and the market is taken to qualify; a check drops these.

## 3. Sample

- Every closed market with a final volume of at least 15,000 shares (needed for 15,000 by
  t0) from Gamma's keyset listing, whatever its outcome. Surprises are therefore included
  at their natural rate; nothing is picked by hand.
- **Older period (fitting):** t0 from 2024-01-01 and closed before 2026-04-01.
- **Newer period (test):** t0 from 2026-04-01, anchor before 2026-12-22. The curve was
  already in the repository's first commit on 2026-03-29, so it cannot have been tuned on
  this period.
- Markets open on both sides of 2026-04-01 are used in the test only if t0 is after it, and
  never for fitting.
- Whole events (or matches) are drawn by a hash of their ID. Rates by horizon 1/7/30 days:
  older 5%/15%/60%, newer 15%/30%/100%. Within a horizon every event has the same chance.

## 4. Outcomes

YES = the first outcome, as in the app. Settled at ≥0.99 → happened; ≤0.01 → did not.
50/50 settlements have no "happened or not": left out of the accuracy scores, counted, and
paid at 50c in the betting simulation. Anything else unsettled is dropped and counted.

## 5. Related markets are one group

Rules are in `grouping.mjs` and use only event, tags, series and dates:

- all markets on one match (including its "more markets" event) → one group;
- markets driven by one story → one group per block of time: crypto prices (week), stocks,
  commodities and currencies (week), Fed and inflation (month), tweet counts (week), weather
  (day), Middle East (month), Ukraine (month);
- everything else → its Polymarket event.

The same market at several horizons stays in one group.

**Weights.** At each horizon, every group has the same total weight, split evenly among its
markets. Results pooled over horizons are the plain average of the three horizons.

**Intervals.** 95%, from a bootstrap that redraws whole groups (4,000 draws, percentile).
For the frequency in one price range: a Wilson interval at the effective sample size implied
by the group-robust variance, never more than the number of groups. (A bootstrap gives a
zero-width interval when nothing in a range happened.)

Robustness: much coarser groups (sports league × month, otherwise category × month), and
equal weight per market instead of per group.

## 6. Main measure and verdict rule

For each observation, squared error of the market price minus squared error of the app's
estimate. Positive = the app is closer to what happened. Pooled over horizons, scheduled-end
anchor, newer period only.

- **The estimates beat the market** if the 95% interval is entirely above zero, and log loss
  points the same way.
- **They do not beat the market** if the interval is entirely below zero.
- **Not enough data to tell** if it contains zero, or if the actual-close anchor gives an
  interval entirely on the other side.

A second way to read the same number: k = the share of the curve's correction that really
showed up (slope of outcome − price on estimate − price). k = 1 means the curve is right,
k = 0 means the price was right, and the app has the smaller squared error only if k > 0.5.

The betting result does not decide the verdict, since it mixes in costs, but it is reported
beside it whichever way it goes.

## 7. Price ranges

0–1, 1–3, 3–5, 5–10, 10–15, 15–20, 20–30, 30–40, 40–60, 60–70, 70–80, 80–85, 85–90, 90–95,
95–97, 97–99, 99–100%. For each: groups, markets, mean price, mean estimate, how often it
happened with interval. By horizon and pooled. Also folded onto the favourite's side
(prices from 50% up), because the curve is symmetric and every bet it suggests is on a
favourite.

## 8. What is fitted, on older markets only

The app's estimate needs no fitting. Two other things do:

1. **Bid-offer cost.** There is no archive of order books. Taker trades have a direction and
   a price: a buy pays the offer, a sell gets the bid. For each observation, each taker trade
   in the 24 hours before t0 is paired with the nearest trade in the opposite direction within
   30 minutes; half of (buy − sell) is the half-spread. Averaged per market, then per cell of
   price distance from 0 or 100% (0–2, 2–5, 5–10, 10–20, 20–35, 35–50 points) × volume by t0
   (15–50K, 50–250K, over 250K shares). Cells with under 10 groups use the price band's
   average. Never less than half a 0.1c tick. The table fitted on older markets is applied
   unchanged to newer ones.
2. **A re-scaled curve.** k from the older period, applied to newer markets, to see whether
   the curve's shape helps at another strength. Diagnostic only; not part of the verdict.

## 9. Betting simulation (newer period)

For each observation: `analyzeFLB` picks the side, the default estimate goes through
`calculateKellyAtExecution` and `applyPortfolioConstraints` with the app's default settings
($1,000 bankroll, quarter Kelly at most, 20% per bet, $5 minimum, no other holdings). If the
app suggests a bet, it is placed at t0 and held to settlement.

- Fill = midpoint + half-spread from §8. The app sees the same spread when it decides.
- Fee = the market's own recorded fee schedule through the app's `resolveFeeParams`.
- The bankroll is $1,000 for every bet; gains are not reinvested.
- Return = total profit ÷ total staked, group-weighted, with group-bootstrap interval.

Scenarios: (a) base; (b) no spread, no fee; (c) spread one tick (0.1c), real fees; (d) double
spread; (e) base spread with the app's current category fee table on every market.

Checks on the cost model, not used to tune it: the same trade-based estimate on newer
markets, and today's live order books (cost of a $50 buy against the midpoint).

## 10. Secondary results, reported whatever they show

Each horizon alone; actual-close anchor; coarse groups; equal weight per market; sports and
non-sports; prices from 1% to 99% only; markets whose volume by t0 was assumed dropped; the
older period (as a description, since the curve's author could have known it); number and
size of surprises (a side priced at 80% or more that lost).

## 11. Known limits, stated in advance

- History prices are midpoints, sometimes of wide quotes. No depth, queue or price impact.
- The scheduled end is as recorded today; an edit made before the close cannot be seen. (Of
  questions that state a deadline, 84% match it to within a day.)
- Markets still unresolved today are missing: 62 with a scheduled end in the test period.
- For many sports markets the scheduled end is a week after the match, so "7 days before the
  scheduled end" is about match time, and they are already closed at 1 day.

## Deviations

1. **Larger test sample (2026-12-29, before any outcome was compared with a price).** With
   the rates in §3, 60% of the drawn markets turned out not to have traded 15,000 shares by
   the decision time. A blind power check (prices, horizons and groups only; outcomes
   simulated from the prices) put the standard error of k at 0.31 to 0.37, too large to tell
   k = 0 from k = 0.5. The newer period now uses **every** eligible event at all three
   horizons (rates 100%/100%/100%). The older period is unchanged.
2. **Spread window.** The trades used for a half-spread stop after the 1,000 latest ones
   before t0 if the 24-hour window holds more.
3. **Prices that were not prices (2026-12-29, after the first result was seen).** This one was
   made with results in view, so it is spelled out in full.

   *What was seen.* The rule in §6, applied as written, said BEAT (gain +4.87 per 10,000,
   interval +3.28 to +6.35). Seven days before the scheduled end, outcomes priced at 20-30%
   happened 10.5% of the time, which is hard to believe. Many of them were football markets
   ("Any Other Score") whose archived price was about 25% while every trade was at 1-3%. The
   archive stores the midpoint of whatever quotes exist, and an almost empty book (1c bid, 49c
   offer) has a midpoint near 25%. Such midpoints are pulled towards 50%, which makes long shots
   look overpriced: the same direction as the app's curve. Split by trading, the gain was
   +10.57 where no buy and sell happened close together in the 24 hours before t0, and -1.18
   (-4.15 to +1.91) where they did.

   *Why it has to be repaired.* The app does not accept those midpoints. When bid and offer are
   more than 10c apart it uses the last traded price (`src/utils/quotePrice.js`, INVARIANTS-HISTORY.md
   LIV-02), as Polymarket's site does. So the registered test compared the app with prices that
   neither the app nor the site would show.

   *The repair, fixed before it was calculated.*
   - Quote widths are not archived; the last trade before t0 is. **If the archived midpoint is
     more than 5c from the last trade, the quote is taken to be wide and the price is the last
     trade; otherwise the price is the midpoint.** 5c is not tuned: a trade at either end of a
     quote 10c wide is 5c from its midpoint. On 1,032 markets open today this flags 24 of 33
     quotes over 10c wide and 15 of 999 narrower ones. If the last trade was not reached (over
     15,000 trades after t0) the midpoint stays.
   - The verdict rule of §6 is applied twice: (A) to every observation at the repaired price,
     and (B) only where a taker buy and a taker sell happened within 30 minutes of each other in
     the 24 hours before t0. BEAT or DO NOT BEAT needs both to say so; anything else is NOT
     ENOUGH DATA TO TELL. (A) had not been seen when this was written; (B) had.
   - Betting: no bet where the quote is taken to be wide, because the offer is then far above the
     price and the app finds no edge. A further scenario bets only in group (B), where the cost
     estimate rests on that market's own trades.
   - Every table uses the repaired price. The registered result is reported next to it.

## Correction

§3 dates the repository's first commit to 2026-03-29. That came from a shortened copy of the
history. In the full history the first commit is `3338a63`, 2026-03-28, and it holds the same
curve. The reason given in §3 is unaffected: the curve is older than the test period.
