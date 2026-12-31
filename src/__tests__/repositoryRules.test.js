/** The rules of CLAUDE.md that can be checked. Each planted line below must fail, with a message that says what to do instead. */
import { readdirSync, readFileSync } from 'node:fs';
import { ESLint } from 'eslint';
import { describe, it, expect } from 'vitest';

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
  ])('lint fails in app code on: %s', async (code) => {
    const messages = await said(code, NEW);
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) expect(message).toMatch(/Correct .* keepSetting in src\/keptSettings\.js/);
  });

  it.each(["localStorage.setItem('a', 'b');", 'const seen = new Map(); seen.clear();', "const o = { a: 1 }; delete o.a;"])('and accepts: %s', async (code) => {
    expect(await said(code, NEW)).toEqual([]);
  });

  it('in every file of the app, apart from the three that may', async () => {
    const app = allFiles.filter((f) => !/^src\/__(tests|benchmarks)__\//.test(f));
    expect(app.length).toBeGreaterThan(80);
    const free = [];
    for (const file of app) if ((await said("localStorage.removeItem('x');", file)).length === 0) free.push(file);
    // One setting that the user empties, the undoing of an import that failed, and public trades that old versions stored
    expect(free.sort()).toEqual(['src/TradeFlowEngine.js', 'src/backup.js', 'src/keptSettings.js']);
    for (const file of free) expect(await said('const f = (raw) => raw.outcomePrices; f();', file)).not.toEqual([]); // the other rule still holds there
  }, 30_000);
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
    "it('a', { fails: true }, () => {});",
    "it('a', ({ skip }) => { skip(); });",
    "it('a', (context) => { context.skip(); });",
  ])('lint fails on: %s', async (code) => {
    const messages = await said(`import { describe, it, test } from 'vitest';\n${code}\n[describe, it, test].at(0);`, TEST);
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) expect(message).toMatch(/Fix the code.*broken\(\) in src\/__tests__\/helpers\/invariant\.js/);
  });

  it('in every test file, and accepts the tests there are', async () => {
    const files = allFiles.filter((f) => f.startsWith('src/__tests__/'));
    expect(files.length).toBeGreaterThan(90);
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

it('the README does not contain the name of the website', () => {
  expect(readFileSync('README.md', 'utf8')).not.toMatch(/poly[\s_-]*market/i);
});

it('CLAUDE.md is at most 40 lines, and names the skill to use', () => {
  const text = readFileSync('CLAUDE.md', 'utf8');
  expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(40);
  expect(text.split(/\r?\n/)).toContain('Before designing, writing, fixing or reviewing code here, use the lauren-tan-code-guardrails skill.');
});
