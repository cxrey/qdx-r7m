/** The documents name only files, commands and tests that exist, and list what is broken as the tests do. */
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

describe.each(documents)('%s', (file) => {
  const text = read(file);

  it('names only files that exist', () => {
    const paths = all(text, /`([\w@.-]*(?:\/[\w@.-]+)*\/?)`/g).filter((name) => /^[\w.].*\/|\.(jsx?|mjs|json|ya?ml|html|md|ps1)$/.test(name) && !NOT_IN_THE_REPOSITORY.includes(name));
    const links = all(text, /\]\((?!https?:|#)([^)#]+)\)/g);
    expect([...paths, ...links].filter((name) => !exists(name))).toEqual([]);
  });

  it('gives only commands that exist, and links only to its own headings', () => {
    const { scripts } = JSON.parse(read('package.json'));
    expect(all(text, /npm run ([\w:]+)/g).filter((name) => !scripts[name])).toEqual([]);
    const headings = all(text.replace(/```[^]*?```/g, ''), /^#+ (.+)$/gm).map((h) => h.toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-'));
    expect(all(text, /\]\(#([^)]+)\)/g).filter((name) => !headings.includes(name))).toEqual([]);
  });
});

describe('INVARIANTS.md', () => {
  const text = read('INVARIANTS.md');
  const tests = Object.fromEntries(files.filter((f) => f.endsWith('.test.js')).map((f) => [f.replace(/^\/src\/__tests__\/|\.test\.js$/g, ''), read(`.${f}`).replaceAll("\\'", "'")]));

  it('lists as broken what the tests show to be broken', () => {
    const broken = Object.values(tests).flatMap((source) => all(source, /^\s*broken\('([A-Z]+-\d+)'/gm));
    expect(all(text, /^\| ([A-Z]+-\d+) \|/gm).sort()).toEqual(broken.sort());
  });

  it('names a test that exists for each condition', () => {
    const rows = text.split('## Conditions between parts')[1].split('\n').filter((line) => line.startsWith('| ') && !line.startsWith('| Relied on'));
    expect(rows.length).toBeGreaterThan(30);
    const wrong = rows.filter((row) => {
      const last = row.split(' | ').at(-1);
      const named = all(last, /`([\w/.-]+)`/g).filter((name) => tests[name]);
      const titles = all(last, /: "(.+?)"(?=[,.; ]|$)/g);
      return named.length === 0 || titles.some((title) => !named.some((name) => tests[name].includes(title)));
    });
    expect(wrong).toEqual([]);
  });
});

it('.claude/launch.json starts the app on port 5173 only, as the browser keeps the saved data of each port apart', () => {
  for (const { runtimeArgs, port, autoPort } of JSON.parse(read('.claude/launch.json')).configurations) {
    expect({ runtimeArgs, port, autoPort }).toEqual({ runtimeArgs: ['vite', '--port', '5173', '--strictPort'], port: 5173, autoPort: false });
  }
});
