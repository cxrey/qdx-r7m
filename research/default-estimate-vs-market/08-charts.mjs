// Step 8: the report's charts, as plain SVG files. Input: data/results.json.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DATA, HERE } from './lib.mjs';

const R = JSON.parse(readFileSync(path.join(DATA, 'results.json'), 'utf8'));
const OUT = path.join(HERE, 'charts');
mkdirSync(OUT, { recursive: true });

const C = { surface: '#ffffff', ink: '#191919', soft: '#666666', grid: '#e6e6e6', app: '#257de0', real: '#f47230' };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const text = (x, y, s, { size = 13, fill = C.soft, anchor = 'start', weight = 400 } = {}) => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-weight="${weight}">${esc(s)}</text>`;
const line = (x1, y1, x2, y2, stroke, w = 1, extra = '') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${w}" ${extra}/>`;
const dot = (x, y, fill) => `<circle cx="${x}" cy="${y}" r="5" fill="${fill}" stroke="${C.surface}" stroke-width="2"/>`;
const svg = (w, h, title, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(title)}" font-family="system-ui, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"><rect width="${w}" height="${h}" fill="${C.surface}"/>${body}</svg>\n`;
const pct = (v, d = 1) => { const s = Math.abs(100 * v).toFixed(d); return `${+s === 0 ? '' : v > 0 ? '+' : '−'}${s}`; };

