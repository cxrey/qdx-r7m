/**
 * KellyCalculator.jsx — Binary Kelly Criterion position sizer.
 * Shows in expanded market detail panel.
 */
import { useState, useMemo, useCallback, useEffect } from 'react';
import {
  calculateSensitivityTable,
  calculateScenarios,
  applyPortfolioConstraints,
  getKellySettings,
  saveKellySettings,
  areKellySettingsUnreadable,
  onKellySettingsChange,
  saveJournalEntry,
  calculateKellyAtExecution,
} from '../KellyEngine';
import { allInCost } from '../executionCost';
import { isFeeKnown } from '../feeCalculator';
import { formatPrice, whenText } from '../formatters';
import { SETTINGS_KEY } from '../keptSettings';
import { holdingsKey } from '../PortfolioEngine';
import { useBetChange } from '../hooks/useBetChange';
import NotSaved from './NotSaved';
import { closedNotice } from '../utils/listReasons';
import { bestOffer } from '../utils/quotePrice';
import { priceNow } from '../priceMemory';
import { isLate, marketEstimate, sideLabel } from '../estimates';
import { useSavedEstimate } from '../hooks/useSavedEstimate';

const CYAN = '#00d4aa';
const PINK = '#ff4d6a';
const MIN_KELLY_FRACTION = 0.05;

// ── No suggested bet: something needed to size one is missing or out of date ──
function NoBetCard({ reasons }) {
  return (
    <div className="rounded-lg border border-amber-700/50 p-4" style={{ background: 'rgba(245, 158, 11, 0.06)' }}>
      <div className="text-sm font-semibold text-amber-300 mb-1">No Suggested Bet</div>
      {reasons.map((reason) => <div key={reason} className="text-xs text-gray-400">{reason}</div>)}
    </div>
  );
}

