# Is every open market found by the search?

The goal: if a market is open on the market website, words from its question or from its event's title find it in the
app, whatever its volume. This check draws 500 open markets at random, types a search for each into the running app in
a real browser with live data, and writes down whether the market is in the table.

## Results

**The second 500 markets, which were not used while the search was built** (December 30, 2026):

| | Old version, as it opens | Old version, Volume filter at $0 | **New version** |
|---|---|---|---|
| **Found** | 2 of 500 (0.4%) | 12 of 500 (2.4%) | **500 of 500 (100%)** |
| Events with less than $15,000 of volume | 0 of 355 | 0 of 355 | 355 of 355 |
| Events with more | 2 of 145 | 12 of 145 | 145 of 145 |
| Sports and esports | 1 of 371 | 7 of 371 | 371 of 371 |
| Other | 1 of 129 | 5 of 129 | 129 of 129 |

Of the 500, the new version showed 19 at once. The filters hid the other 481: each of them had less than $15,000 of
volume itself, where the Volume filter starts. The app said so, and one click on **Show them** showed them.

No market was missed. If the true share were below 99.4%, a result of 500 out of 500 would be less than 5% likely.

The first 500, which were used while the search was built (December 29, 2026):

| | Old version, as it opens | Old version, Volume filter at $0 | New version |
|---|---|---|---|
| Found | 3 of 500 (0.6%) | 11 of 500 (2.2%) | 495 of 500 (99.0%): 23 at once, 472 after the click |
| Missed, still open | 494 | 486 | **0** |
| Missed, closed after the draw | 3 | 3 | 5 |

The five that the new version missed had closed between the draw (23:23 UTC) and the measurement (23:54 UTC). The website
gives these closing times:

| Market | Typed | Closed (UTC) |
|---|---|---|
| Iván Fresneda: 2+ goals + assists | Fresneda goals assists | 23:30 |
| Will the highest temperature in Warsaw be 10°C or higher on December 29? | highest temperature Warsaw 29 | 23:23 |
| Will the lowest temperature in Warsaw be 3°C on December 29? | Lowest Warsaw | 23:23 |
| Will the lowest temperature in Milan be -5°C or below on December 29? | lowest -5°C 29 | 23:46 |
| Ethereum Up or Down - December 29, 6:30PM-6:45PM ET | 29 ET | 23:45 |

The old version missed so many for three reasons. It loads only events with at least $15,000 of volume. It looks only for
the exact phrase, so words that do not stand next to each other find nothing. And it does not look at the event's title.

## How it is measured

- **The markets** are drawn from the website's public data, not with the code of the app (`01-sample.mjs`). Every number
  between the lowest and the highest market ID is equally likely to be drawn, and those that are not an open market are
  thrown away. So every open market has the same chance, whatever its volume.
- **The words** are 2 to 4 different words, picked at random from the question or from the event's title, in the order
  of the title (`lib.mjs`). Words such as "the" and "will" are left out, because nobody types them to find something.
  The pick knows nothing about how common a word is or whether a search finds it. A title of one word is typed whole.
  This rule was fixed before the app was changed.
- **Found** means that the market is among the markets that the table lists for the search (`02-measure.mjs`). If it is
  not, and the app says that the filters hide matches, the script clicks **Show them** and looks again. Both are counted
  apart. It does not mean that the market is in the first rows. The table is sorted by 24-hour volume, and half of these
  searches match 46 markets or more. In 257 of the second 500, the market was among the first 17, about as many as fit
  on the screen.
- **Every miss** is looked up on the website once more, to see whether the market is still open.
- The first 500 were used while the search was built. The second 500 were drawn after the last change to the app was
  committed, and each version was tested on them once.

The old version has no **Show them** button. So it was measured twice: as it opens, and with the lower end of the Volume
filter set to $0, which is the most that it can show.

## Why the search downloads a list

**The website's own search does not find enough.** It was asked for the searches of the first 500 markets
(`04-website-search.mjs`). For 278 (55.6%) its first page had the right event. For 177 (35.4%) its complete answer did
not have it. For the other 45 there were further pages, which were not read. So an app that relies on it finds at most
64.6%. A later attempt to read further pages ended with "too many requests" from the website.

**The list cannot be cut by volume.** On December 29, 2026 there were 13,776 open events. 2,446 had at least $15,000 of
volume, and those the app loads at the start. 3,308 had less. The other 8,022 had never been traded and have *no* volume
in the website's data. Any request that filters or sorts by volume leaves them out without a word, even one for a volume
of at least 0. So the app asks for all open events, in ten parts by the date they started.

**What it costs.** 142 requests and 54 MB (compressed), with the first search. Later searches send nothing, or one request if the list
is older than 2 minutes. After 30 minutes the list is downloaded again. The words that you type are never sent.

The website sends whole events only: of the parameters that were tried, none made its replies shorter.

## How long a search takes

Measured with `03-time.mjs` on a virtual computer with 4 processor cores, in Chromium, with the version that
`npm run build` writes. The time is from the moment the text is in the field until the results are on screen. It includes
the 0.3 seconds that the app waits for you to go on typing.

| | Time |
|---|---|
| Results among the loaded markets, first search | 0.4 s |
| All open markets searched, first search | 15 s (18 s and 17 s in two other runs) |
| Later searches, median of 39 | 0.38 s |
| Later searches, longest | 0.48 s |

With the list, the page used 175 MB of memory instead of 91 MB.

## What this does not show

- Whether people type words like these. The rule picks words at random; people pick the words that say most.
- Markets added after the list was downloaded. An event that starts later is asked for after 2 minutes. A market added to
  an older event is found only once the list is downloaded again, after 30 minutes or after **Refresh**.
- Words that are not in the titles, such as a nickname, another language, or a typing mistake. They find nothing.
- How this looks on another day. The number of open markets changes all the time.

## Repeat it

The app must run (`npm run build`, then `npm run preview`). The scripts need Playwright with Chromium, which the app does
not install. Each sample is a snapshot: draw a new one, because markets close.

```bash
cd research/search-coverage
node 01-sample.mjs third 500 12345 second
node 02-measure.mjs third http://localhost:4173/ branch
node 03-time.mjs third http://localhost:4173/
node 04-website-search.mjs third
```

`data/` holds both samples and one line for each search and version.
