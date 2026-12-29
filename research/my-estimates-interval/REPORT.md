# An interval you can look at as often as you like

My Estimates compares your estimates with the market prices saved at the same moments. It shows a verdict once a
95% interval leaves out zero. An ordinary 95% interval is only valid for one look, at a moment chosen beforehand.
Anyone who looks after every settled market sees far more than 5% false verdicts. The page now uses a **confidence
sequence**: an interval for which the chance of *ever* being wrong, over all looks together, is at most 5%.

## Results

Looking after every new group, up to 1,000 groups, in 10,000 simulated histories of each kind. In none of them were
the estimates more accurate than the market.

| Situation | False verdict within 100 groups | within 1,000 groups |
|---|---|---|
| Near 50¢, estimate 5 points from the price, truth midway | 0.2% | 1.2% |
| Near 50¢, 10 points from the price, truth midway | 0.5% | 2.6% |
| Near 50¢, 10 points from the price, market exactly right | 0% | 0% |
| Longshots at 2–10¢, truth midway | 0% | 0.2% |
| Favourites at 85–97¢, truth midway | 0.1% | 0.5% |
| Any price, up to 30 points from the price, truth midway | 0.4% | 2.6% |
| Any price, up to 30 points from the price, market exactly right | 0% | 0% |
| Bolder estimates after every win, truth midway | 1.3% | **3.0%** |
| Groups of 1 to 5 markets that end together, truth midway | 0% | 1.5% |
| *The old interval*, near 50¢, 10 points, truth midway | *24%* | *43%* |

The highest is 3.0%, below the limit of 5%. "Truth midway" means that the true chance lies halfway between estimate
and price, so both are equally accurate and either verdict is false. "Market exactly right" counts only "you were
more accurate" as false, because "the market was more accurate" is then true.

How many independent groups it takes to detect a real advantage (2,000 histories each, prices near 50¢, your estimate
exactly right and the price off by this much every time):

| Real advantage | Half of the histories by | 80% by | 95% by | Detected within 1,000 |
|---|---|---|---|---|
| 5 points | **about 2,800 groups** | 5,000 | 7,900 | 12% |
| 10 points | **about 700 groups** | 1,200 | 1,900 | 71% |

These are large numbers because one result says little. With a 5-point advantage at 50¢ the expected gain in squared
error is 0.0025 per market, while one result moves the difference by about 0.05. An interval for a single planned look
would need roughly 1,500 and 400 groups for the same half of histories; the rest is the price of looking at any time. A
smaller or less regular advantage takes longer.

## How it works

`src/confidenceSequence.js`. For each group, x is the average over its markets of (your squared error − the market's).
Imagine someone who bets that the true average is above μ, staking a share s each time. Their money is multiplied by a
factor whose expected value is at most 1 if they are wrong. Such a bettor reaches 40 times the starting money with a
chance of at most 1/40 = 2.5%, however long the game goes on (Ville's inequality). μ is outside the interval once a
bettor has got there. There is one bettor for each side, hence 5% in total. The money is spread over eleven stakes
from 2⁻⁶ to 2⁴, chosen before any data, because the best one is not known.

The proof allows the expected difference to vary from group to group and your estimates to depend on earlier results.
It does not allow the choice of *which groups count* to depend on their result. Hence these rules in
`src/estimateScoring.js`:

- **A market counts from its scheduled end on, also when it settles earlier.** Some markets settle early only on one
  outcome: "by December" ends early only on Yes. Counting each as soon as it settled gave a false verdict in 100% of
  400 simulated histories, for estimates that were simply higher than the price. With the rule it was 1.3%.
- **A group counts once all its markets have ended.** Until a market that has ended is settled, the interval covers
  both outcomes.
- **An estimate entered after its group's results were known starts a new group.**

## What this does not cover

- Markets that you know are related but Polymarket files under different events count as separate groups. If they end
  together, there are fewer independent results than the page says and the 5% does not hold.
- It tests how accurate your estimates were on the markets you chose, by squared error. It says nothing about other
  markets, or about profit after fees.
- Deleting saved estimates after seeing the outcome would break the guarantee. The app has no button for that.

## Run it again

```bash
npx tsx research/my-estimates-interval/simulate.mjs
```

Takes about half a minute on four cores, uses the app's own code, and writes `results.json`; the same seeds give the same figures.
`src/__tests__/confidenceSequence.test.js` repeats a smaller version with every run of the test suite.
