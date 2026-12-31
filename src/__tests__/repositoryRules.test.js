/** The rules of CLAUDE.md that can be checked. Each planted line below must fail, with a message that says what to do instead. */
import { readdirSync, readFileSync } from 'node:fs';
import { ESLint } from 'eslint';
import { describe, it, expect } from 'vitest';
import { notReported } from '../../lint/reportedChanges';
import { keepSetting } from '../keptSettings';

const eslint = new ESLint();
const ruleIds = ['app/keep-saved-data', 'no-restricted-syntax'];
const said = async (code, filePath) => {
  const [{ messages }] = await eslint.lintText(`${code}\n`, { filePath });
  expect(messages.filter((x) => x.fatal)).toEqual([]);
  return messages.filter((x) => ruleIds.includes(x.ruleId) && x.severity === 2).map((x) => x.message);
};
const allFiles = readdirSync('src', { recursive: true }).map((f) => `src/${f.replaceAll('\\', '/')}`).filter((f) => /\.[cm]?jsx?$/.test(f));

describe('saved data is never deleted', () => {
  const NEW = 'src/components/New.jsx';

  it.each([
    "localStorage.removeItem('pm_kelly_journal');",
    "window.localStorage.removeItem('pm_kelly_journal');",
    "globalThis.localStorage['removeItem']('pm_kelly_journal');",
    "const store = localStorage; store.removeItem('pm_kelly_journal');",
    "const { removeItem } = localStorage; removeItem.call(localStorage, 'x');",
    "Storage.prototype.removeItem.call(localStorage, 'x');",
    'localStorage.clear();',
    'window.localStorage.clear();',
    'globalThis.localStorage?.clear();',
    "delete localStorage.pm_kelly_journal;",
    "delete localStorage['pm_kelly_journal'];",
    "delete window.localStorage['pm_kelly_journal'];",
    "localStorage.setItem('pm_kelly_journal', '[]');",
    "window.localStorage.setItem('pm_kelly_journal', '[]');",
    "localStorage.pm_kelly_journal = '[]';",
    "localStorage['pm_kelly_journal'] = '[]';",
  ])('lint fails in app code on: %s', async (code) => {
    const messages = await said(code, NEW);
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) expect(message).toMatch(/^Never .*(Correct it by adding|keepSetting in src\/keptSettings\.js)/);
  });

  it.each(["localStorage.getItem('a');", "sessionStorage.removeItem('a');", 'const seen = new Map(); seen.clear();', "const o = { a: 1 }; delete o.a;"])('and accepts: %s', async (code) => {
    expect(await said(code, NEW)).toEqual([]);
  });

  it('in every file of the app: only those that own saved data write it, three of them remove something, each in one place, and none clears', async () => {
    const app = allFiles.filter((f) => !/^src\/__(tests|benchmarks)__\//.test(f));
    expect(app.length).toBeGreaterThan(80);
    const may = { write: [], remove: [], clear: [] };
    for (const file of app) {
      if ((await said("localStorage.setItem('x', 'y');", file)).length === 0) may.write.push(file);
      if ((await said("localStorage.removeItem('x');", file)).length === 0) may.remove.push(file);
      if ((await said('localStorage.clear();', file)).length === 0 || (await said('delete localStorage.x;', file)).length === 0) may.clear.push(file);
    }
    expect(may.write.sort()).toEqual(['KellyEngine', 'PortfolioEngine', 'TradeFlowEngine', 'backup', 'estimates', 'keptSettings', 'messages', 'resultWatch', 'storedNotes'].map((name) => `src/${name}.js`));
    // Other people's trades that old versions stored, the undoing of an import that failed, and a wallet's address that the user empties
    expect(may.remove.sort()).toEqual(['src/TradeFlowEngine.js', 'src/backup.js', 'src/keptSettings.js']);
    for (const file of may.remove) expect(readFileSync(file, 'utf8').match(/removeItem/g), file).toHaveLength(1);
    expect(may.clear).toEqual([]);
  }, 60_000);

  it('through keepSetting: it takes only settings, and empties only the address of the wallet', () => {
    for (const key of ['pm_kelly_journal', 'polymarket-portfolio-manual', 'pm_estimates:1', 'anything']) {
      for (const text of [null, '[]']) expect(() => keepSetting(key, text), key).toThrow(/is no setting/);
    }
    expect(() => keepSetting('pm_kelly_settings', null)).toThrow(/cannot be emptied/);
  });
});

