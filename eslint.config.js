import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'
import keepSavedData from './lint/keepSavedData.js'
import oneMiddle from './lint/oneMiddle.js'

// What the app is, as opposed to its tests
const APP = { files: ['src/**/*.{js,jsx,mjs,cjs}'], ignores: ['src/__tests__/**', 'src/__benchmarks__/**'] }
const except = (...owners) => ({ ...APP, ignores: [...APP.ignores, ...owners] })
const app = { rules: { 'one-middle': oneMiddle, 'keep-saved-data': keepSavedData } }

const rawPrices = [
  "Identifier[name='outcomePrices']:not(ObjectExpression > Property > .key)", // naming the field for schemas.js does not read it
  "Literal[value='outcomePrices']",
  "TemplateElement[value.raw='outcomePrices']",
].map((selector) => ({
  selector,
  message: 'The website\'s `outcomePrices` are read only by listedPrices in src/utils/outcomes.js, because they are the middle of any two offers, however far apart. For a price use yesPrice and noPrice of a processed market, for a result outcomeOf.',
}))

const fetchesBook = { group: ['**/api', '**/api.js'], importNames: ['fetchOrderBook'], message: 'Order books are downloaded only through downloadBook in src/orderBooks.js, which knows which do not exist and which are on their way.' }
const decidesWhen = { group: ['**/orderBooks', '**/orderBooks.js'], importNames: ['downloadBook'], message: 'When the book of the open market is downloaded is decided only by useOrderBook in src/hooks/useOrderBook.js. Ask it for the book and its state.' }

const OFF = '/^(skip|only|todo|fails|skipIf|runIf)$/'
// it('a', …), it.concurrent('a', …), it.each([…])('a', …), it.concurrent.each([…])('a', …)
const TEST_CALLS = ['callee', 'callee.object', 'callee.callee.object', 'callee.callee.object.object'].map((path) => `CallExpression[${path}.name=/^(it|test|describe)$/]`)
const switchedOff = [
  `MemberExpression[property.name=${OFF}]`,
  `MemberExpression[property.value=${OFF}]`,
  ...TEST_CALLS.map((call) => `${call} > ObjectExpression > Property[key.name=${OFF}]`),
  ...TEST_CALLS.map((call) => `${call} > ObjectExpression > Property[key.value=${OFF}]`),
  ...TEST_CALLS.map((call) => `${call}[arguments.length=1][arguments.0.type=/^(Literal|TemplateLiteral)$/]`), // without a function
  `ObjectPattern > Property[key.name=${OFF}]`,
].map((selector) => ({
  selector,
  message: 'A test that is switched off, or that switches off the others, checks nothing. Fix the code. What is known to be broken goes in broken() in src/__tests__/helpers/invariant.js, which fails once it is mended.',
}))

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
      // App/ResultsTable/useAutoRefresh) so price ticks, one a second, don't
      // recreate memoized row data. Those mirrors are read during render by
      // design; the effect-based alternative would read stale values. The
      // experimental refs rule cannot distinguish this pattern from misuse.
      'react-hooks/refs': 'off',
    },
  },
  // Each is done in one place: see onePlaceForPrices.test.js
  { ...except('src/utils/outcomes.js'), rules: { 'no-restricted-syntax': ['error', ...rawPrices] } },
  { ...except('src/utils/quotePrice.js'), plugins: { app }, rules: { 'app/one-middle': 'error' } },
  { ...except('src/orderBooks.js'), rules: { 'no-restricted-imports': ['error', { patterns: [fetchesBook] }] } },
  { files: ['src/App.jsx', 'src/components/**/*.{js,jsx}'], rules: { 'no-restricted-imports': ['error', { patterns: [fetchesBook, decidesWhen] }] } },
  // Saved data: `remove` is for a wallet's address that the user empties, an import that failed, and other people's trades that old versions stored
  { ...APP, plugins: { app }, rules: { 'app/keep-saved-data': 'error' } },
  { files: ['KellyEngine', 'PortfolioEngine', 'estimates', 'messages', 'resultWatch', 'storedNotes'].map((name) => `src/${name}.js`), rules: { 'app/keep-saved-data': ['error', { write: true }] } },
  { files: ['keptSettings', 'backup', 'TradeFlowEngine'].map((name) => `src/${name}.js`), rules: { 'app/keep-saved-data': ['error', { write: true, remove: true }] } },
  { files: ['src/__tests__/**/*.{js,jsx}', '**/*.{test,spec}.{js,jsx}'], rules: { 'no-restricted-syntax': ['error', ...switchedOff] } },
  {
    // Benchmarks run under Node (tsx), not the browser
    files: ['src/__benchmarks__/**/*.js'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
])
