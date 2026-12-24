import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * §7.16 rule 4: every event listener is registered synchronously at the top level of the worker,
 * before any await, so the event that woke the worker is not missed. `defineBackground` needs
 * the real extension runtime, so this checks the SOURCE of `entrypoints/background.ts`: the
 * background function is not async, no `await` or `setTimeout`/`then` boundary precedes the last
 * registration, and every listener the worker needs is registered.
 */
const source = readFileSync(
  join(import.meta.dirname, '..', '..', 'entrypoints', 'background.ts'),
  'utf8'
);
// Comments out, so a word in a comment cannot satisfy or break a check.
const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const LISTENERS = [
  'browser.commands.onCommand.addListener(',
  'browser.runtime.onInstalled.addListener(',
  'sites.subscribe(',
  'registerMemory(',
  'registerActivity(',
  'registerPrivatePurge(',
  'registerDuplicates(',
  'registerBesideRule(',
  'registerLayoutUndo(',
  'registerRouting(',
  'registerTicketLearning(',
  'registerShelf(',
  'registerSnapshots(',
  'browser.runtime.onStartup.addListener(',
  'subscribeBookmarkSync(',
  'api.omnibox.onInputStarted(',
  'api.omnibox.onInputChanged(',
  'api.omnibox.onInputEntered(',
  'api.omnibox.onInputCancelled(',
  'browser.runtime.onConnect.addListener(',
  'browser.runtime.onMessage.addListener(',
];

describe('background listeners are registered synchronously (§7.16 rule 4)', () => {
  it('registers every listener, the omnibox and bookmark ones included', () => {
    for (const marker of LISTENERS) expect(code, marker).toContain(marker);
  });

  it('repairs and finishes a cut-off tag change at start', () => {
    expect(code).toContain('startTagChanges({');
  });

  it('the background function is not async', () => {
    expect(code).toMatch(/defineBackground\(\(\) =>/);
    expect(code).not.toMatch(/defineBackground\(\s*async/);
  });

  it('nothing awaits or defers before the last listener is registered', () => {
    const last = Math.max(...LISTENERS.map((m) => code.indexOf(m)));
    const before = code.slice(0, last);
    // An await at the worker's top level would let the wake-up event pass unobserved. Callbacks
    // that await inside their own body are fine, and are written as `.then`/`async` handlers.
    expect(before).not.toMatch(/\bawait\b/);
    expect(before).not.toMatch(/\bsetTimeout\(|queueMicrotask\(/);
  });

  it.each([
    'sites.subscribe(',
    'registerMemory(',
    'registerPrivatePurge(',
    'registerDuplicates(',
  ])('%s is a top-level statement of the worker, not inside a callback or after a boundary', (marker) => {
    const at = code.indexOf(marker);
    expect(at, marker).toBeGreaterThan(-1);
    const before = code.slice(code.indexOf('defineBackground('), at);
    expect(before, marker).not.toMatch(/\bawait\b|\bsetTimeout\(|queueMicrotask\(|\.then\(/);
    // Registered at the function's own nesting depth: braces are balanced before it.
    const opens = (before.match(/{/g) ?? []).length;
    const closes = (before.match(/}/g) ?? []).length;
    expect(opens - closes, marker).toBe(1);
  });
});
