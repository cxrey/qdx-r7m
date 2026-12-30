/**
 * Lint warnings may be silenced only where they are now. To add a line here is
 * to decide that a rule does not hold for some code: fix the cause instead.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { ESLint } from 'eslint';
import { describe, it, expect } from 'vitest';

const SILENCED = [
  'src/components/DualRangeSlider.jsx react-refresh/only-export-components',
  'src/components/DualRangeSlider.jsx react-refresh/only-export-components',
  'src/components/DualRangeSlider.jsx react-refresh/only-export-components',
  'src/contexts/PortfolioContext.jsx react-refresh/only-export-components',
  'src/contexts/PortfolioContext.jsx react-refresh/only-export-components',
];
const TURNED_OFF = ['react-hooks/refs'];

describe('silenced lint warnings', () => {
  it('are no more than those listed here', async () => {
    const files = readdirSync('.', { withFileTypes: true }).filter(({ name }) => !['node_modules', 'dist', '.git'].includes(name))
      .flatMap((entry) => (entry.isDirectory() ? readdirSync(entry.name, { recursive: true }).map((file) => join(entry.name, file)) : [entry.name]))
      .filter((file) => /\.[cm]?jsx?$/.test(file) && readFileSync(file, 'utf8').includes('eslint')); // only these can have such a comment
    expect(files.length).toBeGreaterThan(3);
    const results = await new ESLint({ allowInlineConfig: false }).lintFiles(files); // as if no comment said to look away
    const found = results.flatMap(({ filePath, messages }) => messages.map((m) => `${relative('.', filePath).split(sep).join('/')} ${m.ruleId ?? m.message}`));
    expect(found.sort()).toEqual(SILENCED);
  }, 20_000);

  it.each(['src/App.jsx', 'src/RefreshManager.js', 'src/__tests__/api.test.js', 'src/__benchmarks__/pipeline.bench.js'])('%s: no rule of the recommended sets is turned off, apart from those listed here', async (file) => {
    const { rules } = await new ESLint().calculateConfigForFile(file);
    const js = (await import('@eslint/js')).default.configs.recommended.rules;
    const hooks = (await import('eslint-plugin-react-hooks')).default.configs.flat.recommended.rules;
    const off = Object.keys({ ...js, ...hooks }).filter((rule) => !rules[rule]?.[0]);
    expect(off).toEqual(TURNED_OFF);
  });
});
