# Rules for changes to this app

Before designing, writing, fixing or reviewing code here, use the lauren-tan-code-guardrails skill.

## Commands

```bash
npm ci         # install (Node.js 22 or 24)
npm run dev    # run, at http://localhost:5173. Use no other port: each has its own saved data
npm test       # every test, once
npm run lint   # fails on a warning too
```

## What must hold

- The app shows only facts, and exact calculations from facts or from what the user entered. No predictions or scores of its own.
- Never lose what the user saved. Correct it by adding, keep the earlier value, and keep text that cannot be read under another key.
- Write a failing test first. It must fail for the reason that you are about to fix.
- Never weaken a check to make it pass: fix the cause.
- In the pull request, report every change to a test, a lint rule or a GitHub check, and what could not be verified.

## Where things are decided

- Prices: `src/utils/quotePrice.js`. A market's `yesPrice` and `noPrice` are empty without a reliable price. `middleOf()` is the only middle of a bid and an ask, and `describePrice()` says what is shown.
- Results: `src/utils/outcomes.js`. `outcomeOf()` says how a market ended, or null while that is not final. `listedPrices()` is the only reader of the website's own prices.

What the code relies on, and what is broken today: [INVARIANTS.md](INVARIANTS.md). How the tests work: [TESTING.md](TESTING.md).