describe('no test is switched off', () => {
  const TEST = 'src/__tests__/new.test.js';

  it.each([
    "it.skip('a', () => {});",
    "test.skip('a', () => {});",
    "describe.skip('a', () => {});",
    "it.only('a', () => {});",
    "describe.only('a', () => {});",
    "it.todo('a');",
    "it.fails('a', () => {});",
    "it.skipIf(true)('a', () => {});",
    "it.runIf(false)('a', () => {});",
    "it.skip.each([1])('a', () => {});",
    "it.concurrent.skip('a', () => {});",
    "it['skip']('a', () => {});",
    "it('a', { skip: true }, () => {});",
    "it('a', { 'skip': true }, () => {});",
    "it.concurrent('a', { skip: true }, () => {});",
    "it.each([1])('a', { skip: true }, () => {});",
    "it('a');",
    "describe('a');",
    "it.concurrent('a');",
    "it.each([1])('a');",
    "it.concurrent.each([1])('a', { skip: true }, () => {});",
    "it('a', { fails: true }, () => {});",
    "it('a', ({ skip }) => { skip(); });",
    "it('a', (context) => { context.skip(); });",
  ])('lint fails on: %s', async (code) => {
    const messages = await said(`import { describe, it, test } from 'vitest';\n${code}\n[describe, it, test].at(0);`, TEST);
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) expect(message).toMatch(/Fix the code.*broken\(\) in src\/__tests__\/helpers\/invariant\.js/);
  });

  it.each(["fetchPage({ skip: 20 });", "expect(o).toEqual({ only: 1 });", "it('a', { timeout: 5 }, () => {});", "it.each([1])('a', () => {});"])('and accepts: %s', async (code) => {
    expect(await said(code, TEST)).toEqual([]);
  });

  it('in every test file, and accepts the tests there are', async () => {
    const files = allFiles.filter((f) => f.startsWith('src/__tests__/') || /\.(test|spec)\./.test(f));
    expect(files.length).toBeGreaterThan(90);
    for (const file of ['src/new.test.js', 'src/components/new.spec.jsx', 'src/__tests__/new.test.jsx', 'research/new.test.js']) expect(await said("it.skip('a', () => {});", file), file).not.toEqual([]);
    for (const file of files) {
      expect(await said("it.skip('a', () => {});", file), file).not.toEqual([]);
      expect(await said(readFileSync(file, 'utf8'), file), file).toEqual([]);
    }
  }, 60_000);

  it('nor left out by the settings, the command, or the check on GitHub', () => {
    expect(JSON.parse(readFileSync('package.json', 'utf8')).scripts.test).toBe('vitest run');
    expect(readFileSync('vite.config.js', 'utf8')).not.toMatch(/\btest\s*:|vitest/); // no settings: every test file runs
    expect(readdirSync('.').filter((name) => /^vitest\./.test(name))).toEqual([]);
    expect(readFileSync('.github/workflows/tests.yml', 'utf8')).toMatch(/^ {6}- run: npm test$/m);
  });
});

describe('a pull request that changes tests or checks says so', () => {
  const REPORT = '# Fix\n\nText.\n\n## Changes to tests and checks\n\n- One test more.\n\n## Other\n\nText.';

  it.each([
    ['src/__tests__/a.test.js'], ['src/__tests__/helpers/app.js'], ['src/new.spec.jsx'], ['lint/oneMiddle.js'], ['eslint.config.js'], ['vite.config.js'], ['.github/workflows/tests.yml'],
  ])('%s', (file) => {
    const nothing = [null, '', 'Fixes a bug. Changes to tests and checks: one.', '## Changes to tests and checks\n\n## Other\n\nText.', '## Changes to tests and checks'];
    for (const body of nothing) expect(notReported(['src/App.jsx', file], body)).toMatch(/"## Changes to tests and checks"/);
    expect(notReported(['src/App.jsx', file], REPORT)).toBeNull();
    expect(notReported([file], REPORT.replaceAll('\n', '\r\n'))).toBeNull(); // as GitHub sends it
    expect(notReported([file], REPORT.replace('checks\n\n', 'checks:\n\n### Tests\n\n'))).toBeNull();
  });

  it('one that changes none needs no report', () => expect(notReported(['src/App.jsx', 'README.md', 'package.json'], null)).toBeNull());

  it('GitHub asks at each push and each change of the description', () => {
    const workflow = readFileSync('.github/workflows/report.yml', 'utf8');
    expect(workflow).toMatch(/^on:\n {2}pull_request:\n {4}types: \[opened, edited, reopened, synchronize\]\n\n/m);
    expect(workflow).toMatch(/^ {6}- run: git diff --no-renames --name-only HEAD\^1 HEAD \| node lint\/reportedChanges\.js\n {8}env:\n {10}BODY: \$\{\{ github\.event\.pull_request\.body \}\}$/m);
    expect(workflow).toMatch(/^ {8}shell: bash$/m); // then the step fails when Git does
    expect(workflow).not.toMatch(/continue-on-error|\bif:/);
  });
});

it('the README does not contain the name of the website', () => {
  expect(readFileSync('README.md', 'utf8')).not.toMatch(/poly[\s_-]*market/i);
});

it('CLAUDE.md is at most 40 lines, and names the skill to use', () => {
  const text = readFileSync('CLAUDE.md', 'utf8');
  expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(40);
  expect(text.split(/\r?\n/)).toContain('Before designing, writing, fixing or reviewing code here, use the lauren-tan-code-guardrails skill.');
});
