/**
 * CalibrationTracker.jsx — the decision journal: the bets recorded from the
 * sizer, how they ended, and how often what you estimated happened.
 * Shown on the Portfolio tab.
 */
import { useState, useMemo, useCallback, useEffect } from 'react';
import {
  getAllJournalEntries,
  unreadableJournal,
  getJournalEntries,
  resolveJournalEntry,
  deleteJournalEntry,
  addReEvaluation,
  computeCalibrationMetrics,
  autoResolveJournal,
  updateMarkouts,
  onJournalChange,
  summarizeMarkouts,
} from '../KellyEngine';
import { fetchMarketById, fetchPriceHistory } from '../api';
import { factOf } from '../marketFacts';
import MarketStatus from './MarketStatus';
import {
  ResponsiveContainer,
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';

const DOTS = '#00d4aa';

// ── Calibration Chart ──
function CalibrationChart({ metrics }) {
  const chartData = metrics.buckets.map((b) => ({
    estimate: b.averageEstimate * 100,
    actual: b.actualRate * 100,
    count: b.count,
    wins: b.wins,
    label: b.range,
  }));

  return (
    <div>
      <div className="text-xs text-gray-400 mb-2">
        Your estimates of Yes, in groups of 10 points, against how often Yes happened.
        A dot on the line means both are the same.
      </div>
      <div style={{ width: '100%', height: 200 }}>
        <ResponsiveContainer>
          <ScatterChart margin={{ top: 5, right: 10, bottom: 20, left: 10 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1f2937" />
            <XAxis
              dataKey="estimate"
              type="number"
              domain={[0, 100]}
              tick={{ fill: '#6b7280', fontSize: 10 }}
              label={{ value: 'Your average estimate of Yes, %', position: 'bottom', offset: 5, fill: '#6b7280', fontSize: 10 }}
            />
            <YAxis
              dataKey="actual"
              type="number"
              domain={[0, 100]}
              tick={{ fill: '#6b7280', fontSize: 10 }}
              label={{ value: 'Yes happened, %', angle: -90, position: 'insideLeft', style: { textAnchor: 'middle' }, fill: '#6b7280', fontSize: 10 }}
            />
            <ReferenceLine
              segment={[{ x: 0, y: 0 }, { x: 100, y: 100 }]}
              stroke="#374151"
              strokeDasharray="5 5"
            />
            <Tooltip
              content={({ payload }) => {
                if (!payload || payload.length === 0) return null;
                const d = payload[0].payload;
                return (
                  <div className="rounded border border-gray-700 px-2 py-1 text-xs" style={{ background: '#1a1f2e' }}>
                    <div className="text-gray-300">Estimates of {d.label}, {d.estimate.toFixed(1)}% on average</div>
                    <div className="text-gray-300">Yes happened {d.wins} of {d.count} times ({d.actual.toFixed(1)}%)</div>
                  </div>
                );
              }}
            />
            <Scatter data={chartData} fill={DOTS} r={6} />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <div className="text-[9px] text-gray-500 mt-1">
        {metrics.buckets.map((b) => `${b.range}: Yes ${b.wins} of ${b.count}`).join(' \u00B7 ')}
      </div>
    </div>
  );
}

// ── Metrics Summary ──
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function MetricsSummary({ metrics }) {
  if (metrics.totalResolved === 0) return null;
  const { totalResolved, totalWins, benchmarkCount } = metrics;
  const market = (score) => (score == null ? 'No market price saved'
    : `Market ${score.toFixed(3)}${benchmarkCount < totalResolved ? `, on ${benchmarkCount} of them` : ''}`);

  return (
    <div className="mb-3">
      <div className="grid grid-cols-3 gap-2">
        <MetricCard label="Won" value={`${totalWins} of ${totalResolved} (${(metrics.overallWinRate * 100).toFixed(1)}%)`} subtitle={plural(totalResolved, 'resolved bet')} />
        <MetricCard label="Brier score" value={metrics.brierScore.toFixed(3)} subtitle={market(metrics.marketBrier)} />
        <MetricCard label="Log loss" value={metrics.logLoss.toFixed(3)} subtitle={market(metrics.marketLogLoss)} />
      </div>
      <div className="text-[9px] text-gray-500 mt-1.5 leading-relaxed">
        Both scores measure the distance between an estimate of Yes and what happened, over {plural(totalResolved, 'resolved bet')}; 0 is exact.
        &quot;Market&quot; is the same measure for the price at the moment you recorded the bet. Bets that share a cause count separately here;
        My Estimates groups them before comparing you with the market.
      </div>
    </div>
  );
}

// ── Markouts: how the price moved after your entries ──
const fmtCents = (v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}\u00A2`;

function MarkoutSummary({ markouts }) {
  const d1 = markouts.markout1d;
  const d7 = markouts.markout7d;
  if (d1.n === 0 && d7.n === 0) return null;
  const cell = (label, m) => (
    <MetricCard
      label={label}
      value={m.n > 0 ? fmtCents(m.avg) : '\u2014'}
      subtitle={`average of ${plural(m.n, 'bet')}`}
    />
  );
  return (
    <div className="mb-3">
      <div className="grid grid-cols-2 gap-2">
        {cell('Price change after 1 day', d1)}
        {cell('Price change after 7 days', d7)}
      </div>
      <div className="text-[9px] text-gray-500 mt-1.5 leading-relaxed">
        From the market price of your side when you recorded the bet to its price 1 and 7 days later, in cents a share. The later prices are
        from the website’s own history: the middle between the best offers to buy and to sell, also when those were far apart, so some can be prices that nobody could trade near.
      </div>
    </div>
  );
}

function MetricCard({ label, value, subtitle }) {
  return (
    <div className="rounded border border-[#1f2937] p-2" style={{ background: '#111827' }}>
      <div className="text-[9px] text-gray-500 uppercase">{label}</div>
      <div className="text-sm font-bold text-gray-200">{value}</div>
      {subtitle && <div className="text-[9px] text-gray-500">{subtitle}</div>}
    </div>
  );
}

/** How many bets were recorded before the app checked whether the market's price was reliable. */
function UncheckedBets({ entries }) {
  const n = entries.filter((e) => e.reliablePrice === undefined && Number.isFinite(e.marketPrice)).length;
  if (n === 0) return null;
  return (
    <div data-unchecked-bets className="text-[10px] text-gray-400 leading-relaxed">
      {n} of your {plural(entries.length, 'recorded bet')} {n === 1 ? 'is' : 'are'} from before the app checked whether a market’s price was reliable.
      The price of Yes or No in {n === 1 ? 'it' : 'them'} can be the middle of two offers far apart. Nothing in {n === 1 ? 'it' : 'them'} was changed.
    </div>
  );
}

/** A probability or price as a percentage, with as many decimals as it needs (at most 2). */
const pct = (p) => (Number.isFinite(p) ? String(Number((p * 100).toFixed(2))) : '?');

// ── Journal Entry Row ──
function JournalRow({ entry, fact, onResolve, onReEval, onDelete }) {
  const [showActions, setShowActions] = useState(false);
  const [showReEval, setShowReEval] = useState(false);
  const [reEvalNote, setReEvalNote] = useState('');
  const [reEvalNewProb, setReEvalNewProb] = useState(pct(entry.estProb));

  const handleResolve = (outcome) => {
    onResolve(entry.id, outcome);
    setShowActions(false);
  };

  const latest = entry.reEvaluations?.at(-1);
  const percent = parseFloat(reEvalNewProb);
  const validPercent = percent >= 0 && percent <= 100;

  const handleReEval = () => {
    const saved = onReEval(entry.id, {
      newEstProb: percent / 100,
      note: reEvalNote,
      previousEstProb: latest?.newEstProb ?? entry.estProb,
    });
    if (!saved) return;
    setShowReEval(false);
    setReEvalNote('');
  };

  const date = new Date(entry.createdAt);
  const dateStr = Number.isNaN(date.getTime()) ? 'date unknown' : date.toLocaleDateString();
  const side = entry.side === 'NO' ? 'No' : 'Yes';

  return (
    <div className="border-b border-gray-800/50">
      <div
        className="flex items-center gap-2 px-3 py-2 text-xs hover:bg-gray-800/30 cursor-pointer"
        onClick={() => setShowActions(!showActions)}
      >
        {/* Status dot */}
        <span className={`w-2 h-2 rounded-full shrink-0 ${
          entry.resolved
            ? entry.outcome === 'WIN' ? 'bg-emerald-400' : entry.outcome === 'LOSS' ? 'bg-red-400' : 'bg-gray-400'
            : 'bg-yellow-400'
        }`} />

        {/* Market + details */}
        <div className="flex-1 min-w-0">
          <div className="text-gray-300 truncate">{entry.marketQuestion || 'Unknown market'}</div>
          <div className="flex items-center gap-3 text-[10px] text-gray-500 mt-0.5">
            <span>{dateStr}</span>
            <span className="text-gray-300">Bet {side}</span>
            <span>Your estimate of Yes: {pct(entry.estProb)}%</span>
            <span>Price of {side}: {pct(entry.marketPrice)}&cent;</span>
            {Number.isFinite(entry.allInCost) && <span>With fee and spread: {pct(entry.allInCost)}&cent;</span>}
            <span>{Number.isFinite(entry.betSize) ? `$${entry.betSize.toFixed(2)}` : 'size unknown'}</span>
            {Number.isFinite(entry.markout1d) && <span title={`Change in the price of ${side} 1 day later, by the website’s own history`}>1d {fmtCents(entry.markout1d)}</span>}
            {Number.isFinite(entry.markout7d) && <span title={`Change in the price of ${side} 7 days later, by the website’s own history`}>7d {fmtCents(entry.markout7d)}</span>}
            {latest && (
              <span title={latest.note || undefined}>
                Later estimate of Yes: {pct(latest.newEstProb)}%{entry.reEvaluations.length > 1 ? ` (changed ${entry.reEvaluations.length} times)` : ''}
              </span>
            )}
          </div>
          <MarketStatus fact={fact} />
        </div>

        {/* Outcome badge */}
        {entry.resolved && (
          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
            entry.outcome === 'WIN' ? 'bg-emerald-900/50 text-emerald-300'
              : entry.outcome === 'LOSS' ? 'bg-red-900/50 text-red-300'
              : 'bg-gray-700 text-gray-300'
          }`}>
            {entry.outcome}
          </span>
        )}
      </div>

      {/* Action panel */}
      {showActions && !entry.resolved && (
        <div className="px-3 pb-2 flex flex-wrap gap-1">
          <button
            onClick={() => handleResolve('WIN')}
            className="px-2 py-1 rounded text-[10px] font-medium bg-emerald-900/40 text-emerald-300 hover:bg-emerald-900/60"
          >
            Resolved: Win
          </button>
          <button
            onClick={() => handleResolve('LOSS')}
            className="px-2 py-1 rounded text-[10px] font-medium bg-red-900/40 text-red-300 hover:bg-red-900/60"
          >
            Resolved: Loss
          </button>
          <button
            onClick={() => handleResolve('SCRATCH')}
            className="px-2 py-1 rounded text-[10px] font-medium bg-gray-700 text-gray-300 hover:bg-gray-600"
          >
            Scratch (exited)
          </button>
          <button
            onClick={() => setShowReEval(!showReEval)}
            className="px-2 py-1 rounded text-[10px] font-medium bg-gray-800 text-gray-400 hover:text-gray-200"
          >
            Re-evaluate
          </button>
          <button
            onClick={() => onDelete(entry.id)}
            className="px-2 py-1 rounded text-[10px] font-medium text-red-500 hover:text-red-400"
          >
            Delete
          </button>
        </div>
      )}

      {/* Re-evaluation form */}
      {showReEval && (
        <div className="px-3 pb-2 space-y-1.5">
          <div className="flex items-center gap-2">
            <label className="text-[10px] text-gray-500 shrink-0" htmlFor={`re-${entry.id}`}>New estimate of Yes:</label>
            <input
              id={`re-${entry.id}`}
              type="number"
              min={0}
              max={100}
              value={reEvalNewProb}
              onChange={(e) => setReEvalNewProb(e.target.value)}
              className="w-16 bg-gray-800 border border-gray-700 rounded px-2 py-0.5 text-[10px] text-gray-100"
            />
            <span className="text-[10px] text-gray-500">%</span>
            {!validPercent && <span className="text-[10px] text-amber-400">Enter a number from 0 to 100.</span>}
          </div>
          <input
            type="text"
            placeholder="What changed? (optional)"
            value={reEvalNote}
            onChange={(e) => setReEvalNote(e.target.value)}
            className="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-[10px] text-gray-100 placeholder-gray-600"
          />
          <button
            onClick={handleReEval}
            disabled={!validPercent}
            className="px-3 py-1 rounded bg-gray-700 hover:bg-gray-600 text-[10px] text-gray-300 disabled:opacity-50"
          >
            Save Re-evaluation
          </button>
        </div>
      )}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
