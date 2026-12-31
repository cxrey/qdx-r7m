/**
 * For pull requests: fails when tests, lint rules or GitHub checks change and
 * the description does not say so under a heading of its own.
 * `git diff --no-renames --name-only … | BODY="the description" node lint/reportedChanges.js`
 */
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const HEADING = 'Changes to tests and checks';
const isCheck = (file) => /^(src\/__tests__|lint|\.github)\/|\.(test|spec)\.\w+$|^(eslint|vite|vitest)\.config\.\w+$/.test(file);

/** @returns {string|null} what is missing, or null */
export function notReported(files, body) {
  const changed = files.filter(isCheck);
  if (changed.length === 0) return null;
  const [, level, text] = (body ?? '').split(new RegExp(`^(#+) *${HEADING}:? *\\r?$`, 'im'));
  const own = text?.split(new RegExp(`^#{1,${level.length}} `, 'm'))[0].replace(/^#+ .*$/gm, ''); // with its subheadings, up to the next heading
  if (own?.trim()) return null;
  return `This pull request changes tests or checks: ${changed.join(', ')}. Say in its description, under the heading "## ${HEADING}", what each change is and why it weakens nothing.`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const missing = notReported(readFileSync(0, 'utf8').split('\n').filter(Boolean), process.env.BODY);
  if (missing) { console.error(missing); process.exitCode = 1; }
}