// ── Sensitivity Table ──
function SensitivityTableView({ rows, side }) {
  return (
    <div className="rounded-lg border border-[#1f2937]" style={{ background: '#111827' }}>
      <div className="px-3 py-2 border-b border-gray-800">
        <span className="text-xs font-semibold text-gray-400 uppercase">Sensitivity Analysis</span>
        <span className="text-[10px] text-gray-500 ml-2">How sizing changes with your probability estimate (before portfolio limits)</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-gray-800 text-gray-500">
              <th className="px-3 py-1.5 text-left font-medium">Your Prob</th>
              <th className="px-3 py-1.5 text-left font-medium" title="Your probability minus the cost of a share, fees included">Above cost</th>
              <th className="px-3 py-1.5 text-right font-medium">Kelly %</th>
              <th className="px-3 py-1.5 text-right font-medium">Bet Size</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const isCenter = row.isCenter;
              const bgStyle = isCenter ? { background: 'rgba(0, 212, 170, 0.06)' } : {};
              const hasBet = row.kelly.valid && !row.kelly.noEdge;

              return (
                <tr
                  key={i}
                  className={`border-b border-gray-800/50 ${isCenter ? 'font-semibold' : ''}`}
                  style={bgStyle}
                >
                  <td className="px-3 py-1.5">
                    <span className={isCenter ? 'text-gray-100' : 'text-gray-400'}>
                      {side === 'NO' ? (100 - parseFloat(row.probPct)).toFixed(1) : row.probPct}%
                      {isCenter && <span className="ml-1 text-[9px] text-gray-500">(you)</span>}
                    </span>
                  </td>
                  <td className="px-3 py-1.5">
                    <span className="text-gray-400">{hasBet ? `${row.kelly.gapPp.toFixed(1)}pp` : '--'}</span>
                  </td>
                  <td className="px-3 py-1.5 text-right text-gray-400">
                    {hasBet ? `${(row.kelly.fractionalKelly * 100).toFixed(1)}%` : '--'}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    {row.cappedDollars > 0 ? (
                      <span className={`${row.belowMinimum ? 'text-gray-600 line-through' : 'text-gray-200'}`}>
                        ${row.cappedDollars.toFixed(0)}
                        {row.capped && <span className="text-[9px] text-amber-500 ml-0.5">cap</span>}
                      </span>
                    ) : (
                      <span className="text-gray-600">$0</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Break-Even Display ──
function BreakEvenSection({ kelly, side, sideProb }) {
  const bePct = (kelly.breakEvenProb * 100).toFixed(1);
  const estPct = (sideProb * 100).toFixed(1);

  return (
    <div className="rounded-lg border border-[#1f2937] p-3" style={{ background: '#111827' }}>
      <div className="text-xs font-semibold text-gray-400 uppercase mb-2">Break-Even Check</div>
      <div className="flex items-center gap-4 text-sm">
        <div>
          <div className="text-[10px] text-gray-500 mb-0.5">All-in cost</div>
          <div className="text-gray-300 font-semibold">{bePct}%</div>
        </div>
        <div className="text-gray-600">vs</div>
        <div>
          <div className="text-[10px] text-gray-500 mb-0.5">Your estimate</div>
          <div className="font-semibold" style={{ color: CYAN }}>{estPct}%</div>
        </div>
        <div className="flex-1 text-right">
          <div className="text-[10px] text-gray-500 mb-0.5">Difference</div>
          <div className="font-bold text-gray-300">
            +{kelly.gapPp.toFixed(1)}pp
          </div>
        </div>
      </div>
      <div className="text-[10px] text-gray-500 mt-2">
        You need {side === 'YES' ? 'YES' : 'NO'} to happen at least {bePct}% of the time to break even
        at this fill price, fees included (quoted {formatPrice(kelly.marketPrice, '%')}).
        Your estimate of {estPct}% is {kelly.gapPp.toFixed(1)}pp above that.
      </div>
    </div>
  );
}

// ── Scenario Cards ──
function ScenarioSection({ scenarios }) {
  if (!scenarios) return null;

  return (
    <div className="rounded-lg border border-[#1f2937] p-3" style={{ background: '#111827' }}>
      <div className="text-xs font-semibold text-gray-400 uppercase mb-2">Scenarios</div>

      {/* Win / Loss */}
      <div className="grid grid-cols-2 gap-3 mb-3">
        <div className="rounded border border-emerald-900/50 p-2" style={{ background: 'rgba(0,212,170,0.04)' }}>
          <div className="text-[10px] text-gray-500">If {scenarios.side} wins ({(scenarios.win.prob * 100).toFixed(0)}% est.)</div>
          <div className="text-sm font-bold text-emerald-400">+${scenarios.win.profit.toFixed(2)}</div>
          <div className="text-[10px] text-gray-500">+{scenarios.win.returnPct.toFixed(0)}% return</div>
        </div>
        <div className="rounded border border-red-900/50 p-2" style={{ background: 'rgba(255,77,106,0.04)' }}>
          <div className="text-[10px] text-gray-500">If {scenarios.side} loses ({(scenarios.loss.prob * 100).toFixed(0)}% est.)</div>
          <div className="text-sm font-bold text-red-400">-${scenarios.loss.amount.toFixed(2)}</div>
          <div className="text-[10px] text-gray-500">Total loss of bet</div>
        </div>
      </div>

      {/* Expected value */}
      <div className="flex items-center gap-2 mb-3 text-xs">
        <span className="text-gray-500">Expected value if your estimate is right:</span>
        <span className={scenarios.ev >= 0 ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
          {scenarios.ev >= 0 ? '+' : ''}${scenarios.ev.toFixed(2)} ({scenarios.evPct >= 0 ? '+' : ''}{scenarios.evPct.toFixed(1)}%)
        </span>
        <span className="text-gray-500">
          · {scenarios.evPerShare >= 0 ? '+' : ''}{(scenarios.evPerShare * 100).toFixed(2)}c/share after fill and fee
        </span>
      </div>

      {/* Partial scenarios */}
      <div className="text-[10px] text-gray-500 mb-1">If price moves before resolution:</div>
      <div className="grid grid-cols-4 gap-1">
        {scenarios.partialScenarios.map((ps, i) => (
          <div key={i} className="rounded bg-gray-800/50 p-1.5 text-center">
            <div className="text-[10px] text-gray-500">{ps.label} ({formatPrice(ps.newPrice, 'c')})</div>
            <div className={`text-[11px] font-semibold ${ps.paperPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              {ps.paperPnl >= 0 ? '+' : ''}${ps.paperPnl.toFixed(1)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Constraint Warnings ──
function ConstraintWarnings({ constraints }) {
  if (!constraints || constraints.constraints.length === 0) return null;

  return (
    <div className="space-y-1">
      {constraints.constraints.map((c, i) => (
        <div key={i} className="text-[10px] flex items-start gap-1 text-amber-400">
          <span className="shrink-0">!</span>
          <span>{c.label}</span>
        </div>
      ))}
    </div>
  );
}

/** 0.25 → "1/4"; a fraction that isn't one over a whole number (or is 1) stays a decimal. */
function fractionText(f) {
  const n = 1 / f;
  return f < 1 && Math.abs(n - Math.round(n)) < 1e-9 ? `1/${Math.round(n)}` : String(f);
}

/** Which Kelly fraction the bet uses. */
const fractionNote = (kelly) => `${fractionText(kelly.fractionMultiplier)} Kelly used (your setting).`;

// ── Final Sizing Output ──
function FinalSizing({ kelly, constrained, noSize, settings, scenarios, quote, onJournal, recorded, notRecorded }) {
  if (!kelly || kelly.noEdge) return null;

  const betSize = constrained?.adjustedDollars || 0;
  const shares = scenarios?.shares || 0;
  const pctBankroll = settings.bankroll > 0 ? (betSize / settings.bankroll) * 100 : 0;

  return (
    <div className="rounded-lg border p-4" style={{ background: 'rgba(0, 212, 170, 0.04)', borderColor: 'rgba(0, 212, 170, 0.2)' }}>
      <div className="mb-2">
        <div className="text-xs font-semibold text-gray-400 uppercase">Suggested Position Size</div>
      </div>

      {constrained?.effective ? (
        <>
          <div className="flex items-baseline gap-3 mb-2">
            <span className="text-2xl font-bold" style={{ color: CYAN }}>${betSize.toFixed(0)}</span>
            <span className="text-sm text-gray-400">
              {pctBankroll.toFixed(1)}% of bankroll
            </span>
            <span className="text-xs text-amber-300">{fractionNote(kelly)}</span>
          </div>
          <div className="text-xs text-gray-400 mb-2">
            ~{shares.toFixed(1)} shares at {(quote.cost * 100).toFixed(2)}c all-in
            <span className="text-gray-500">{' '}({costParts(quote)})</span>
            {quote.bookExhausted && <span className="text-amber-400"> — larger than the visible book</span>}
          </div>
          <div className="text-[10px] text-gray-500 mb-3">
            Full Kelly on these offers is ${(kelly.fullKelly * settings.bankroll).toFixed(0)}
            {' '}({(kelly.fullKelly * 100).toFixed(1)}% of bankroll) at {(kelly.fullCost * 100).toFixed(2)}c all-in,
            {' '}{kelly.fullGapPp.toFixed(1)}pp below your estimate.
          </div>
          <ConstraintWarnings constraints={constrained} />

          {/* Journal button */}
          <button
            onClick={onJournal}
            disabled={recorded}
            className="mt-3 w-full py-1.5 rounded text-xs font-medium border border-gray-700 text-gray-400 hover:text-gray-200 hover:border-gray-600 transition-colors"
          >
            {recorded ? 'Recorded' : 'Record in Decision Journal'}
          </button>
          {notRecorded && <div className="text-[10px] text-amber-400 mt-1">Not recorded. {notRecorded}</div>}
        </>
      ) : (
        <div className="text-xs text-gray-500">
          {noSize}
          {!constrained?.belowMinimum && <ConstraintWarnings constraints={constrained} />}
        </div>
      )}
    </div>
  );
}

// ── Settings Popover ──
function SettingsPopover({ settings, onSave, onClose }) {
  const [local, setLocal] = useState({ ...settings });

  const handleSave = () => {
    onSave({ ...local, defaultFraction: Math.min(1, Math.max(MIN_KELLY_FRACTION, local.defaultFraction)) });
    onClose();
  };

  return (
    <div
      className="absolute top-8 right-0 z-50 rounded-lg border border-gray-700 p-3 shadow-xl"
      style={{ background: '#1a1f2e', width: 240 }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="text-xs text-gray-400 font-semibold mb-2">Kelly Settings</div>
      <div className="space-y-2">
        <SettingsField label="Bankroll ($)" value={local.bankroll} onChange={(v) => setLocal((s) => ({ ...s, bankroll: v }))} min={0} step={100} />
        <SettingsField label="Max Position (%)" value={local.maxPositionPct} onChange={(v) => setLocal((s) => ({ ...s, maxPositionPct: v }))} min={1} max={100} step={1} />
        <SettingsField label="Max Total Exposure (%)" value={local.maxTotalExposure} onChange={(v) => setLocal((s) => ({ ...s, maxTotalExposure: v }))} min={1} max={100} step={5} />
        <SettingsField label="Min Bet ($)" value={local.minPracticalBet} onChange={(v) => setLocal((s) => ({ ...s, minPracticalBet: v }))} min={0} step={1} />
        <SettingsField label={`Kelly Fraction λ (${MIN_KELLY_FRACTION}–1)`} value={local.defaultFraction} onChange={(v) => setLocal((s) => ({ ...s, defaultFraction: v }))} min={MIN_KELLY_FRACTION} max={1} step={0.05} />
      </div>
      <div className="flex gap-2 mt-3">
        <button onClick={handleSave} className="flex-1 px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white">Save</button>
        <button onClick={onClose} className="px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 text-xs text-gray-300">Cancel</button>
      </div>
    </div>
  );
}

function SettingsField({ label, value, onChange, min, max, step }) {
  return (
    <div>
      <label className="text-[10px] text-gray-500">{label}</label>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
        className="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-gray-100 focus:outline-none focus:border-emerald-500"
      />
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
// ── MAIN COMPONENT ──
// ══════════════════════════════════════════════════════════════

const ENTER_ESTIMATE = 'Enter your own estimate to get a bet size.';

const SOURCE_LABEL = {
  book: 'from the order book',
  ask: 'at the best offer listed',
  quote: 'at the quoted price, because no offer is listed',
};

/** What a share's cost is made of: "41.00c fill + 1.69c fee, from the order book". */
function costParts(quote) {
  const fee = quote.fee > 0 ? ` + ${(quote.fee * 100).toFixed(2)}c fee` : ', no fee';
  return `${(quote.fillPrice * 100).toFixed(2)}c fill${fee}, ${SOURCE_LABEL[quote.source]}`;
}

/** What the market says about a side, on its button: " @ 12c", or ": 2¢ to 44.5¢". */
const priceTag = (market, side) => { const { reliable, text } = priceNow(market, side); return reliable ? ` @ ${text.replace('¢', 'c')}` : `: ${text}`; };

/** What happened to the estimate just entered, or the last one saved earlier. */
function SavedEstimate({ saved, market, side }) {
  const last = saved.record?.versions.at(-1);
  if (saved.failed) {
    return (
      <div className="text-[10px] text-amber-400 mt-1">
        Not saved, so it will not be scored. {saved.failed}
      </div>
    );
  }
  if (!last || saved.record.marketId !== market.id) return null;
  const forSide = (yes) => formatPrice(side === 'YES' ? yes : 1 - yes, '%');
  const marketYes = marketEstimate(last);
  const count = saved.record.versions.length;
  return (
    <div className="text-[10px] text-gray-500 mt-1">
      {saved.now ? 'Saved' : 'Your last saved estimate'}: {forSide(last.yes)} for {sideLabel(market, side)}, when the market {marketYes == null ? 'had no reliable price' : `said ${forSide(marketYes)}`}
      {' '}({new Date(last.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}{count > 1 ? `; ${count} versions kept` : ''}).
      {isLate(last, saved.record.outcome) && (
        <span className="text-amber-400"> It came after the scheduled end or after the market closed, so it will not be scored.</span>
      )}
    </div>
  );
}

/** `bookProblem`: why the order book can't be used right now (text), or null if it can. */
export default function KellyCalculator(props) {
  const [collapsed, setCollapsed] = useState(true);
  // Another market is another decision: nothing entered for the last one stays
  return <Sizer key={props.market.id} {...props} collapsed={collapsed} setCollapsed={setCollapsed} />;
}

function Sizer({ market, portfolio, bookData = null, bookSide = 'YES', bookProblem = null, collapsed, setCollapsed }) {
  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState(getKellySettings);
  const [unreadable, setUnreadable] = useState(areKellySettingsUnreadable);
  useEffect(() => onKellySettingsChange(() => { setSettings(getKellySettings()); setUnreadable(areKellySettingsUnreadable()); }), []);
  const [journal, setJournal] = useState(null); // what became of the last press: 'saved', or why not
  useEffect(() => {
    if (journal !== 'saved') return undefined;
    const timer = setTimeout(() => setJournal(null), 2000);
    return () => clearTimeout(timer);
  }, [journal]);

  const [side, setSide] = useState('YES');
  const sideName = sideLabel(market, side);

  // Market price for selected side (null = no reliable one: nothing is sized against it)
  const marketPrice = (side === 'YES' ? market.yesPrice : market.noPrice) ?? null;
  const missingInput = marketPrice == null ? `This market has no reliable price now. ${sideName}: ${priceNow(market, side).text}.`
    : !isFeeKnown(market.feeParams) ? "This market's fee is not known: Polymarket says there is one, but not how much."
      : portfolio?.noBetReason ?? bookProblem;

  // Your estimate as the probability of YES, in percent; null until you enter
  // one. The slider shows it for the selected side, so switching sides converts
  // it. Until you enter one the slider follows the market price, or is in the
  // middle without a reliable one: the app has no estimate of its own.
  const [yesPct, setYesPct] = useState(null);
  const saved = useSavedEstimate(market.id);
  const sideProb = yesPct == null ? (marketPrice ?? 0.5) : (side === 'YES' ? yesPct : 100 - yesPct) / 100;

  // The engine expects the probability of YES
  const estProb = side === 'YES' ? sideProb : (1 - sideProb);

  // What the user does not see change: see useBetChange
  const settingsText = useMemo(() => JSON.stringify(settings), [settings]);
  const holdings = useMemo(() => holdingsKey(portfolio?.allPositions ?? []), [portfolio?.allPositions]);

  const handleEstimate = (e) => {
    restart();
    const pct = parseFloat(e.target.value);
    const yes = side === 'YES' ? pct : 100 - pct;
    setYesPct(yes);
    saved.enter(market, yes / 100, side, e.nativeEvent.type === 'input');
  };
  // React's onChange fires on every step of a drag; the browser's own "change"
  // event only when the slider is let go, and not if it is back where it began
  const { rest } = saved;
  const sliderRef = useCallback((slider) => {
    slider?.addEventListener('change', rest);
    window.addEventListener('pointerup', rest);
    return () => {
      slider?.removeEventListener('change', rest);
      window.removeEventListener('pointerup', rest);
    };
  }, [rest]);

  // Fee context resolved once in processMarket — without it, calculateKelly
  // treats every market as fee-free and oversizes bets on fee-enabled categories.
  const feeParams = market.feeParams ?? null;
  const ask = bestOffer(market, side);
  const book = bookProblem ? null : bookData;

  // Core calculations — priced at what you'd actually pay: the fill from the
  // loaded order book (until there is one, the best offer listed) plus the taker fee
  const { kelly, quote } = useMemo(
    () => calculateKellyAtExecution({
      estProb, side, marketPrice, feeParams, ask,
      bankroll: settings.bankroll, maxFraction: settings.defaultFraction,
      book, bookSide,
    }),
    [estProb, side, marketPrice, feeParams, ask, settings.bankroll, settings.defaultFraction, book, bookSide]
  );

  const sensitivity = useMemo(
    () => calculateSensitivityTable(marketPrice, estProb, side, settings, feeParams,
      { maxFraction: settings.defaultFraction, book, bookSide, ask }),
    [marketPrice, estProb, side, settings, feeParams, book, bookSide, ask]
  );

  const noSellers = quote.noSellers ? `Nobody is selling ${side === 'YES' ? 'Yes' : 'No'} shares: the order book has no offers.` : null;
  const noBankroll = settings.bankroll > 0 ? null : 'Your bankroll is $0. Set it under Settings.';
  const closed = closedNotice(market); // then nothing else matters
  const blocked = closed ?? missingInput ?? noSellers ?? noBankroll;

  const betDollars = yesPct != null && !blocked && kelly.valid && !kelly.noEdge
    ? kelly.fractionalKelly * settings.bankroll
    : 0;

  const constrained = useMemo(
    () => applyPortfolioConstraints(betDollars, market, portfolio, settings, side),
    [betDollars, market, portfolio, settings, side]
  );
  const noBetReasons = closed ? [closed] : [yesPct == null ? ENTER_ESTIMATE : null, blocked ?? constrained.noBetReason].filter(Boolean);
  const canBet = noBetReasons.length === 0;

  // The cost of the size actually suggested (limits can make it smaller,
  // and a smaller order fills at least as well); of one share without a bet
  const execQuote = useMemo(
    () => allInCost({ side, dollars: constrained.adjustedDollars, price: marketPrice, ask, book, bookSide, feeParams }),
    [constrained.adjustedDollars, side, marketPrice, ask, book, bookSide, feeParams]
  );

  // Why the calculation ends without a bet: open or closed, the sizer says the same
  const noSize = !canBet || !kelly.valid ? null
    : kelly.noEdge ? `${kelly.reason}: you say ${(sideProb * 100).toFixed(1)}%, and a share costs ${(quote.cost * 100).toFixed(2)}c, fees included.`
      : constrained.belowMinimum ? `Calculated bet ($${constrained.adjustedDollars.toFixed(2)}) is below minimum practical size ($${settings.minPracticalBet}).`
        : !constrained.effective ? 'Your own limits leave no room for a bet.' : null;
  const suggests = canBet && kelly.valid && !noSize;

  const scenarios = useMemo(
    () => constrained.adjustedDollars > 0
      ? calculateScenarios(constrained.adjustedDollars, execQuote.cost, side, estProb, settings, marketPrice)
      : null,
    [constrained.adjustedDollars, execQuote.cost, side, estProb, settings, marketPrice]
  );

  const shareCost = useMemo(
    () => allInCost({ side, dollars: 0, price: marketPrice, ask, book, bookSide, feeParams }).cost,
    [side, marketPrice, ask, book, bookSide, feeParams]
  );
  const [betChange, restart] = useBetChange({
    bet: suggests ? Math.round(constrained.adjustedDollars) : 0,
    shareCost, tooExpensive: canBet && Boolean(kelly.noEdge), settings: settingsText, holdings, off: Boolean(closed),
  });
  const betLine = betChange && <div role="status" data-bet-change className="text-xs text-amber-300">{betChange}</div>;

  // Handle settings save
  const handleSaveSettings = useCallback((newSettings) => {
    restart();
    saveKellySettings(newSettings);
  }, [restart]);

  // Handle journal recording
  const handleJournal = useCallback(() => {
    let failed = null;
    const entry = saveJournalEntry({
      marketId: market.id,
      marketQuestion: market.question,
      side,
      estProb,
      marketPrice, // the quoted price — the market's probability, for the calibration benchmark
      reliablePrice: true, // without one there is no bet to record; earlier versions did not say
      allInCost: execQuote.cost, // what the suggested size would have paid per share
      betSize: constrained.adjustedDollars,
      kellyFraction: kelly.fractionalKelly,
      gapPp: kelly.gapPp,
      bankroll: settings.bankroll,
      // For auto-resolution and markouts
      conditionId: market.conditionId ?? null,
      yesTokenId: market.clobTokenIds?.[0] ?? null,
      noTokenId: market.clobTokenIds?.[1] ?? null,
      endDate: market.endDateIso ?? null,
    }, (reason) => { failed = reason; });
    setJournal(entry ? 'saved' : failed);
  }, [market, side, estProb, marketPrice, constrained, kelly, settings, execQuote]);

  // The estimate stays: it is now shown for the other side. Nothing new is saved.
  const { flush } = saved;
  const handleSideChange = useCallback((newSide) => {
    restart();
    flush();
    setSide(newSide);
  }, [restart, flush]);

  const takeOther = () => { restart(); setYesPct(saved.use() * 100); };

  if (collapsed) {
    return (
      <div className="rounded-lg border border-[#1f2937]" style={{ background: '#111827' }}>
        <button
          onClick={() => setCollapsed(false)}
          className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-gray-800/30 transition-colors"
        >
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-gray-400 uppercase">Position Sizer (Kelly)</span>
            {(noSize ? [noSize] : noBetReasons).map((reason) => <span key={reason} className="text-[10px] text-amber-400">{closed ? reason : `no bet: ${reason}`}</span>)}
            {suggests && (
              // The constrained size — the same number the expanded view
              // recommends (max-position cap and portfolio limits applied)
              <span className="text-[10px] text-gray-500">
                ~${constrained.adjustedDollars.toFixed(0)} suggested
              </span>
            )}
            {suggests && (
              <span className="text-[10px] text-gray-500">{fractionNote(kelly)}</span>
            )}
          </div>
          <span className="text-gray-600 text-xs">expand</span>
        </button>
        {betLine && <div className="px-4 pb-3">{betLine}</div>}
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-[#1f2937]" style={{ background: '#111827' }}>
      {/* Header — click anywhere to collapse */}
      <div
        className="px-4 py-3 border-b border-gray-800 flex items-center justify-between cursor-pointer hover:bg-gray-800/30 transition-colors"
        onClick={() => setCollapsed(true)}
      >
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-gray-400 uppercase">Position Sizer (Kelly)</span>
          {journal === 'saved' && (
            <span className="text-[10px] text-emerald-400">Saved to journal</span>
          )}
        </div>
        <div className="flex items-center gap-2 relative">
          <button
            onClick={(e) => { e.stopPropagation(); setShowSettings(!showSettings); }}
            className="text-xs text-gray-500 hover:text-gray-300 transition-colors"
          >
            Settings
          </button>
          <span className="text-xs text-gray-500">collapse</span>
          {showSettings && (
            <SettingsPopover
              settings={settings}
              onSave={handleSaveSettings}
              onClose={() => setShowSettings(false)}
            />
          )}
        </div>
      </div>

      <div className="p-4 space-y-4">
        <NotSaved setting={SETTINGS_KEY} label="Settings" />
        {unreadable && (
          <div role="status" className="text-xs text-amber-300">
            Your saved settings could not be read, so the defaults are used, with a bankroll of ${settings.bankroll.toLocaleString()}.
          </div>
        )}
        {/* Side toggle */}
        <div className="flex gap-2">
          <button
            onClick={() => handleSideChange('YES')}
            className={`flex-1 px-3 py-1.5 rounded text-xs font-semibold transition-colors border ${
              side === 'YES' ? 'text-white' : 'text-gray-500 border-transparent hover:text-gray-300'
            }`}
            style={side === 'YES' ? { borderColor: CYAN, background: 'rgba(0,212,170,0.1)', color: CYAN } : {}}
          >
            Buy {sideLabel(market, 'YES')}{priceTag(market, 'YES')}
          </button>
          <button
            onClick={() => handleSideChange('NO')}
            className={`flex-1 px-3 py-1.5 rounded text-xs font-semibold transition-colors border ${
              side === 'NO' ? 'text-white' : 'text-gray-500 border-transparent hover:text-gray-300'
            }`}
            style={side === 'NO' ? { borderColor: PINK, background: 'rgba(255,77,106,0.1)', color: PINK } : {}}
          >
            Buy {sideLabel(market, 'NO')}{priceTag(market, 'NO')}
          </button>
        </div>

        {/* 1. PROBABILITY SLIDER */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs text-gray-400">
              Your probability estimate for <span className="text-gray-200 font-medium">{sideName.replace(/^(Yes|No)/, side)}</span>
            </label>
            <span className="flex items-baseline gap-1.5">
              {yesPct == null && <span className="text-[10px] text-gray-500">{marketPrice == null ? 'not entered' : 'not entered — showing the market price'}</span>}
              <span className={`text-sm font-bold ${yesPct == null ? 'text-gray-500' : ''}`} style={yesPct == null ? {} : { color: CYAN }}>
                {yesPct == null && marketPrice == null ? '--' : `${(sideProb * 100).toFixed(1)}%`}
              </span>
            </span>
          </div>
          <input
            ref={sliderRef}
            type="range"
            min={1}
            max={99}
            step={0.5}
            value={sideProb * 100}
            onChange={handleEstimate}
            onBlur={flush}
            className="w-full h-1.5 rounded-lg appearance-none cursor-pointer"
            style={{
              background: `linear-gradient(to right, ${CYAN} ${sideProb * 100}%, #374151 ${sideProb * 100}%)`,
            }}
          />
          <div className="flex justify-between text-[10px] text-gray-600 mt-0.5">
            <span>1%</span>
            <span>Market: {marketPrice != null ? formatPrice(marketPrice, '%') : 'no reliable price'}</span>
            <span>99%</span>
          </div>
          <SavedEstimate saved={saved} market={market} side={side} />
          {saved.elsewhere && (
            <div role="status" data-other-tab className="text-xs text-amber-300 mt-1">
              You entered {formatPrice(side === 'YES' ? saved.elsewhere.yes : 1 - saved.elsewhere.yes, '%').replace('.0%', '%')}
              {side === 'NO' ? ` for ${sideName}` : ''} in another tab at {whenText(Date.parse(saved.elsewhere.at))}.{' '}
              <button onClick={takeOther} className="underline hover:text-white">Use it</button>
            </div>
          )}
          {marketPrice != null && isFeeKnown(feeParams) && !execQuote.noSellers && execQuote.source !== 'quote' && (
            <div className="text-xs text-gray-400 mt-2">
              Buying {sideName} costs {(execQuote.cost * 100).toFixed(2)}c a share <span className="text-gray-500">({costParts(execQuote)})</span>.
            </div>
          )}
        </div>

        {!canBet && <NoBetCard reasons={noBetReasons} />}

        {canBet && kelly.noEdge && <NoBetCard reasons={[noSize]} />}

        {canBet && kelly.valid && !kelly.noEdge && (
          <>
            {/* 2. SENSITIVITY TABLE */}
            <SensitivityTableView rows={sensitivity} side={side} sideProb={sideProb} />

            {/* 3. BREAK-EVEN QUESTION */}
            <BreakEvenSection kelly={kelly} side={side} sideProb={sideProb} />

            {/* 4. SCENARIOS */}
            <ScenarioSection scenarios={scenarios} />

            {/* 5. FINAL SIZING OUTPUT */}
            <FinalSizing
              kelly={kelly}
              constrained={constrained}
              noSize={noSize}
              settings={settings}
              scenarios={scenarios}
              quote={execQuote}
              onJournal={handleJournal}
              recorded={journal === 'saved'}
              notRecorded={journal === 'saved' ? null : journal}
            />
          </>
        )}
        {betLine}

        {/* Disclaimer */}
        <div className="text-[10px] text-gray-600 leading-relaxed">
          The size is calculated from your estimate, your settings and the order book. It assumes your estimate is right.
          Bankroll: ${settings.bankroll.toLocaleString()}.
        </div>
      </div>
    </div>
  );
}
