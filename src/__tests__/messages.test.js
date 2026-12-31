// @vitest-environment jsdom
/**
 * The messages to the user: what is waited for, combined, shown once and kept.
 * A "tab" here is one `createMessages()`; all of them share this localStorage,
 * and `tell` does what the browser does: it tells the other tabs of a change.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createMessages, HISTORY_KEY } from '../messages';

const tabs = [];
function tab({ hidden = false } = {}) {
  const t = { hidden };
  t.messages = createMessages({ hidden: () => t.hidden });
  t.stop = t.messages.start();
  t.popups = () => t.messages.getState().popups.map((p) => p.text);
  t.list = () => t.messages.getState().list.map((e) => e.text);
  t.unread = () => t.messages.getState().unread;
  tabs.push(t);
  return t;
}
const tell = () => window.dispatchEvent(new StorageEvent('storage', { key: HISTORY_KEY }));
const pass = async (ms) => { await vi.advanceTimersByTimeAsync(ms); tell(); };
const resolved = (name, over = {}) => ({ kind: 'resolved', why: 'held', market: `${name}`, text: `Will ${name} win? resolved: Yes won.`, pop: true, ...over });
const report = (t, name, over) => t.messages.later(`resolved:${name}`, () => resolved(name, over));

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-30T14:05:00Z'));
  for (const m of ['log', 'warn', 'error', 'debug']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { tabs.splice(0).forEach((t) => t.stop()); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('an event in the background', () => {
  it('is shown after 10 seconds, and is in the history as unread', async () => {
    const t = tab();
    report(t, 'Ana');
    await pass(9_900);
    expect(t.popups()).toEqual([]);
    expect(t.list()).toEqual([]);
    await pass(200);
    expect(t.popups()).toEqual(['Will Ana win? resolved: Yes won.']);
    expect(t.list()).toEqual(['Will Ana win? resolved: Yes won.']);
    expect(t.unread()).toBe(1);
  });

  it('is still reported in time when showing messages ends and begins again meanwhile, as React does with every effect under `npm run dev`', async () => {
    const t = tab();
    report(t, 'Ana');
    await pass(4_000);
    t.stop();
    t.stop = t.messages.start();
    await pass(6_100);
    expect(t.popups()).toEqual(['Will Ana win? resolved: Yes won.']);
  });

  it('that reverses within 10 seconds is not reported', async () => {
    const t = tab();
    report(t, 'Ana');
    await pass(9_000);
    t.messages.forget('resolved:Ana');
    await pass(60_000);
    expect(t.popups()).toEqual([]);
    expect(t.list()).toEqual([]);
  });

  it('that is no longer true when the 10 seconds are over is not reported', async () => {
    const t = tab();
    t.messages.later('x', () => null);
    await pass(11_000);
    expect(t.list()).toEqual([]);
  });

  it('is one message with those that come a moment later', async () => {
    const t = tab();
    report(t, 'Ana');
    await pass(4_000);
    report(t, 'Bob', { why: 'journal' });
    await pass(4_000);
    report(t, 'Cem');
    await pass(9_900);
    expect(t.popups()).toEqual([]);
    await pass(200);
    expect(t.popups()).toEqual(['3 markets you hold or have in your journal resolved.']);
    expect(t.list()).toHaveLength(3);
  });

  it('is not put off for more than 20 seconds by others', async () => {
    const t = tab();
    for (let i = 0; i < 12; i++) { report(t, `m${i}`); await pass(2_000); }
    expect(t.popups()).toHaveLength(1);
  });

  it('that comes while the pop-up of others is up joins it', async () => {
    const t = tab();
    report(t, 'Ana');
    await pass(11_000);
    report(t, 'Bob');
    await pass(11_000);
    expect(t.popups()).toEqual(['2 markets you hold resolved.']);
  });

  it('of the journal alone is called that', async () => {
    const t = tab();
    report(t, 'Ana', { why: 'journal' });
    report(t, 'Bob', { why: 'journal' });
    await pass(11_000);
    expect(t.popups()).toEqual(['2 markets in your journal resolved.']);
  });

  it('for the history only makes no pop-up', async () => {
    const t = tab();
    report(t, 'Ana', { why: 'estimate', pop: false });
    await pass(11_000);
    expect(t.popups()).toEqual([]);
    expect(t.unread()).toBe(1);
  });

  it('that cannot be described does not stop the others', async () => {
    const t = tab();
    t.messages.later('bad', () => { throw new Error('bad data'); });
    report(t, 'Ana');
    await pass(11_000);
    expect(t.list()).toEqual(['Will Ana win? resolved: Yes won.']);
    expect(console.error).toHaveBeenCalled();
  });
});

describe('what the user did', () => {
  it('is answered at once', () => {
    const t = tab();
    t.messages.now({ kind: 'estimate-lost', market: '1', text: 'Your estimate of 62% for Will Ana win? was not saved.', pop: true, stays: true });
    expect(t.popups()).toEqual(['Your estimate of 62% for Will Ana win? was not saved.']);
  });
});

describe('a hidden tab', () => {
  it('shows nothing until it is visible, then all of it as one message', async () => {
    const t = tab({ hidden: true });
    report(t, 'Ana', { away: true });
    await pass(60_000);
    report(t, 'Bob', { away: true });
    await pass(3_600_000);
    expect(t.popups()).toEqual([]);
    expect(t.unread()).toBe(2);
    t.hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(t.popups()).toEqual(['While you were away, 2 markets you hold resolved.']);
  });

  it('names the market when there was only one', async () => {
    const t = tab({ hidden: true });
    report(t, 'Ana', { away: true });
    await pass(60_000);
    t.hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(t.popups()).toEqual(['Will Ana win? resolved: Yes won.']);
  });

  it('that is closed before it was visible: the message comes at the next start', async () => {
    const t = tab({ hidden: true });
    report(t, 'Ana', { away: true });
    await pass(60_000);
    t.stop();
    expect(tab().popups()).toEqual(['Will Ana win? resolved: Yes won.']);
  });
});

describe('two tabs', () => {
  /** As the code that finds events does it: the first to claim an event tells it. */
  const claim = (t, name) => t.messages.later(`resolved:${name}`, () => {
    if (localStorage.getItem(`claimed ${name}`)) return null;
    localStorage.setItem(`claimed ${name}`, '1');
    return resolved(name);
  });

  it('report an event once: one pop-up in all, one entry in both histories', async () => {
    const [a, b] = [tab(), tab()];
    claim(a, 'Ana'); claim(b, 'Ana');
    await pass(11_000);
    expect([...a.popups(), ...b.popups()]).toEqual(['Will Ana win? resolved: Yes won.']);
    expect(a.list()).toHaveLength(1);
    expect(b.list()).toEqual(a.list());
  });

  it('the visible one shows it, whichever learned of it first', async () => {
    const hidden = tab({ hidden: true });
    const visible = tab();
    claim(hidden, 'Ana'); claim(visible, 'Ana');
    await pass(15_000);
    expect(hidden.popups()).toEqual([]);
    expect(visible.popups()).toEqual(['Will Ana win? resolved: Yes won.']);
  });

  it('an event that only the hidden one learned of is shown by the visible one', async () => {
    const hidden = tab({ hidden: true });
    const visible = tab();
    claim(hidden, 'Ana');
    await pass(15_000);
    expect(visible.popups()).toEqual(['Will Ana win? resolved: Yes won.']);
  });

  it('what is read in one is read in the other', async () => {
    const [a, b] = [tab(), tab()];
    claim(a, 'Ana');
    await pass(11_000);
    expect(b.unread()).toBe(1);
    a.messages.readAll(); tell();
    expect(b.unread()).toBe(0);
  });
});

