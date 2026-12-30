/**
 * Lint rule: only middleOf calculates the middle of a bid and an ask.
 *
 * It works out how often each value counts in a calculation: in
 * `bid + (ask - bid) / 2` both count half. A bid and an ask that count the same,
 * with the same sign, are a middle, or a sum on its way to one. So are two prices
 * that count half each, and an offer with half a spread added or taken off.
 */
const wordsOf = (name) => name.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/);
const NO_PRICE = ['size', 'length', 'depth', 'levels', 'count', 'volume', 'time', 'fee', 'id'];

/** 'bid', 'ask', 'price', 'half', 'spread' or null, by what the code calls it. */
function kindOf(name) {
  const words = wordsOf(name);
  if (words.some((w) => NO_PRICE.includes(w))) return null;
  const has = (...any) => words.some((w) => any.includes(w));
  if (has('half')) return 'half';
  if (has('spread')) return 'spread';
  if (has('bid', 'bids')) return has('ask', 'asks') ? null : 'bid';
  if (has('ask', 'asks', 'offer', 'offers')) return 'ask';
  return has('price') ? 'price' : null;
}

const isText = (node) => node.type === 'TemplateLiteral' || (node.type === 'Literal' && typeof node.value === 'string');

/** `bids[0].price` → "bids price": what a value is called. */
function nameOf(node, text) {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression') {
    const own = node.computed ? (isText(node.property) ? String(node.property.value ?? '') : '') : node.property.name ?? '';
    return `${nameOf(node.object, text)} ${own}`;
  }
  // The highest or lowest of some prices is one of them
  if (node.type === 'CallExpression' && /^Math\.(min|max)$/.test(text(node.callee))) return node.arguments.map(text).join(' ');
  return '';
}

/** What a calculation adds up: source text → { times, kind }, or null when it is not one of numbers. */
function partsOf(node, text) {
  const scaled = (parts, by) => parts && new Map([...parts].map(([key, p]) => [key, { ...p, times: p.times * by }]));
  const inner = (x) => partsOf(x, text);
  if (isText(node)) return null;
  if (node.type === 'ChainExpression') return inner(node.expression);
  if (node.type === 'LogicalExpression') return inner(node.left); // bid ?? 0
  if (node.type === 'UnaryExpression' && '+-'.includes(node.operator)) return scaled(inner(node.argument), node.operator === '-' ? -1 : 1);
  if (node.type === 'CallExpression' && ['Number', 'parseFloat'].includes(node.callee.name) && node.arguments.length === 1) return inner(node.arguments[0]);
  if (node.type === 'BinaryExpression' && '+-'.includes(node.operator)) {
    const [left, right] = [inner(node.left), scaled(inner(node.right), node.operator === '-' ? -1 : 1)];
    if (!left || !right) return null;
    for (const [key, p] of right) left.set(key, { ...p, times: p.times + (left.get(key)?.times ?? 0) });
    return left;
  }
  if (node.type === 'BinaryExpression' && '*/'.includes(node.operator)) {
    const { left, right, operator } = node;
    if (typeof right.value === 'number') return scaled(inner(left), operator === '/' ? 1 / right.value : right.value);
    if (typeof left.value === 'number' && operator === '*') return scaled(inner(right), left.value);
  }
  return new Map([[text(node), { times: 1, kind: kindOf(nameOf(node, text)) }]]);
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
    const text = (node) => context.sourceCode.getText(node);
    const found = new Set(); // and what holds one, so that each is reported once
    return {
      'BinaryExpression:exit'(node) {
        if (found.has(node)) { found.add(node.parent); return; }
        const parts = partsOf(node, text);
        if (!parts || !isMiddle(parts)) return;
        found.add(node.parent);
        context.report({ node, messageId: 'middle' });
      },
    };
  },
};
