/** A word nothing used is never dropped silently: it blocks the action, or is shown as ignored. */
import { describe, expect, it } from 'vitest';
import { type Choice, canonicalChoice, decide, requestTask, unusedWords } from './intent';

const choice = (more: Partial<Choice> & { command: Choice['command'] }): Choice => ({
  target: '',
  value: '',
  exclude: '',
  when: '',
  allWindows: false,
  ...more,
});
const context = { tags: ['work', 'old'], workspaces: [], openTabs: 9 };
const viaModel = (text: string, c: Choice) =>
  decide(text, requestTask(text, context).parse({ choices: [c] }));

const others = choice({ command: 'close', target: 'others' });
const right = choice({ command: 'close', target: 'right' });
const github = (command: Choice['command']) =>
  choice({ command, target: 'site', value: 'github.com' });
const stashWindow = choice({ command: 'stash', target: 'window' });

/** Each with the answer a small model might give. None may be previewed. */
const BLOCKED: Array<[string, Choice]> = [
  ['close github.com duplicates', github('close')],
  ['close tabs before github.com', github('close')],
  ['close old github.com tabs', github('close')],
  ['close duplicate tabs', others],
  ['close the merged PR tabs', others],
  ['close the split', others],
  ['close tabs to the left', right],
  ['shelve merged PR tabs', stashWindow],
  ['merge all my windows', stashWindow],
  ['rename tag work to job', stashWindow],
  ['close github.com dupes', github('close')],
  ['close the twin tabs', others],
  ['close stale github.com tabs', github('close')],
  ['close unused tabs', others],
  ['close inactive github.com tabs', github('close')],
  ['close tabs after github.com', github('close')],
  ['close tabs since yesterday', others],
  ['close the newest tabs', right],
  ['close the first tab', others],
  ['close unread tabs', others],
  ['suspend idle tabs', choice({ command: 'suspend', target: 'window' })],
  ['stash older github.com tabs', github('stash')],
  [
    'snooze duplicate github.com tabs until tomorrow',
    choice({ ...github('snooze'), when: 'tomorrow' }),
  ],
  ['close pinned tabs', others],
  ['close github.com tabs tomorrow', github('close')],
  ['close all the copies', others],
  [
    'close all the old tabs except github.com',
    choice({ command: 'close', target: 'window', exclude: 'github.com' }),
  ],
];

describe('a qualifier no parameter carries', () => {
  it.each(BLOCKED)('%s: no close, stash, snooze or suspend', (text, c) => {
    expect(viaModel(text, c)).toEqual({ kind: 'none' });
    expect(decide(text, undefined)).toEqual({ kind: 'none' });
  });

  it.each<[string, Choice]>([
    ['close other tabs', others],
    ['close tabs to the right', right],
    ['stash the tabs tagged old', choice({ command: 'stash', target: 'tag', value: 'old' })],
    ['snooze github.com tabs until next week', choice({ ...github('snooze'), when: 'next-week' })],
    ['save github.com tabs for later', github('stash')],
    [
      'close everything except github.com',
      choice({ command: 'close', target: 'window', exclude: 'github.com' }),
    ],
  ])('%s: a parameter carries every word', (text, c) => {
    expect(viaModel(text, c)).toMatchObject({ kind: 'do' });
    expect(unusedWords(c, text)).toEqual([]);
  });
});

describe('words nothing used', () => {
  it.each<[string, Choice, string[]]>([
    ['close the boring github.com tabs', github('close'), ['boring']],
    ['close one github.com tab', github('close'), ['one']],
    [
      'suspend github.com tabs in all windows',
      github('suspend'),
      ['all windows'.split(' ')[1] as string],
    ],
    ['stash this window', stashWindow, []],
    ['get rid of everything from github.com', github('close'), []],
    ['free up memory in this window', choice({ command: 'suspend', target: 'window' }), []],
    [
      'bring this tab back tomorrow',
      choice({ command: 'snooze', target: 'this-tab', when: 'tomorrow' }),
      [],
    ],
    ['organise my tabs into groups by website', choice({ command: 'group', value: 'site' }), []],
    ['reopen what I just bulk closed', choice({ command: 'undo-close' }), ['what', 'i']],
  ])('%s', (text, c, want) => {
    expect(unusedWords(c, text)).toEqual(want);
  });

  it('counts a qualifier as a name only when it is written as one', () => {
    for (const text of ['close old tabs', 'close duplicate tabs']) {
      const value = text.split(' ')[1] as string;
      expect(unusedWords(choice({ command: 'close', target: 'site', value }), text)).toEqual([
        value,
      ]);
    }
    for (const text of ['stash #old', 'stash tag old']) {
      const c = choice({ command: 'stash', target: 'tag', value: 'old' });
      expect(unusedWords(c, text), text).toEqual([]);
    }
  });

  it('counts the name of a workspace whose id is the value', () => {
    const c = choice({ command: 'open-workspace', value: 'some-id' });
    expect(unusedWords(c, 'open the client a workspace', ['Client A'])).toEqual([]);
    expect(unusedWords(c, 'open the client b workspace', ['Client A'])).toEqual(['b']);
  });

  it('travels with a choice, and is never taken from a model', () => {
    const c = { ...github('close'), ignored: 'boring' };
    expect(canonicalChoice(c)).toEqual(c);
    expect(canonicalChoice({ ...c, ignored: 'x'.repeat(301) })).toBeUndefined();
    expect(canonicalChoice({ ...c, ignored: 1 })).toBeUndefined();
    expect(requestTask('close github.com', context).parse({ choices: [c] })).toEqual([
      github('close'),
    ]);
  });
});