describe('the history', () => {
  it('is there after a restart, and says what was read', async () => {
    const t = tab();
    report(t, 'Ana');
    await pass(11_000);
    t.messages.readAll();
    report(t, 'Bob');
    await pass(11_000);
    t.stop();
    const later = tab();
    expect(later.list()).toEqual(['Will Bob win? resolved: Yes won.', 'Will Ana win? resolved: Yes won.']);
    expect(later.unread()).toBe(1);
    expect(later.popups()).toEqual([]);
  });

  it('keeps the newest 200 entries', async () => {
    const t = tab();
    for (let i = 0; i < 205; i++) report(t, `m${i}`);
    await pass(11_000);
    expect(t.list()).toHaveLength(200);
  });

  it('keeps them for 90 days', async () => {
    const t = tab();
    report(t, 'Ana');
    await pass(11_000);
    vi.setSystemTime(Date.now() + 89 * 86_400_000);
    expect(tab().list()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2 * 86_400_000);
    expect(tab().list()).toHaveLength(0);
  });

  it('text that cannot be read counts as an empty history', async () => {
    localStorage.setItem(HISTORY_KEY, '{oops');
    const t = tab();
    expect(t.list()).toEqual([]);
    report(t, 'Ana');
    await pass(11_000);
    expect(t.list()).toHaveLength(1);
  });

  it('works while the browser stores nothing', async () => {
    const t = tab();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    report(t, 'Ana');
    await pass(11_000);
    expect(t.popups()).toEqual(['Will Ana win? resolved: Yes won.']);
    expect(t.list()).toHaveLength(1);
    t.messages.readAll();
    expect(t.unread()).toBe(0);
  });
});
