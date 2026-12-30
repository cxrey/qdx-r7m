/**
 * EstimatesPage.jsx — the user's saved estimates against the market prices
 * saved at the same moments.
 */
import { Fragment, useEffect, useMemo, useState } from 'react';
import { isLate, isUnchecked, listEstimates, marketEstimate, onEstimatesChange, resultsNotSaved, sideLabel } from '../estimates';
import { compareWithMarket } from '../estimateScoring';
import { dayText, formatPrice } from '../formatters';
import { factOf } from '../marketFacts';
import MarketStatus from './MarketStatus';
import BackupPanel from './BackupPanel';

const CARD = 'rounded-lg border border-[#1f2937] bg-[#111827]';

const pct = (p) => formatPrice(p, '%');
const error = (x) => (x == null ? '—' : x.toFixed(4));
/** With its sign, and a real minus: "−0.0250". */
const signed = (x) => (x == null ? '—' : `${x < 0 ? '−' : '+'}${Math.abs(x).toFixed(4)}`);
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown');
const dateOf = (ms) => new Date(ms).toLocaleDateString([], { dateStyle: 'medium' });
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

const VERDICTS = {
  mine: { text: 'Your estimates were more accurate than the market', cls: 'text-emerald-400' },
  market: { text: 'The market was more accurate than your estimates', cls: 'text-amber-400' },
};

function verdictDetail({ markets, groups, verdict }, notCounted) {
  if (verdict) return 'The 95% interval leaves out zero.';
  if (markets === 0 && notCounted > 0) return `${plural(notCounted, 'settled market')} will count later: see below.`;
  if (markets === 0) return 'None of the markets you estimated has been scored yet.';
  if (groups < 2) return 'An interval needs at least two independent groups of markets.';
  return 'The 95% interval still includes zero, so the difference could be luck.';
}

function Tile({ label, value, detail }) {
  return (
    <div className={`${CARD} p-3`}>
      <div className="text-xs text-gray-400">{label}</div>
      <div className="text-lg font-semibold text-gray-100 mt-1 whitespace-nowrap">{value}</div>
      <div className="text-[11px] text-gray-500 mt-1">{detail}</div>
    </div>
  );
}

/** The market's price that was saved with a version, for Yes. */
function MarketSaid({ version }) {
  const yes = marketEstimate(version);
  return (
    <span className="whitespace-nowrap">
      {yes == null ? 'no reliable price' : pct(yes)}
      {isUnchecked(version) && <span data-unchecked className="ml-1 text-[10px] text-amber-300" title="An earlier version of the app saved this price without checking it. It can be the middle of two offers far apart, which nobody could trade near.">price not checked</span>}
    </span>
  );
}

/** How many versions were saved before the app checked whether the market's price was reliable. */
function UncheckedPrices({ records }) {
  const total = records.reduce((n, r) => n + r.versions.length, 0);
  const counts = records.map((r) => r.versions.filter(isUnchecked).length).filter(Boolean);
  const unchecked = counts.reduce((a, b) => a + b, 0);
  if (unchecked === 0) return null;
  return (
    <p data-unchecked-prices className="text-xs text-amber-300 max-w-3xl">
      {unchecked.toLocaleString()} of your {plural(total, 'saved estimate')}, in {plural(counts.length, 'market')}, {unchecked === 1 ? 'was' : 'were'} saved before
      the app checked whether the market’s price was reliable. The price saved with {unchecked === 1 ? 'it' : 'them'} can be the middle of two offers far apart,
      which nobody could trade near. {unchecked === 1 ? 'It is' : 'They are'} unchanged, count as before, and {unchecked === 1 ? 'is' : 'are'} marked “price not checked”.
    </p>
  );
}

