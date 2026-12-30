import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

// The prices that the website lists are read in one place, and the middle of a
// bid and an ask is calculated in one place: tests in onePlaceForPrices.test.js.
const rawPrices = {
  message: 'The website\'s `outcomePrices` are read only by listedPrices in src/utils/outcomes.js, because they are the middle of any two offers, however far apart. For a price use yesPrice and noPrice of a processed market, for a result outcomeOf.',
  selectors: [
    "Identifier[name='outcomePrices']:not(ObjectExpression > Property > .key)", // naming the field for schemas.js does not read it
    "Literal[value='outcomePrices']",
    "TemplateElement[value.raw='outcomePrices']",
  ],
}
const OFFER = 'Identifier[name=/^(best_?)?(bid|ask)s?(_?price)?$/i]'
const HALF = ":matches(BinaryExpression[operator='/'][right.value=2], BinaryExpression[operator='*'][right.value=0.5], BinaryExpression[operator='*'][left.value=0.5])"
const NO_TEXT = `:not(:has(TemplateLiteral)):not(:has(BinaryExpression > Literal[raw=/^["']/]))` // text that names both is no sum
const middle = {
  message: 'The middle of a bid and an ask is calculated only by middleOf in src/utils/quotePrice.js, because it is no price when they are far apart. An average of something else belongs in a file that eslint.config.js lists for it.',
  selectors: [
    `${HALF} > BinaryExpression[operator='+']`, // (a + b) / 2
    `BinaryExpression[operator='+']:has(${OFFER.replace('(bid|ask)', 'bid')}):has(${OFFER.replace('(bid|ask)', 'ask')})${NO_TEXT}`, // bid + ask
    `BinaryExpression[operator=/^[+-]$/]:has(${OFFER}):has(${HALF})${NO_TEXT}`, // bid + spread / 2
  ],
}
const only = (...rules) => ({
  'no-restricted-syntax': ['error', ...rules.flatMap(({ message, selectors }) => selectors.map((selector) => ({ selector, message })))],
})

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      'no-unused-vars': ['error', {
        varsIgnorePattern: '^[A-Z_]',
        argsIgnorePattern: '^_',
        // Allow `const { search, ...rest } = filters` to strip keys
        ignoreRestSiblings: true,
      }],
      // The codebase deliberately mirrors frequently-changing values into
      // refs during render (e.g. `marketsRef.current = rawMarkets` in
      // App/ResultsTable/useAutoRefresh) so 7-updates/sec price ticks don't
      // recreate memoized row data. Those mirrors are read during render by
      // design; the effect-based alternative would read stale values. The
      // experimental refs rule cannot distinguish this pattern from misuse.
      'react-hooks/refs': 'off',
    },
  },
  {
    files: ['src/**/*.{js,jsx}'],
    ignores: ['src/__tests__/**', 'src/__benchmarks__/**'],
    rules: only(rawPrices, middle),
  },
  { files: ['src/utils/outcomes.js'], rules: only(middle) },
  { files: ['src/utils/quotePrice.js'], rules: only(rawPrices) },
  { files: ['src/confidenceSequence.js'], rules: only(rawPrices) }, // halves an interval of probabilities
  {
    // Benchmarks run under Node (tsx), not the browser
    files: ['src/__benchmarks__/**/*.js'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
])
