/**
 * Lint may be silenced only where it is now. To add a line here is to decide
 * that a rule does not hold for some code: fix the cause instead.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import js from '@eslint/js';
import { ESLint } from 'eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import { describe, it, expect } from 'vitest';

const SILENCED = [
  'src/components/DualRangeSlider.jsx react-refresh/only-export-components',
  'src/components/DualRangeSlider.jsx react-refresh/only-export-components',
  'src/components/DualRangeSlider.jsx react-refresh/only-export-components',
  'src/contexts/PortfolioContext.jsx react-refresh/only-export-components',
  'src/contexts/PortfolioContext.jsx react-refresh/only-export-components',
];
// The recommended rules that eslint.config.js changes
const CHANGED = {
  'no-unused-vars': [2, { varsIgnorePattern: '^[A-Z_]', argsIgnorePattern: '^_', ignoreRestSiblings: true }],
  'react-hooks/refs': [0],
};

const files = readdirSync('.', { withFileTypes: true }).filter(({ name }) => !['node_modules', 'dist', '.git'].includes(name))
  .flatMap((entry) => (entry.isDirectory() ? readdirSync(entry.name, { recursive: true }).map((file) => join(entry.name, file)) : [entry.name]))
  .filter((file) => /\.[cm]?jsx?$/.test(file));
const named = (file) => relative('.', file).split(sep).join('/');

describe('silenced lint warnings', () => {
  it('by a comment: no more than those listed here', async () => {
    const withComment = files.filter((file) => /eslint|\/\*\s*(globals?|exported)\b/.test(readFileSync(file, 'utf8'))); // only these can silence something
    expect(withComment.length).toBeGreaterThan(3);
    const results = await new ESLint({ allowInlineConfig: false }).lintFiles(withComment); // as if no comment said to look away
    const found = results.flatMap(({ filePath, messages }) => messages.map((m) => `${named(filePath)} ${m.ruleId ?? m.message}`));
    expect(found.sort()).toEqual(SILENCED);
  }, 20_000);

  it('in the settings: no file is left out, and no recommended rule is off or weaker for any, apart from those listed here', async () => {
    const eslint = new ESLint();
    const recommended = new ESLint({ overrideConfigFile: true, overrideConfig: [js.configs.recommended, reactHooks.configs.flat.recommended, reactRefresh.configs.vite].map((config) => ({ ...config, files: ['**/*.jsx'] })) });
    const { rules: wanted } = await recommended.calculateConfigForFile('src/App.jsx');
    const checked = files.filter((file) => /\.jsx?$/.test(file) || file.startsWith('src')); // the scripts of research/ are not linted
    expect(checked.length).toBeGreaterThan(200);
    const wrong = [];
    for (const file of checked) {
      const { rules = {}, languageOptions } = await eslint.calculateConfigForFile(file) ?? {}; // undefined for a file that is left out
      const known = file.startsWith(join('src', '__benchmarks__')) ? { ...globals.browser, ...globals.node } : globals.browser;
      for (const name of Object.keys(languageOptions?.globals ?? {})) if (!(name in known)) wrong.push(`${named(file)} may use ${name}`);
      for (const [rule, setting] of Object.entries({ ...wanted, ...CHANGED })) {
        if (JSON.stringify(rules[rule]?.[0] === 0 ? [0] : rules[rule]) !== JSON.stringify(setting)) wrong.push(`${named(file)} ${rule} ${JSON.stringify(rules[rule])}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 20_000);

  it('by the command: `npm run lint` fails on a warning, and pull requests run it', () => {
    expect(JSON.parse(readFileSync('package.json', 'utf8')).scripts.lint).toBe('eslint . --max-warnings 0');
    expect(existsSync('eslint-suppressions.json')).toBe(false); // ESLint's own list of errors to pass over
    const workflow = readFileSync('.github/workflows/tests.yml', 'utf8');
    expect(workflow).toMatch(/^on:\n {2}pull_request:\n\n[^]*^ {6}- run: npm run lint$/m);
    expect(workflow).not.toMatch(/continue-on-error|\bif:/);
  });
});
