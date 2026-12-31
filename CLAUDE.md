# Rules for changes to this app

Before designing, writing, fixing or reviewing code here, use the lauren-tan-code-guardrails skill.

## Commands

```bash
npm ci                        # install. Node.js 22.12 or a later 22, or 24 or newer
npm run dev -- --strictPort   # run, at http://localhost:5173 only: each port has its own saved data
npm test                      # every test, once
npm run lint                  # fails on a warning too
```

## What must hold

- The app shows only facts, and exact calculations from facts or from what the user entered. No predictions or scores of its own.
- Never lose what the user saved. Only the user deletes an entry, and only settings are replaced. The app corrects by adding, with the earlier value kept, and copies text that it cannot read under another key before it writes there.
- Write a failing test first. It must fail for the reason that you are about to fix.
- Never weaken a check to make it pass: fix the cause.
- Report every change to a test, a lint rule or a GitHub check in the pull request, under the heading "Changes to tests and checks". Say what could not be verified.

## Where things are decided

- Prices: `src/utils/quotePrice.js`. A market's `yesPrice` and `noPrice` are empty without a reliable price. `middleOf()` is the only middle of a bid and an ask, and `describePrice()` says what is shown.
- Results: `src/utils/outcomes.js`. `outcomeOf()` says how a closed market ended, or null while there is no result. The live connection and a wallet's list tell of results too. What the user's markets did ends in `src/resultWatch.js`, and journal entries get their result in `autoResolveJournal()`. The website can change a result later: see `correctOutcome()`. `listedPrices()` is the only reader of its `outcomePrices`.

What the code relies on, and what is broken today: [INVARIANTS.md](INVARIANTS.md). How the tests work: [TESTING.md](TESTING.md).