// ── MAIN COMPONENT ──
// ══════════════════════════════════════════════════════════════

/** Row 33. */
const Unreadable = ({ what }) => (
  <div role="status" className="text-xs text-amber-300 mb-2">{what === 'all' ? 'Your journal' : 'An earlier version of your journal'} could not be read. It is still stored, unchanged.</div>
);

const NO_FACTS = {};
/** `facts`: what the website says about the user's markets, from useResultWatch */
export default function CalibrationTracker({ facts = NO_FACTS }) {
  const [entries, setEntries] = useState(getAllJournalEntries);
  const [showResolved, setShowResolved] = useState(false);
  const [unreadable, setUnreadable] = useState(unreadableJournal);
  const [notSaved, setNotSaved] = useState(null); // why the last change was not

  useEffect(() => onJournalChange(() => { setEntries(getAllJournalEntries()); setUnreadable(unreadableJournal()); }), []);

  const metrics = useMemo(() => computeCalibrationMetrics(entries), [entries]);

  const markouts = useMemo(() => summarizeMarkouts(entries), [entries]);

  // Resolve entries whose markets have settled (throttled; at most hourly per
  // entry), then fill in due markouts from price history
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const fetchRaw = async (id) => (await fetchMarketById(id, signal))?.markets?.[0] ?? null;
    // 10-minute buckets over the few hours before each horizon
    const fetchHistory = (tokenId, startTs, endTs) => fetchPriceHistory(tokenId, null, 10, startTs, endTs, signal);
    (async () => {
      await autoResolveJournal(fetchRaw, { signal });
      await updateMarkouts(fetchHistory, { signal });
    })().catch(() => { /* lookups are best-effort; retried next time the journal opens */ });
    return () => controller.abort();
  }, []);

  // Each returns whether the browser stored the change
  const handleResolve = useCallback((id, outcome) => { setNotSaved(null); return resolveJournalEntry(id, outcome, { onFailure: setNotSaved }); }, []);
  const handleReEval = useCallback((id, reEval) => { setNotSaved(null); return addReEvaluation(id, reEval, setNotSaved); }, []);
  const handleDelete = useCallback((id) => { setNotSaved(null); return deleteJournalEntry(id, setNotSaved); }, []);

  const openEntries = entries.filter((e) => !e.resolved);
  const resolvedEntries = entries.filter((e) => e.resolved);
  const displayEntries = showResolved ? getJournalEntries() : openEntries;

  if (entries.length === 0) {
    return (
      <div className="rounded-lg border border-[#1f2937] p-6" style={{ background: '#111827' }}>
        <div className="text-xs font-semibold text-gray-400 uppercase mb-2">Decision Journal</div>
        {unreadable ? <Unreadable what={unreadable} /> : <div className="text-sm text-gray-500 mb-2">No decisions recorded yet.</div>}
        <div className="text-xs text-gray-600">
          Record one with the position sizer in a market&apos;s panel. Once markets resolve, this shows
          how often what you estimated happened, and for how many bets.
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-[#1f2937]" style={{ background: '#111827' }}>
      <div className="px-4 py-3 border-b border-gray-800">
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs font-semibold text-gray-400 uppercase">Decision Journal</span>
          <span className="text-[10px] text-gray-500">
            {openEntries.length} open / {resolvedEntries.length} resolved
          </span>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {unreadable && <Unreadable what={unreadable} />}
        {notSaved && <div className="text-xs text-amber-400">Not saved. {notSaved}</div>}
        <MetricsSummary metrics={metrics} />
        <MarkoutSummary markouts={markouts} />

        {/* Calibration chart */}
        {metrics.totalResolved > 0 && <CalibrationChart metrics={metrics} />}

        <UncheckedBets entries={entries} />

        {/* Journal entries */}
        <div>
          <div className="flex items-center gap-2 mb-2">
            <button
              onClick={() => setShowResolved(false)}
              className={`px-2 py-0.5 rounded text-[10px] transition-colors ${!showResolved ? 'bg-gray-700 text-gray-200' : 'text-gray-500 hover:text-gray-300'}`}
            >
              Open ({openEntries.length})
            </button>
            <button
              onClick={() => setShowResolved(true)}
              className={`px-2 py-0.5 rounded text-[10px] transition-colors ${showResolved ? 'bg-gray-700 text-gray-200' : 'text-gray-500 hover:text-gray-300'}`}
            >
              All ({entries.length})
            </button>
          </div>

          {displayEntries.length < entries.length && showResolved && (
            <div className="text-[10px] text-gray-500 mb-1">The newest {displayEntries.length} of {entries.length} are listed. All of them are kept and counted.</div>
          )}
          <div className="rounded border border-gray-800 max-h-[300px] overflow-y-auto">
            {displayEntries.length === 0 ? (
              <div className="text-center text-gray-500 py-4 text-xs">
                {showResolved ? 'No entries yet.' : 'No open positions. All decisions have been resolved.'}
              </div>
            ) : (
              displayEntries.map((entry) => (
                <JournalRow
                  key={entry.id}
                  entry={entry}
                  fact={entry.resolved ? undefined : factOf(facts, { id: entry.marketId, conditionId: entry.conditionId })}
                  onResolve={handleResolve}
                  onReEval={handleReEval}
                  onDelete={handleDelete}
                />
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
