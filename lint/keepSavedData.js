/**
 * Lint rule: nothing that the browser keeps for the user is deleted or
 * overwritten by code that does not own it. `write` and `remove` in the options
 * are for the files that do. What clears everything is allowed nowhere.
 */
const nameOf = (node, computed) => (computed ? (node.type === 'Literal' ? node.value : null) : node.name);
const inner = (node) => (node.type === 'ChainExpression' ? node.expression : node);
const isNamed = (node, name) => (node.type === 'Identifier' ? node.name === name : node.type === 'MemberExpression' && nameOf(node.property, node.computed) === name);
/** `localStorage`, also as `window.localStorage`. */
const isStorage = (node) => isNamed(inner(node), 'localStorage');

export default {
  meta: {
    type: 'problem',
    schema: [{ type: 'object', properties: { write: { type: 'boolean' }, remove: { type: 'boolean' } }, additionalProperties: false }],
    messages: {
      deletes: 'Never delete what the user saved. Correct it by adding: keep the earlier value in the same record, as `earlier` in the journal does.',
      writes: 'Never write saved data from here, because what was there would be lost. Use the function of the module that owns it, such as saveEstimate, saveJournalEntry or addManualPosition, or for a setting keepSetting in src/keptSettings.js.',
    },
  },
  create(context) {
    const { write = false, remove = false } = context.options[0] ?? {};
    const report = (node, messageId) => context.report({ node, messageId });
    const property = (node) => {
      const target = inner(node);
      return target.type === 'MemberExpression' && isStorage(target.object);
    };
    return {
      MemberExpression(node) {
        const name = nameOf(node.property, node.computed);
        if (name === 'clear' && isStorage(node.object)) report(node, 'deletes');
        if (name === 'removeItem' && !remove && !isNamed(inner(node.object), 'sessionStorage')) report(node, 'deletes');
        if (name === 'setItem' && !write && !isNamed(inner(node.object), 'sessionStorage')) report(node, 'writes');
      },
      'ObjectPattern > Property'(node) {
        if (['removeItem', 'setItem'].includes(nameOf(node.key, node.computed))) report(node, 'deletes');
      },
      "UnaryExpression[operator='delete']"(node) { if (property(node.argument)) report(node, 'deletes'); },
      AssignmentExpression(node) { if (property(node.left)) report(node, 'writes'); },
    };
  },
};
