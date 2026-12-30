# Does a refresh use up the memory of the browser tab?

The goal: running the app with `npm run dev`, as the README says, must not make the browser tab hang or run out of
memory when the market list is refreshed. This check clicks **Refresh** 8 times in the running app, in a real browser
with a CPU made 5 times slower, and writes down the memory of the tab's process and how long the page freezes.

## Results

December 30, 2026, about 27,500 markets. "Old" is commit `0eed34d`, and "new" is this version, with React's log
turned off (`src/reactLog.js`).

**Worst case: every refresh changes the 24-hour volume of every market, so all rows move**

| | Old | **New** | Old with React 19.3.1 | Old, production build |
|---|---|---|---|---|
| Memory before the first refresh | 1.4 GB | **1.4 GB** | 1.4 GB | 1.2 GB |
| Highest during the 8 refreshes | 7.1 GB, still growing | **2.2 GB** | 2.2 GB | 2.1 GB |
| After the last refresh | 6.9 GB | **1.6 GB** | 1.2 GB | 1.3 GB |
| Longest freeze in a refresh, median | 21.2 s | **5.1 s** | 21.5 s | 4.4 s |

**Live data, a click every 28 seconds**

| | Old | **New** |
|---|---|---|
| Memory before the first refresh | 1.3 GB | **1.3 GB** |
| Highest during the 8 refreshes | 3.4 GB | **2.2 GB** |
| After the last refresh | 2.7 GB | **1.1 GB** |
| Longest freeze in a refresh, median and highest | 4.4 s, 18.2 s | **4.4 s, 5.1 s** |

In the new version the memory goes back to between 1.0 and 1.6 GB after every refresh. In the old version it grows with
the number of refreshes in which rows move.

The old version was measured with live data twice. In the other run, made while three browsers ran at once, the tab
reached 5 GB after 4 refreshes and the script closed it. That run was made before the script measured freezes, and its
data is not kept here.

## Why the old version grew

React's development build writes what it does to the browser's Performance panel. For each component that is drawn again
it compares the old and the new props and writes down every difference. Each row of the table has the whole list of
markets in its props, so that it is drawn again when a price changes (`ResultsTable.jsx`).

- **A refresh replaces every market**, so every row's list is compared from start to end, some 270 times per refresh.
- **When rows move**, another market is at nearly every place in the list, and React writes the old and the new value of
  every field. In one such refresh it wrote 4.7 million lines with 457 million characters. In a refresh in which no row
  moved it wrote 0.4 million lines.
- **The browser keeps what was written** for as long as the page is open.

With live data, most refreshes seem to bring the same 24-hour volumes as the one before. That would explain why the tab
did not grow at every refresh.

## The ways that were compared

| Way | Result |
|---|---|
| **Turn React's log off in development** | **Chosen.** One small file and one import. It holds whatever the components get as props |
| Update to React 19.3.1, the newest version | Not enough. It removes what it wrote from the browser's memory, but still compares the whole list: the page freezes as long as in the old version. It is meant to stop after 100 entries, but does not count entries that are objects, such as markets |
| Do not pass the list to components | Not measured. `App`, `ResultsTable`, `SearchStatus` and every row would have to change, and any list passed later would bring the problem back |
| Let the README start the production build | Uses as much memory as the new version. But every start after an update needs one more step, or the old version runs, and it has to be served at port 5173, or the saved data is not there |

## How it is measured

```bash
npm run dev
MOVE=1 node research/refresh-memory/measure.mjs http://localhost:5173/ worst-case.branch
EVERY=28 node research/refresh-memory/measure.mjs http://localhost:5173/ live.branch
```

It needs Linux and Playwright. The options are at the top of `measure.mjs`. Each file in `data/` has the memory 4 times
a second.

- **Memory** is the resident memory of the tab's process, as Linux reports it.
- **A freeze** is the longest time in which the page did nothing else. A click has to wait that long. With the CPU at
  full speed it is shorter.
- **The worst case** downloads the list once and serves it again with random 24-hour volumes.
- **The lines that React writes** were counted once, by replacing `performance.measure` in the page.
- Old and new were measured at the same time on the same computer (4 cores, 16 GB). The other two versions were measured together,
  10 minutes later.

## Limits

- Chromium only. Nothing was measured in Firefox or Safari. The change does the same there.
- The table was open with its usual filters, which leave about 4,700 of the 27,500 markets.
- 8 refreshes are not a whole day. A growth of less than about 0.1 GB per refresh would not be seen.
- With `?profile` in the address the log is on, and the tab grows as in the old version.
