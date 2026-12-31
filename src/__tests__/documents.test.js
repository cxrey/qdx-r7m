/**
 * The documents name only files, functions, npm commands, headings and tests
 * that exist. INVARIANTS.md and CLAUDE.md name nothing else in the code that is
 * not there, and INVARIANTS.md lists as broken what the tests do. Whether what
 * they say of them is true is not checked here.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

const HISTORY = 'INVARIANTS-HISTORY.md'; // it is about how things were
const documents = readdirSync('.').filter((name) => name.endsWith('.md') && name !== HISTORY);
const read = (file) => readFileSync(file, 'utf8');
const all = (text, pattern) => [...text.matchAll(pattern)].map(([, found]) => found);
const files = readdirSync('.', { withFileTypes: true }).filter(({ name }) => !['node_modules', 'dist', '.git'].includes(name))
  .flatMap(({ name }) => (existsSync(`${name}/`) ? readdirSync(name, { recursive: true }).map((file) => `/${name}/${file.replaceAll('\\', '/')}`) : [`/${name}`]));
/** Whether there is such a file or folder: with its path, or only the end of it. */
const exists = (name) => existsSync(name) || files.some((file) => file.endsWith(`/${name}`) || file.endsWith(`/${name}.test.js`));
// Made by a command, or an example of a name
const NOT_IN_THE_REPOSITORY = ['dist/', 'src/__benchmarks__/results/', 'baseline.json', '.json', 'npm.ps1'];
const missingFiles = (names) => names.filter((name) => !NOT_IN_THE_REPOSITORY.some((other) => name === other || (other.endsWith('/') && `${name}/`.startsWith(other))) && !exists(name));
const NOT_OURS = ['act', 'setTimeout', 'setInterval', 'fetch']; // functions of the browser and of libraries
/** The tests: name of the file, as in `invariants/01-kelly` → its text. */
const tests = Object.fromEntries(files.filter((f) => f.endsWith('.test.js')).map((f) => [f.replace(/^\/src\/__tests__\/|\.test\.js$/g, ''), read(`.${f}`).replaceAll("\\'", "'")]));
const code = files.filter((f) => /^\/(src|lint|research)\/.*\.m?jsx?$/.test(f) && f !== '/src/__tests__/documents.test.js').map((f) => read(`.${f}`)).join('\n');
const headingsOf = (file) => all(read(file).replace(/```[^]*?```/g, ''), /^#+ (.+)$/gm).map((h) => h.toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-'));

describe.each(documents)('%s', (file) => {
  const text = read(file);

  it('names only files and functions that exist', () => {
    const paths = all(text, /`([\w@.-]*(?:\/[\w@.-]+)*\/?)(?::\d+)?`/g).filter((name) => /^[\w.].*\/|\.(jsx?|mjs|json|ya?ml|html|md|ps1)$/.test(name));
    const bare = all(text, /(?<![\w/.-])((?:src|research|lint|\.github|\.claude)\/[\w@./-]*\w)(?![\w*])/g);
    const links = all(text, /\]\((?!https?:|#)([^)#]+)(?:#[^)]*)?\)/g);
    expect(missingFiles([...paths, ...bare, ...links])).toEqual([]);
    const functions = all(text, /`(\w+)\([^`]*\)`/g);
    const isThere = (name) => NOT_OURS.includes(name) || new RegExp(`(function|const|let) ${name}\\b|^\\s*(async |static )*${name}\\([^)]*\\) \\{$`, 'm').test(code);
    expect(functions.filter((name) => !isThere(name))).toEqual([]);
  });

  it('gives only npm commands that exist, and links only to headings that exist', () => {
    const { scripts } = JSON.parse(read('package.json'));
    expect(all(text, /npm run ([\w:]+)/g).filter((name) => !scripts[name])).toEqual([]);
    expect(all(text, /npm test -- ([\w/.-]+)/g).filter((name) => !Object.keys(tests).some((test) => `src/__tests__/${test}.test.js`.includes(name)))).toEqual([]);
    const links = [...text.matchAll(/\]\((?!https?:)([^)#]*)#([^)]+)\)/g)].map(([, to, heading]) => [to || file, heading]);
    expect(links.filter(([to, heading]) => !exists(to) || !headingsOf(to).includes(heading))).toEqual([]);
  });
});

it('TESTING.md names only tests that exist in its table of where a test belongs', () => {
  const rows = read('TESTING.md').split('## Where a test belongs')[1].split('\n##')[0].split('\n').filter((line) => line.startsWith('| ')).slice(1);
  expect(rows.length).toBeGreaterThan(3);
  expect(rows.flatMap((row) => all(row.split(' | ')[1], /`([^`]+)`/g)).filter((name) => !tests[name] && !existsSync(name))).toEqual([]);
});

describe('INVARIANTS.md', () => {
  const text = read('INVARIANTS.md');
  it('lists as broken what the tests show to be broken', () => {
    const broken = Object.values(tests).flatMap((source) => all(source, /^\s*broken\('([A-Z]+-\d+)'/gm));
    expect(all(text, /^\| ([A-Z]+-\d+) \|/gm).sort()).toEqual(broken.sort());
  });

  it.each([['INVARIANTS.md', 51], ['CLAUDE.md', 2]])('%s names nothing in the code that is not there', (file, least) => {
    const names = all(read(file).replace(/```[^]*?```/g, ''), /`([A-Za-z_]\w*)`/g);
    expect(names.length).toBeGreaterThanOrEqual(least);
    expect(names.filter((name) => !tests[name] && !new RegExp(`\\b${name}\\b`).test(code))).toEqual([]);
  });

  it('names a test that exists for each condition', () => {
    const rows = text.split('## Conditions between parts')[1].split('\n').filter((line) => line.startsWith('| ') && !line.startsWith('| Relied on'));
    expect(rows.length).toBeGreaterThan(30);
    const wrong = rows.flatMap((row) => {
      const last = row.split(' | ').at(-1);
      const named = all(last, /`([^`]+)`/g).filter((name) => !/^helpers\//.test(name));
      const source = named.map((name) => tests[name]).join('\n');
      const titles = all(last, /"((?:\\"|[^"])+)"/g).map((title) => title.replaceAll('\\"', '"'));
      return [
        ...(named.length === 0 ? [row] : []),
        ...named.filter((name) => !tests[name]),
        ...titles.filter((title) => !source.includes(`'${title}'`) && !source.includes(`"${title}"`)),
        ...all(last, /\b([A-Z]{3}-\d+)\b/g).filter((id) => !source.includes(`'${id}'`)),
      ];
    });
    expect(wrong).toEqual([]);
  });
});

it('.claude/launch.json starts the app on port 5173 only, as the browser keeps the saved data of each port apart', () => {
  const [{ runtimeExecutable, runtimeArgs, port, autoPort }, ...others] = JSON.parse(read('.claude/launch.json')).configurations;
  expect({ runtimeExecutable, runtimeArgs, port, autoPort }).toEqual({ runtimeExecutable: 'npx', runtimeArgs: ['vite', '--port', '5173', '--strictPort'], port: 5173, autoPort: false });
  expect(others).toEqual([]);
});
