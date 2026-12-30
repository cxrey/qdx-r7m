// Reads prices off the screen of a real browser. It knows only what a person
// sees: a table whose heading has "Yes" and "No", and in an opened market the
// words "Yes" and "No" next to a price. It imports nothing from the app.
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');

/** A browser with a 24-hour clock in UTC, so that times can be compared. */
export async function openBrowser({ width = 1440, height = 900, proxy } = {}) {
  const browser = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: '127.0.0.1' } } : {});
  const context = await browser.newContext({ viewport: { width, height }, locale: 'en-GB', timezoneId: 'UTC', serviceWorkers: 'block' });
  return { browser, context };
}

/** Runs in the page. */
function read() {
  /** The text in `el`, what the pointer shows when it rests on that text, and whether all of it can be seen. */
  const look = (el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const box = range.getBoundingClientRect();
    const own = el.getBoundingClientRect();
    const lines = [...range.getClientRects()].filter((r) => r.width > 0);
    const line = lines[0] ?? box;
    // The tooltip is the title of the innermost element under the pointer that has one
    let at = document.elementFromPoint(line.x + line.width / 2, line.y + line.height / 2);
    const covered = !at || !(el.contains(at) || at.contains(el));
    if (covered) at = el;
    while (at && !at.title) at = at.parentElement;
    const clipped = (() => { // by any box around it that hides what sticks out
      for (let e = el; e && e !== document.body; e = e.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(e);
        const b = e.getBoundingClientRect();
        if (overflowX !== 'visible' && (box.left < b.left - 1 || box.right > b.right + 1)) return true;
        if (overflowY === 'hidden' && (box.top < b.top - 1 || box.bottom > b.bottom + 1)) return true;
      }
      return false;
    })();
    return { text: el.innerText, hover: at?.title ?? '', cut: covered || clipped || box.left < own.left - 1 || box.right > own.right + 1 };
  };

  const table = [];
  const heading = [...document.querySelectorAll('div')].find((d) => {
    const names = [...d.children].map((e) => e.textContent.trim());
    return names.includes('Yes') && names.includes('No') && names.includes('Volume');
  });
  if (heading) {
    const names = [...heading.children].map((e) => e.textContent.trim());
    const bottom = heading.getBoundingClientRect().bottom;
    for (const row of document.querySelectorAll('.market-row')) {
      const cells = [...row.firstElementChild.children];
      const link = cells[0].querySelector('a');
      const r = row.firstElementChild.getBoundingClientRect();
      const whole = r.top >= bottom - 1 && r.bottom <= innerHeight - 30; // the bar under the table
      if (whole) table.push({ href: link.href, question: link.textContent, Yes: look(cells[names.indexOf('Yes')]), No: look(cells[names.indexOf('No')]) });
    }
  }

  const panel = [];
  const spans = [...document.querySelectorAll('h2 ~ *, span, div')];
  for (const side of ['Yes', 'No']) {
    // "Yes: 51¢" in the line under the question
    const line = spans.find((e) => e.tagName === 'SPAN' && e.firstChild?.nodeType === 3 && e.firstChild.data.trim() === `${side}:` && e.firstElementChild);
    if (line) panel.push({ where: 'line under the question', side, ...look(line.firstElementChild) });
    // The card with the title "Share Price"
    const title = spans.find((e) => e.childElementCount === 0 && e.textContent.trim() === 'Share Price');
    const label = title && [...title.parentElement.querySelectorAll('div')].find((e) => e.childElementCount === 0 && e.textContent.trim() === side);
    if (label) panel.push({ where: 'share price card', side, ...look(label.nextElementSibling) });
  }
  return { table, panel };
}

export const readScreen = (page) => page.evaluate(read);