// ── 1. Favourites: what the app adds to the price, and what really happened ──
{
  const W = 960, H = 470, T = 118, B = 390, panels = [['Scheduled end (main test)', R.ranges.favourite, 62], ['Actual close', R.rangesClose.favourite, 520]], PW = 400;
  const lim = Math.max(5, Math.ceil(100 * Math.max(...panels.flatMap(([, r]) => r.flatMap((b) => [Math.abs(b.lo - b.price), Math.abs(b.hi - b.price)])))));
  const y = (v) => T + ((lim - 100 * v) / (2 * lim)) * (B - T);
  let s = text(24, 32, 'Favourites: how often they won, minus the price', { size: 18, fill: C.ink, weight: 600 })
    + text(24, 54, 'Percentage points, all horizons, 1 April to 21 December 2026. Bars are 95% intervals. The main test uses the left panel.');
  s += line(24, 78, 48, 78, C.app, 2) + text(56, 82, "App's estimate minus the price", { fill: C.ink }) + dot(280, 78, C.real) + text(292, 82, 'What happened minus the price', { fill: C.ink });
  for (const [name, rows, X0] of panels) {
    const x = (i) => X0 + ((i + 0.5) / rows.length) * PW;
    s += text(X0, T - 10, name, { fill: C.ink, weight: 600 });
    const step = lim > 8 ? 4 : 2;
    for (let v = -Math.floor(lim / step) * step; v <= lim; v += step) {
      s += line(X0, y(v / 100), X0 + PW, y(v / 100), v === 0 ? C.soft : C.grid) + text(X0 - 8, y(v / 100) + 4, v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0', { anchor: 'end', size: 12 });
    }
    rows.forEach((r, i) => { s += line(x(i), y(r.lo - r.price), x(i), y(r.hi - r.price), C.real, 2) + text(x(i), B + 20, `${Math.round(100 * r.from)}–${Math.round(100 * r.to)}`, { anchor: 'middle', size: 12 }); });
    s += `<polyline fill="none" stroke="${C.app}" stroke-width="2" stroke-linejoin="round" points="${rows.map((r, i) => `${x(i).toFixed(1)},${y(r.est - r.price).toFixed(1)}`).join(' ')}"/>`;
    rows.forEach((r, i) => { s += dot(x(i), y(r.happened - r.price), C.real); });
    s += text(X0 + PW / 2, B + 42, "Favourite's price, %", { anchor: 'middle' });
  }
  s += text(24, H - 12, '0 = the market price was exactly right.', { size: 12 });
  writeFileSync(path.join(OUT, 'favourites.svg'), svg(W, H, 'Favourites: how often they won minus the price, next to the correction the app adds', s));
}

// ── Rows of estimates with intervals, shared by the next two ──
function forest(file, { title, sub, rows, value, min, max, step, tick, refs, left = 300 }) {
  const W = 960, rowH = 30, T = 112, H = T + rows.length * rowH + 60, X1 = W - 150;
  const x = (v) => left + ((v - min) / (max - min)) * (X1 - left), clamp = (v) => Math.max(min, Math.min(max, v));
  let s = text(24, 32, title, { size: 18, fill: C.ink, weight: 600 }) + text(24, 54, sub);
  for (let v = min; v <= max + 1e-9; v += step) s += line(x(v), T - 6, x(v), H - 48, C.grid) + text(x(v), H - 28, tick(v), { anchor: 'middle', size: 12 });
  for (const r of refs) s += line(x(r.v), T - 6, x(r.v), H - 48, C.soft, 1.5, 'stroke-dasharray="6 4"') + text(x(r.v), T - 14, r.label, { anchor: 'middle', size: 12, fill: C.ink });
  rows.forEach(([name, v, strong], i) => {
    const Y = T + i * rowH + 14;
    s += text(24, Y + 4, name, { fill: C.ink, weight: strong ? 600 : 400 });
    if (!v) { s += text(x(min) + 6, Y + 4, 'no bets'); return; }
    s += line(x(clamp(v.lo)), Y, x(clamp(v.hi)), Y, C.app, 2) + dot(x(clamp(v.est)), Y, C.app) + text(X1 + 14, Y + 4, value(v.est), { fill: C.ink, weight: strong ? 600 : 400 });
  });
  writeFileSync(path.join(OUT, file), svg(W, H, title, s));
}
const span = (vals, step, pad = 0) => [Math.floor((Math.min(...vals) - pad) / step) * step, Math.ceil((Math.max(...vals) + pad) / step) * step];

// ── 2. Share of the curve's correction that showed up ──
{
  const four = (label, v) => [[label, v.pooled.k, true], ['   1 day before', v.h1.k], ['   7 days before', v.h7.k], ['   30 days before', v.h30.k]];
  const rows = [...four('A. All prices, scheduled end', R.primary), ...four('B. Trading both ways, scheduled end', R.primaryTraded),
    ['A. All prices, actual close', R.actualClose.pooled.k, true], ['B. Trading both ways, actual close', R.actualCloseTraded.pooled.k, true],
    ['First result, before the repair', R.registered.primary.pooled.k, true], ['Older markets, scheduled end', R.older.pooled.k, true]];
  const vals = rows.flatMap(([, k]) => [k.lo, k.hi]);
  const [min, max] = span([...vals, 0, 1], 0.5);
  forest('share-of-correction.svg', { title: "How much of the app's correction really showed up", sub: 'Above 0.5 the app is closer to the truth than the price; below 0.5 the price is closer. Bars are 95% intervals.', rows, value: (v) => v.toFixed(2).replace('-', '−'), min: Math.max(-3, min), max: Math.min(3, max), step: 0.5, tick: (v) => v.toFixed(1).replace('-', '−'), refs: [{ v: 0, label: 'Price right' }, { v: 0.5, label: 'Tie' }, { v: 1, label: 'App right' }] });
}

// ── 3. Return on the suggested bets ──
{
  const names = { noCosts: 'No spread, no fee', oneTick: '0.1c spread, real fees', base: 'Base: estimated spread, real fees', currentFees: "Estimated spread, app's current fee table", doubleSpread: 'Double spread, real fees' };
  const block = (label, b) => [[label, b.base.pooled?.roi, true], ...Object.entries(names).filter(([k]) => k !== 'base').map(([k, n]) => [`   ${n}`, b[k].pooled?.roi])];
  const rows = [...block('A. All prices: estimated spread, real fees', R.betting), ...block('B. Trading both ways: same costs', R.bettingTraded),
    ['Actual close, all prices', R.bettingClose.base.pooled?.roi, true], ['Actual close, trading both ways', R.bettingTradedClose.base.pooled?.roi, true], ['First result, before the repair', R.registeredBetting.scheduledEnd.roi, true]];
  const [min, max] = span([...rows.filter(([, v]) => v).flatMap(([, v]) => [v.lo, v.hi]), 0, R.betting.base.pooled.claimedRoi], 0.01);
  forest('betting.svg', { title: "Return on the app's suggested bets", sub: 'Profit as a share of the money staked, 1 April to 21 December 2026. Bars are 95% intervals.', rows, value: (v) => `${pct(v)}%`, min, max, step: max - min > 0.1 ? 0.02 : 0.01, tick: (v) => `${pct(Math.abs(v) < 1e-9 ? 0 : v, 0)}%`, refs: [{ v: 0, label: 'Break-even' }, { v: R.betting.base.pooled.claimedRoi, label: `App expects ${pct(R.betting.base.pooled.claimedRoi)}%` }], left: 330 });
}
console.log('charts written to', OUT);