function Versions({ record }) {
  return (
    <table className="text-xs text-gray-400 my-1">
      <thead>
        <tr className="text-left text-gray-500">
          {['Entered', 'Side shown', 'You, for Yes', 'Market, for Yes', ''].map((title, i) => <th key={i} className="pr-6 py-0.5 font-medium">{title}</th>)}
        </tr>
      </thead>
      <tbody>
        {record.versions.map((v, i) => (
          <tr key={i}>
            <td className="pr-6 py-0.5">{when(v.at)}</td>
            <td className="pr-6">{sideLabel(record, v.side)}</td>
            <td className="pr-6 text-gray-200">{pct(v.yes)}</td>
            <td className="pr-6"><MarketSaid version={v} /></td>
            <td>{isLate(v, record.outcome) ? 'too late to score' : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Whether a settled market is in the figures yet. */
function countedText({ counted, countsFrom }, now) {
  if (counted) return 'counted';
  return countsFrom > now ? `from ${dateOf(countsFrom)}` : 'when a related market settles';
}

/** Row 6: the website changed the result later. The figures use the new one. */
function Corrected({ record }) {
  const { recordedAt, earlier = [] } = record.outcome ?? {};
  return earlier.map((was, i) => (
    <div key={i} data-corrected className="text-[11px] text-amber-300">
      Corrected on {dayText(earlier[i + 1]?.recordedAt ?? recordedAt)}. Before, Polymarket said {was.result === 'VOID' ? 'there was no winner' : sideLabel(record, was.result)} ({dayText(was.closedAt ?? was.recordedAt)}).
    </div>
  ));
}

/** Rows of saved markets, each opening to show every version. `cells(row)` gives the middle columns, `note(row)` what is under the question. */
function MarketTable({ headers, rows, cells, note }) {
  const [open, setOpen] = useState(() => new Set());
  const [limit, setLimit] = useState(100);
  const toggle = (id) => setOpen((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-gray-800 text-left text-gray-500">
            {['Market', ...headers, 'Versions'].map((title) => <th key={title} className="px-3 py-2 font-medium">{title}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((row) => {
            const { record } = row;
            const isOpen = open.has(record.marketId);
            return (
              <Fragment key={record.marketId}>
                <tr className="border-b border-gray-800/50 text-gray-300">
                  <td className="px-3 py-2 max-w-md">
                    {record.slug
                      ? <a href={`https://polymarket.com/event/${record.slug}`} target="_blank" rel="noopener noreferrer" className="hover:text-emerald-400">{record.question}</a>
                      : record.question}
                    {note?.(row)}
                  </td>
                  {cells(row).map((cell, i) => <td key={i} className="px-3 py-2">{cell}</td>)}
                  <td className="px-3 py-2">
                    <button onClick={() => toggle(record.marketId)} aria-expanded={isOpen} className="text-gray-400 hover:text-gray-200 underline whitespace-nowrap">
                      {plural(record.versions.length, 'version')}
                    </button>
                  </td>
                </tr>
                {isOpen && (
                  <tr className="border-b border-gray-800/50"><td colSpan={headers.length + 2} className="px-6 py-1"><Versions record={record} /></td></tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {rows.length > limit && (
        <button onClick={() => setLimit((n) => n + 100)} className="m-3 text-xs text-gray-400 hover:text-gray-200 underline">
          Show more ({(rows.length - limit).toLocaleString()} left)
        </button>
      )}
    </div>
  );
}

function Section({ title, note, children }) {
  return (
    <section className={CARD}>
      <h3 className="px-3 pt-3 text-xs font-semibold text-gray-400 uppercase">{title}</h3>
      <p className="px-3 pb-2 pt-1 text-[11px] text-gray-500">{note}</p>
      {children}
    </section>
  );
}

const newestFirst = (rows, time) => [...rows].sort((a, b) => (time(b) > time(a) ? 1 : -1));
const lastEntered = ({ record }) => record.versions.at(-1).at;
const endOf = ({ record }) => record.versions.at(-1).endDate;

const NO_FACTS = {};

/** `outcomes`: from useResultWatch; `backup`: from useBackup. */
export default function EstimatesPage({ outcomes, backup }) {
  const [saved, setSaved] = useState(listEstimates);
  const [notSaved, setNotSaved] = useState(resultsNotSaved);
  const [now, setNow] = useState(Date.now); // markets start to count as time passes
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    const stop = onEstimatesChange(() => { setSaved(listEstimates()); setNotSaved(resultsNotSaved()); setNow(Date.now()); });
    return () => { clearInterval(timer); stop(); };
  }, []);
  const { check, checking, failed } = outcomes;
  useEffect(() => { check(); }, [check]);

  const { scored, waiting, leftOut, summary } = useMemo(() => compareWithMarket(saved.records, now), [saved, now]);
  const notCounted = scored.filter((s) => !s.counted).length;
  const verdict = VERDICTS[summary.verdict] ?? { text: 'Not enough data', cls: 'text-gray-100' };
  const scoredRows = useMemo(() => newestFirst(scored, (s) => s.record.outcome.closedAt ?? s.record.outcome.recordedAt), [scored]);
  const waitingRows = useMemo(() => newestFirst(waiting.map((record) => ({ record })), lastEntered), [waiting]);

  return (
    <main className="flex-1 overflow-y-auto p-6 space-y-4 text-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-gray-100">Your estimates against the market</h2>
          <p className="text-xs text-gray-400 mt-1 max-w-3xl">
            Each estimate you enter in the position sizer is saved with the market price at that moment. When a market
            settles, your last estimate before its scheduled end and that price are both scored by squared error:
            0 is perfect, 1 is certain and wrong, and always saying 50% scores 0.25. An estimate entered while the market
            had no reliable price is saved without one, and is not scored.
          </p>
        </div>
        <button
          onClick={check}
          disabled={checking}
          className="px-3 py-1.5 rounded border border-gray-700 text-xs text-gray-300 hover:text-gray-100 disabled:opacity-50 whitespace-nowrap"
        >
          {checking ? 'Checking...' : 'Check for outcomes'}
        </button>
      </div>

      {failed && <p className="text-xs text-amber-400">Some outcomes could not be looked up. The app tries again every five minutes while it is open.</p>}
      {notSaved.count > 0 && <p role="status" className="text-xs text-amber-400">{plural(notSaved.count, 'result')} could not be saved. {notSaved.reason}</p>}
      {saved.unreadable > 0 && (
        <p className="text-xs text-amber-400">
          {plural(saved.unreadable, 'saved record')} could not be read. {saved.unreadable === 1 ? 'It is' : 'They are'} still in this browser's storage, unchanged, but not shown here.
        </p>
      )}

      <UncheckedPrices records={saved.records} />

      <div className={`${CARD} p-4`}>
        <div className={`text-xl font-bold ${verdict.cls}`}>{verdict.text}</div>
        <div className="text-xs text-gray-400 mt-1">{verdictDetail(summary, notCounted)}</div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Tile label="Your squared error" value={error(summary.mine)} detail="Average. Lower is better." />
        <Tile label="Market's squared error" value={error(summary.market)} detail="From the prices saved with your estimates." />
        <Tile label="Difference (yours − market's)" value={signed(summary.difference)} detail="Below zero: you were more accurate." />
        <Tile
          label="95% interval"
          value={summary.low == null ? '—' : `${signed(summary.low)} to ${signed(summary.high)}`}
          detail="For the difference. Related markets are grouped."
        />
        <Tile label="Independent groups" value={summary.groups.toLocaleString()} detail={`From ${plural(summary.markets, 'market')}.${notCounted
          ? ` ${plural(notCounted, 'more settled market')} ${notCounted === 1 ? 'does' : 'do'} not count yet.` : ''}`} />
      </div>

      <p className="text-[11px] text-gray-500 max-w-4xl">
        Markets on the same match, event or story (such as one week of Bitcoin prices) rise and fall together, so they
        form one group, and each group counts once in every figure above. Look as often as you like: the chance that the
        interval is ever wrong is at most 5%, over all looks together. For that, a market counts from its scheduled end on, even
        if it settled earlier (“will it happen by December?” settles early only if it happens), and a group counts once all
        of it is due. Telling a true 5-point advantage near 50¢ from luck typically takes about 2,800 groups, and a 10-point one about
        700.
      </p>

      {saved.records.length === 0 && (
        <div className={`${CARD} p-4 text-xs text-gray-400`}>
          No estimates yet. Open a market in the Scanner, expand the Position Sizer and move the slider to what you think the probability is.
        </div>
      )}

      {scored.length > 0 && (
        <Section title={`Scored (${scored.length})`} note="All probabilities are for Yes, whichever side was selected.">
          <MarketTable
            headers={['Estimate entered', 'You', 'Market', 'Outcome', 'Your error', 'Market\'s error', 'Difference', 'In the figures above']}
            rows={scoredRows}
            cells={(s) => [
              when(s.version.at), pct(s.version.yes), <MarketSaid version={s.version} />, <>{sideLabel(s.record, s.record.outcome.result)}<Corrected record={s.record} /></>,
              error(s.mine), error(s.market), signed(s.difference), countedText(s, now),
            ]}
          />
        </Section>
      )}

      {waiting.length > 0 && (
        <Section title={`Waiting for an outcome (${waiting.length})`} note="Your latest estimate for Yes. You can change it until the scheduled end; every version is kept.">
          <MarketTable
            headers={['Estimate entered', 'You', 'Market', 'Scheduled end']}
            rows={waitingRows}
            note={({ record }) => {
              const fact = factOf(outcomes.facts ?? NO_FACTS, { id: record.marketId, conditionId: record.conditionId });
              return ['closed', 'gone'].includes(fact?.status) && <MarketStatus fact={fact} />;
            }}
            cells={(row) => {
              const last = row.record.versions.at(-1);
              return [when(last.at), pct(last.yes), <MarketSaid version={last} />, when(endOf(row))];
            }}
          />
        </Section>
      )}

      {leftOut.length > 0 && (
        <Section title={`Left out (${leftOut.length})`} note="Settled, but there is nothing fair to compare.">
          <MarketTable headers={['Why']} rows={leftOut} cells={({ record, reason }) => [<>{reason}<Corrected record={record} /></>]} />
        </Section>
      )}

      <BackupPanel backup={backup} />
    </main>
  );
}
