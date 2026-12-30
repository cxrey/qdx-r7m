// Proves that the checker works, before it judges the app: made-up pages with
// planted errors of every kind and with correct texts are put on the screen of
// a real browser, read and judged. Every planted error must be flagged, with
// the right reason, and every correct text accepted.
//
//   node 02-prove.mjs
import { openBrowser, readScreen } from './reader.mjs';
import { judge } from './rules.mjs';

const at = (time, day = '2026-12-30') => Date.parse(`${day}T${time}:00Z`);
const now = at('15:00');
const WHY = 'Nobody could trade near the middle of this.'; // any sentence
const examples = [];
/** Planted for one side at a time. `code`: the reason the checker must give; null = correct. */
const add = (rule, side, truth, text, hover, code = null, what = '') => examples.push({ rule, side, truth, text, hover, code, what });

// In terms of the side that is shown. `flip` turns a market around, so that the same texts hold for No.
const flip = (truth) => ({ ...truth, bid: truth.ask == null ? null : 1 - truth.ask, ask: truth.bid == null ? null : 1 - truth.bid, last: truth.last ? 1 - truth.last : truth.last, seen: truth.seen?.map((s) => ({ ...s, price: 1 - s.price })) });

for (const side of ['Yes', 'No']) {
  const forSide = (truth) => (side === 'Yes' ? truth : flip(truth));
  const ok = (rule, truth, text, hover) => add(rule, side, forSide(truth), text, hover);
  const bad = (rule, code, what, truth, text, hover) => add(rule, side, forSide(truth), text, hover, code, what);

  // 1. Close together
  const close = { bid: 0.12, ask: 0.14, last: 0.2 };
  ok(1, close, '13.0¢', WHY);
  ok(1, close, '13¢', WHY);
  ok(1, { bid: 0.25, ask: 0.35 }, '30¢', WHY); // exactly 10c
  ok(1, { bid: 0.001, ask: 0.002 }, '0.15¢', WHY);
  ok(1, { bid: 0.4875, ask: 0.49 }, '48.88¢', WHY); // to 0.01¢
  bad(1, 'price', 'another price', close, '14¢', WHY);
  bad(1, 'price', 'the last trade instead', close, '20¢', WHY);
  bad(1, 'price', 'a range', close, '12¢ to 14¢', WHY);
  bad(1, 'price', 'nothing', close, '—', WHY);
  bad(1, 'earlier price', 'an earlier price beside a good one', { ...close, seen: [{ price: 0.3, from: at('14:00'), to: at('14:05') }] }, '13¢', `${WHY} It was 30¢ at 14:05.`);

  // 2. Wide, a trade is known
  const wide = { bid: 0.02, ask: 0.445, last: 0.03 };
  const timed = { ...wide, lastAt: at('14:05') };
  ok(2, wide, '3¢ last trade', `${WHY} The offers are 2¢ to 44.5¢.`);
  ok(2, wide, '3.0¢\nlast trade', `${WHY} The offers are 2¢ to 44.5¢.`);
  ok(2, timed, '3¢ last trade 14:05', `${WHY} The offers are 2¢ to 44.5¢.`);
  ok(2, timed, '3¢\nlast trade, 14:05', `${WHY} The offers are 2¢ to 44.5¢.`);
  ok(2, { ...wide, lastAt: at('09:30', '2026-12-28') }, '3¢ last trade 28 Dec', `${WHY} The offers are 2¢ to 44.5¢.`);
  ok(2, { bid: 0.25, ask: 0.351, last: 0.3 }, '30¢ last trade', `${WHY} The offers are 25¢ to 35.1¢.`); // just over 10c
  bad(2, 'price', 'the midpoint', wide, '23.25¢', `${WHY} The offers are 2¢ to 44.5¢.`);
  bad(2, 'price', 'the midpoint, labeled as a trade', wide, '23.25¢ last trade', `${WHY} The offers are 2¢ to 44.5¢.`);
  bad(2, 'price', 'the trade without its label', wide, '3¢', `${WHY} The offers are 2¢ to 44.5¢.`);
  bad(2, 'price', 'the trade of the other side', wide, '97¢ last trade', `${WHY} The offers are 2¢ to 44.5¢.`);
  bad(2, 'price', 'the range instead', wide, '2¢ to 44.5¢', `${WHY} The offers are 2¢ to 44.5¢.`);
  bad(2, 'price', '50¢ for a market nobody set', wide, '50.0¢', WHY);
  bad(2, 'price', 'the label "old"', wide, '3¢ old', `${WHY} The offers are 2¢ to 44.5¢.`);
  bad(2, 'removed label', 'the label "old" added', wide, '3¢ last trade old', `${WHY} The offers are 2¢ to 44.5¢.`);
  bad(2, 'removed label', '"out of date" on hover', wide, '3¢ last trade', 'This price is out of date: the offers are 2¢ to 44.5¢.');
  bad(2, 'range on hover', 'no range on hover', wide, '3¢ last trade', WHY);
  bad(2, 'range on hover', 'the other side\'s range on hover', wide, '3¢ last trade', `${WHY} The offers are 55.5¢ to 98¢.`);
  bad(2, 'trade time', 'no time, though it is known', timed, '3¢ last trade', `${WHY} The offers are 2¢ to 44.5¢.`);
  bad(2, 'trade time', 'another time', timed, '3¢ last trade 14:06', `${WHY} The offers are 2¢ to 44.5¢.`);
  bad(2, 'trade time', 'the time without the date', { ...wide, lastAt: at('14:05', '2026-12-28') }, '3¢ last trade 14:05', `${WHY} The offers are 2¢ to 44.5¢.`);
  bad(2, 'trade time', 'a time that nobody gave', wide, '3¢ last trade 14:05', `${WHY} The offers are 2¢ to 44.5¢.`);
  bad(2, 'no explanation', 'no explanation', wide, '3¢ last trade', '2¢ to 44.5¢');

  // 3. Wide, no trade known
  const untraded = { bid: 0.02, ask: 0.445, last: null };
  ok(3, untraded, '2¢ to 44.5¢', WHY);
  ok(3, { ...untraded, last: 0 }, '2.0¢ to 44.5¢', WHY); // the website's 0 is no trade
  bad(3, 'price', 'the midpoint', untraded, '23.25¢', WHY);
  bad(3, 'price', '50¢', untraded, '50¢', WHY);
  bad(3, 'price', 'the midpoint marked "old"', untraded, '23.25¢ old', WHY);
  bad(3, 'price', 'a trade that never was', untraded, '2¢ last trade', `${WHY} The offers are 2¢ to 44.5¢.`);
  bad(3, 'price', 'the other side\'s range', untraded, '55.5¢ to 98¢', WHY);
  bad(3, 'price', 'one end wrong', untraded, '2¢ to 45¢', WHY);
  bad(3, 'price', 'the wrong way round', untraded, '44.5¢ to 2¢', WHY);
  bad(3, 'price', '"no price"', untraded, 'no price', WHY);
  bad(3, 'unknown number', 'a midpoint on hover', untraded, '2¢ to 44.5¢', `${WHY} The middle is 23.25¢.`);

  // 4. Only sellers, only buyers
  for (const [last, trade] of [[null, ''], [0.2, ' The last trade was at 20¢.']]) {
    const sellers = { bid: null, ask: 0.25, last };
    const buyers = { bid: 0.78, ask: null, last };
    const known = last ? 'trade known' : 'no trade';
    ok(4, sellers, 'below 25¢', WHY + trade);
    ok(4, { ...sellers, bid: 0 }, 'below 25.0¢', WHY + trade); // the website's 0 is no offer
    ok(4, buyers, 'above 78¢', WHY + trade);
    ok(4, { ...buyers, ask: 1 }, 'above 78¢', WHY + trade); // and so is 1
    for (const [name, truth, right, turned] of [['sellers', sellers, 25, 'above 25¢'], ['buyers', buyers, 78, 'below 78¢']]) {
      bad(4, 'price', `${name}, ${known}: the midpoint with nothing`, truth, name === 'sellers' ? '12.5¢' : '89¢', WHY + trade);
      bad(4, 'price', `${name}, ${known}: a plain price`, truth, `${right}¢`, WHY + trade);
      bad(4, 'price', `${name}, ${known}: 50¢`, truth, '50¢', WHY + trade);
      bad(4, 'price', `${name}, ${known}: turned around`, truth, turned, WHY + trade);
      bad(4, 'price', `${name}, ${known}: another number`, truth, name === 'sellers' ? 'below 26¢' : 'above 77¢', WHY + trade);
      bad(4, 'price', `${name}, ${known}: "no price"`, truth, 'no price', WHY + trade);
      bad(4, 'price', `${name}, ${known}: the last trade instead`, truth, '20¢ last trade', WHY + trade);
      bad(4, 'removed label', `${name}, ${known}: the label "old"`, truth, name === 'sellers' ? 'below 25¢ old' : 'above 78¢ old', WHY + trade);
      const text = name === 'sellers' ? 'below 25¢' : 'above 78¢';
      if (last) {
        bad(4, 'last trade on hover', `${name}: the trade is not on hover`, truth, text, WHY);
        bad(4, 'last trade on hover', `${name}: another trade on hover`, truth, text, `${WHY} The last trade was at 80¢.`);
      } else bad(4, 'last trade on hover', `${name}: a trade on hover that never was`, truth, text, `${WHY} The last trade was at ${right}¢.`);
    }
  }

  // 5. No offers
  const nothing = { bid: null, ask: null, last: null };
  const only = { bid: 0, ask: 1, last: 0.62 };
  ok(5, nothing, 'no price', WHY);
  ok(5, { bid: 0, ask: 1, last: 0 }, 'no price', WHY);
  ok(5, only, '62¢ last trade', WHY);
  ok(5, { ...only, lastAt: at('08:01') }, '62¢ last trade 08:01', WHY);
  bad(5, 'price', '50¢ for a new market', nothing, '50.0¢', WHY);
  bad(5, 'price', 'a dash', nothing, '—', WHY);
  bad(5, 'price', 'an invented trade', nothing, '50¢ last trade', WHY);
  bad(5, 'price', 'an invented range', nothing, '0¢ to 100¢', WHY);
  bad(5, 'price', '"no price", though a trade is known', only, 'no price', WHY);
  bad(5, 'price', 'the trade without its label', only, '62¢', WHY);
  bad(5, 'price', 'the trade of the other side', only, '38¢ last trade', WHY);
  bad(5, 'trade time', 'no time, though it is known', { ...only, lastAt: at('08:01') }, '62¢ last trade', WHY);
  bad(5, 'removed label', '"out of date" on hover', only, '62¢ last trade', 'This price is out of date, as nobody offers anything.');

  // 6. A reliable price was seen earlier: each state from 2 to 5, with it on hover
  const seen = [{ price: 0.4, from: at('13:00'), to: at('13:30') }, { price: 0.12, from: at('13:30'), to: at('14:05') }];
  const states = [
    ['wide, traded', { ...wide, seen }, '3¢ last trade', `${WHY} The offers are 2¢ to 44.5¢.`],
    ['wide', { ...untraded, seen }, '2¢ to 44.5¢', WHY],
    ['only sellers', { bid: null, ask: 0.25, last: null, seen }, 'below 25¢', WHY],
    ['only buyers', { bid: 0.78, ask: null, last: 0.2, seen }, 'above 78¢', `${WHY} The last trade was at 20¢.`],
    ['none, traded', { ...only, seen }, '62¢ last trade', WHY],
    ['none', { ...nothing, seen }, 'no price', WHY],
  ];
  for (const [name, truth, text, hover] of states) {
    ok(6, truth, text, `${hover} The price was 12¢ at 14:05.`);
    ok(6, truth, text, `${hover} The price was 12¢ at 13:41.`); // it was then, too
    bad(6, 'earlier price', `${name}: the earlier price is not on hover`, truth, text, hover);
    bad(6, 'earlier price', `${name}: another earlier price`, truth, text, `${hover} The price was 13¢ at 14:05.`);
    bad(6, 'earlier price', `${name}: the earlier price of the other side`, truth, text, `${hover} The price was 88¢ at 14:05.`);
    bad(6, 'earlier price', `${name}: not the latest one`, truth, text, `${hover} The price was 40¢ at 13:15.`);
    bad(6, 'earlier price', `${name}: a time when it was not`, truth, text, `${hover} The price was 12¢ at 14:30.`);
    bad(6, 'earlier price', `${name}: without a time`, truth, text, `${hover} The price was 12¢.`);
    bad(6, 'price', `${name}: the earlier price as the current one`, truth, '12¢', `${hover} The price was 12¢ at 14:05.`);
    bad(6, 'price', `${name}: the earlier price marked "old"`, truth, '12¢ old', `${hover} The price was 12¢ at 14:05.`);
    bad(6, 'earlier price', `${name}: an earlier price that nobody saw`, { ...truth, seen: undefined }, text, `${hover} The price was 12¢ at 14:05.`);
  }
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const { browser, context } = await openBrowser({ height: 60 * examples.length + 400 });
const page = await context.newPage();

// The table: one row for each example, with the other side empty
const cell = (e, side, i) => {
  if (e.side !== side) return '<div>?</div>';
  const text = esc(e.text).replace('\n', '<br>');
  // The hover text may sit on the cell, or on something in it
  return i % 2 ? `<div title="${esc(e.hover)}">${text}</div>` : `<div title="${side}"><span title="${esc(e.hover)}">${text}</span></div>`;
};
await page.setContent(`<style>body{margin:0;font:13px sans-serif}.g{display:grid;grid-template-columns:200px 180px 180px 90px;height:44px;overflow:hidden}</style>
  <div class="g">${['Market', 'Yes', 'No', 'Volume'].map((t) => `<div>${t}</div>`).join('')}</div>
  ${examples.map((e, i) => `<div class="market-row"><div class="g"><div><a href="http://x/${i}">Example ${i}</a></div>${cell(e, 'Yes', i)}${cell(e, 'No', i)}<div>1</div></div></div>`).join('')}`);
const { table } = await readScreen(page);

// An opened market: the same examples, a few at a time
const opened = [];
for (const [i, e] of examples.entries()) {
  await page.setContent(`<h2>Q</h2><div><span>Yes: <span title="${esc(e.hover)}">${esc(e.text)}</span></span> <span>No: <span title="${esc(e.hover)}">${esc(e.text)}</span></span></div>
    <div><div>Share Price</div><div><div><div>Yes</div><div title="${esc(e.hover)}">${esc(e.text)}</div></div><div><div>No</div><div title="${esc(e.hover)}">${esc(e.text)}</div></div></div></div>`);
  opened[i] = (await readScreen(page)).panel.filter((p) => p.side === e.side);
}

// Text that does not fit into its cell, and text under another element
await page.setContent(`<style>.g{display:grid;grid-template-columns:200px 60px 60px 90px;height:44px;overflow:hidden;font:13px sans-serif}</style>
  <div class="g">${['Market', 'Yes', 'No', 'Volume'].map((t) => `<div>${t}</div>`).join('')}</div>
  <div class="market-row"><div class="g"><div><a href="http://x/">A</a></div><div style="white-space:nowrap">10.55¢ to 99.95¢</div><div>5¢</div><div>1</div></div></div>`);
const narrow = (await readScreen(page)).table[0];
await browser.close();

const failures = [];
if (table.length !== examples.length) failures.push(`the reader found ${table.length} of ${examples.length} rows`);
if (!narrow.Yes.cut || narrow.No.cut) failures.push('text that sticks out of its cell is not told from text that fits');
let flagged = 0;
let accepted = 0;
examples.forEach((e, i) => {
  const readings = [table[i]?.[e.side], ...opened[i]];
  if (readings.length !== 3) failures.push(`example ${i} was read ${readings.length} times, not 3`);
  for (const reading of readings) {
    const { errors } = judge({ side: e.side, text: reading?.text, hover: reading?.hover, truth: e.truth, now });
    const codes = errors.map((x) => x.code);
    const right = e.code ? codes.includes(e.code) : codes.length === 0;
    if (!right) failures.push(`rule ${e.rule}, ${e.side}, ${e.what || 'correct'}: “${e.text}” / “${e.hover}” → ${JSON.stringify(errors)}`);
    else if (e.code) flagged++; else accepted++;
  }
});
const count = (test) => examples.filter(test).length;
console.log(`Planted errors: ${count((e) => e.code)} (${count((e) => e.code && e.side === 'Yes')} for Yes, ${count((e) => e.code && e.side === 'No')} for No); each read in 3 places: ${flagged} flagged with the right reason.`);
for (const rule of [1, 2, 3, 4, 5, 6]) console.log(`  rule ${rule}: ${count((e) => e.code && e.rule === rule)} planted, ${count((e) => !e.code && e.rule === rule)} correct`);
console.log(`Correct examples: ${count((e) => !e.code)}; each read in 3 places: ${accepted} accepted.`);
if (failures.length) { console.error(`${failures.length} WRONG:\n${failures.slice(0, 40).join('\n')}`); process.exit(1); }
console.log('The checker got all of them right.');
