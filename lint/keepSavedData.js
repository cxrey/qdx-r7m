/** Lint rule: app code deletes nothing that the browser keeps for the user. */
const nameOf = (node, computed) => (computed ? (node.type === 'Literal' ? node.value : null) : node.name);
/** `localStorage`, also as `window.localStorage`. */
const isStorage = (node) => {
  if (node.type === 'ChainExpression') return isStorage(node.expression);
  return node.type === 'Identifier' ? node.name === 'localStorage' : node.type === 'MemberExpression' && nameOf(node.property, node.computed) === 'localStorage';
};

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      deletes: 'Never delete what the user saved. Correct it by adding: keep the earlier value in the same record, as `earlier` in the journal does. A setting that the user empties goes through keepSetting in src/keptSettings.js.',
    },
  },
  create(context) {
    const report = (node) => context.report({ node, messageId: 'deletes' });
    return {
      MemberExpression(node) {
        const name = nameOf(node.property, node.computed);
        if (name === 'removeItem' || (name === 'clear' && isStorage(node.object))) report(node);
      },
      'ObjectPattern > Property'(node) {
        if (nameOf(node.key, node.computed) === 'removeItem') report(node);
      },
      "UnaryExpression[operator='delete']"(node) {
        const target = node.argument.type === 'ChainExpression' ? node.argument.expression : node.argument;
        if (target.type === 'MemberExpression' && isStorage(target.object)) report(node);
      },
    };
  },
};
