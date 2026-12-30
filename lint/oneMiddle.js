/**
 * Lint rule: only middleOf calculates the middle of a bid and an ask.
 *
 * It works out how often each value counts in a calculation: in
 * `bid + (ask - bid) / 2` both count half. A bid and an ask that count the same,
 * with the same sign, are a middle, or a sum on its way to one. So are two prices
 * that count half each, and an offer with half a spread added or taken off.
 * A variable whose name says nothing counts as what it was set to.
 */
const wordsOf = (name) => name.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean);
const UNITS = ['yes', 'no', 'cents'];
const PRICES = ['price', 'prices', 'px'];

/** 'bid', 'ask', 'price', 'half', 'spread' or null. The last word says what a value is: `bidSize` is no price. */
function kindOf(name) {
  const words = wordsOf(name);
  while (UNITS.includes(words.at(-1))) words.pop();
  const last = words.at(-1);
  if (words.includes('half') && ['half', 'spread'].includes(last)) return 'half';
  if (last === 'spread') return 'spread';
  const bid = words.some((w) => /^bids?$/.test(w));
  const ask = words.some((w) => /^(ask|offer)s?$/.test(w));
  if (![...PRICES, 'bid', 'bids', 'ask', 'asks', 'offer', 'offers'].includes(last) || (bid && ask)) return null;
  return bid ? 'bid' : ask ? 'ask' : 'price';
}

const isText = (node) => node.type === 'TemplateLiteral' || (node.type === 'Literal' && typeof node.value === 'string');
const isNumber = (node) => node.type === 'Literal' && typeof node.value === 'number';
/** What `Number(price ?? '0')` turns into a number, or null when the call does something else. */
function turnedIntoNumber({ type, callee, arguments: given }) {
  if (type !== 'CallExpression' || given.length === 0 || !/^(Number|(Number )?parseFloat)$/.test(nameOf(callee))) return null;
  return given[0].type === 'LogicalExpression' ? given[0].left : given[0];
}

/** `bids[0].price` → "bids price": what a value is called. */
function nameOf(node) {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'ChainExpression') return nameOf(node.expression);
  const text = turnedIntoNumber(node);
  if (text) return nameOf(text);
  if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') return nameOf(node.callee.object);
  if (node.type !== 'MemberExpression') return '';
  const { property, computed } = node;
  const own = !computed ? property.name : property.type === 'Literal' ? property.value : '';
  return `${nameOf(node.object)} ${own ?? ''}`;
}

/** Whether a call gives a price: of what it is called, or of what it is given. */
function givesPrice({ callee, arguments: given }) {
  const isPrice = (name) => ['bid', 'ask', 'price'].includes(kindOf(name));
  const list = callee.type === 'MemberExpression' ? nameOf(callee.object) : ''; // bids.map((x) => x.price)
  return isPrice(nameOf(callee)) || given.some((arg) => {
    const x = arg.type === 'SpreadElement' ? arg.argument : arg;
    if (x.type === 'ArrowFunctionExpression') return isPrice(nameOf(x.body)) && isPrice(`${list} ${nameOf(x.body)}`);
    return x.type === 'CallExpression' ? givesPrice(x) : isPrice(nameOf(x));
  });
}

function isMiddle(parts) {
  const all = [...parts.values()].filter((p) => p.times !== 0);
  const of = (...kinds) => all.filter((p) => kinds.includes(p.kind));
  if (of('bid').some((b) => of('ask').some((a) => a.times === b.times))) return true;
  if (of('bid', 'ask', 'price').filter((p) => p.times === 0.5).length >= 2) return true;
  return of('bid', 'ask').some((p) => p.times === 1) && (of('half').length > 0 || of('spread').some((p) => Math.abs(p.times) === 0.5));
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: { middle: 'The middle of a bid and an ask is calculated only by middleOf in src/utils/quotePrice.js: it is no price when they are far apart, and then middleOf gives null.' },
  },
  create(context) {
    const { sourceCode } = context;
    const text = (node) => sourceCode.getText(node);
    const one = (key, kind) => new Map([[key, { times: 1, kind }]]);
    const scaled = (parts, by) => parts && new Map([...parts].map(([key, p]) => [key, { ...p, times: p.times * by }]));

    /** What a variable was set to, as partsOf gives it. */
    const known = new Map();
    function partsOfVariable(node) {
      const own = one(node.name, kindOf(node.name));
      let scope = sourceCode.getScope(node);
      while (scope && !scope.set.has(node.name)) scope = scope.upper;
      const variable = scope?.set.get(node.name);
      if (own.get(node.name).kind || !variable || variable.defs.length !== 1) return own;
      if (known.has(variable)) return known.get(variable);
      known.set(variable, own); // while it is worked out, so that a loop ends
      const [{ type, name, node: declared }] = variable.defs;
      const setAgain = variable.references.some((r) => r.isWrite() && !r.init);
      const property = name.parent.type === 'AssignmentPattern' ? name.parent.parent : name.parent;
      let parts = own;
      if (property.type === 'Property') parts = one(node.name, kindOf(nameOf(property.key))); // { bestBid: lo }
      else if (type === 'Variable' && declared.id === name && declared.init && !setAgain) parts = partsOf(declared.init);
      if (parts && isMiddle(parts)) parts = own; // reported where it is calculated
      known.set(variable, parts);
      return parts;
    }

    /** What a calculation adds up: source text → { times, kind }, or null when it is not one of numbers. */
    function partsOf(node) {
      if (isText(node)) return null;
      if (node.type === 'Identifier') return partsOfVariable(node);
      if (node.type === 'ChainExpression') return partsOf(node.expression);
      if (node.type === 'LogicalExpression') return isText(node.right) ? null : partsOf(node.left); // bid ?? 0
      if (node.type === 'UnaryExpression' && '+-'.includes(node.operator)) return scaled(partsOf(node.argument), node.operator === '-' ? -1 : 1);
      if (node.type === 'CallExpression') {
        const number = turnedIntoNumber(node);
        return number ? partsOf(number) : one(text(node), givesPrice(node) ? 'price' : null);
      }
      if (node.type === 'BinaryExpression' && '+-'.includes(node.operator)) {
        const [left, right] = [partsOf(node.left), scaled(partsOf(node.right), node.operator === '-' ? -1 : 1)];
        if (!left || !right) return null;
        const sum = new Map(left);
        for (const [key, p] of right) sum.set(key, { ...p, times: p.times + (sum.get(key)?.times ?? 0) });
        return sum;
      }
      if (node.type === 'BinaryExpression' && '*/'.includes(node.operator)) {
        const { left, right, operator } = node;
        if (isNumber(right)) return scaled(partsOf(left), operator === '/' ? 1 / right.value : right.value);
        if (isNumber(left) && operator === '*') return scaled(partsOf(right), left.value);
      }
      return one(text(node), kindOf(nameOf(node)));
    }

    const found = new Set(); // and what holds one, so that each is reported once
    return {
      'BinaryExpression:exit'(node) {
        if (found.has(node)) { found.add(node.parent); return; }
        const parts = partsOf(node);
        if (!parts || !isMiddle(parts)) return;
        found.add(node.parent);
        context.report({ node, messageId: 'middle' });
      },
    };
  },
};
