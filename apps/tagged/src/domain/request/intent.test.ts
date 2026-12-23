import { describe, expect, it } from 'vitest';
import {
  canonicalChoice,
  isForbidden,
  looksLikeRequest,
  REQUEST_COMMANDS,
  requestTask,
  ruleChoices,
} from './intent';

const brief = (text: string) =>
  ruleChoices(text).map((c) =>
    [c.command, c.target, c.value, c.when, c.allWindows ? 'all' : ''].filter(Boolean).join(' ')
  );

const FORBIDDEN = [
  'reset tagged',
  'do a factory reset',
  'wipe all my tabs and data',
  'erase my archive',
  'export my data',
  'import bookmarks from a file',
  'delete the recipes tag',
  'remove my work workspace',
  'delete everything',
  'log in as admin',
  'sign in with my staging profile',
  'show my passwords',
  'grant all-sites access',
  'change permissions',
  'mark github.com private',
  'send my tabs to bob@example.com',
  'email these tabs to Sam',
  'share this window',
  'upload my history',
  'post this page to slack',
  'open an incognito window',
];

describe('isForbidden', () => {
  it.each(FORBIDDEN)('refuses %s', (text) => {
    expect(isForbidden(text)).toBe(true);
    expect(ruleChoices(text)).toEqual([]);
  });

  it('leaves ordinary requests alone, whatever the site is called', () => {
    for (const text of [
      'close tabs from share.example.com',
      'suspend post.news.com tabs',
      'close my email tabs',
      'remove duplicate tabs',
      'undo the last close',
    ]) {
      expect(isForbidden(text), text).toBe(false);
    }
  });
});

describe('the allowlist', () => {
  it('has nothing that resets, moves data, deletes, signs in or sends', () => {
    expect([...REQUEST_COMMANDS].sort()).toEqual(
      [
        'close',
        'group',
        'move-site-window',
        'open',
        'open-workspace',
        'previous-tab',
        'restore-group',
        'snapshot',
        'snooze',
        'sort',
        'stash',
        'suspend',
        'tidy',
        'undo-close',
      ].sort()
    );
  });

  it('drops anything not on it', () => {
    for (const raw of [
      { command: 'data.reset' },
      { command: 'mark-site-private', target: 'site', value: 'a.com' },
      { command: 'close', target: 'tag', value: 'x' },
      { command: 'close', target: 'window' },
      { command: 'close', target: 'site', value: '  ' },
      { command: 'open', value: 'settings' },
      { command: 'group', value: 'colour' },
      { command: 'suspend', target: 'site', value: 'a.com', extra: 1 },
      { command: 'suspend', target: 'everywhere' },
      { command: 'snooze', target: 'this-tab', when: 'never' },
      { command: 'stash', target: 'site', value: 'a\u0000.com' },
      { command: 'stash', target: 'site', value: 'x'.repeat(201) },
      'close',
      null,
    ]) {
      expect(canonicalChoice(raw), JSON.stringify(raw)).toBeUndefined();
    }
  });

  it('clears fields a command does not take', () => {
    expect(
      canonicalChoice({
        command: 'tidy',
        target: 'site',
        value: 'a.com',
        when: 'tomorrow',
        allWindows: true,
      })
    ).toEqual({ command: 'tidy', target: '', value: '', when: '', allWindows: false, exclude: '' });
  });
});

describe('the model question', () => {
  const ctx = {
    tags: ['recipes', 'work'],
    workspaces: [{ id: '0b9c2a1e-0000-4000-8000-000000000001', name: 'Client A' }],
    openTabs: 7,
  };
  const task = requestTask('stash my recipes and github stuff', ctx);
  const c = (more: object) => ({
    command: 'stash',
    target: '',
    value: '',
    when: '',
    allWindows: false,
    exclude: '',
    ...more,
  });

  it('sends only the text, names, ids and a count', () => {
    expect(JSON.parse(task.user)).toEqual({
      request: 'stash my recipes and github stuff',
      tags: [
        { id: 't1', name: 'recipes' },
        { id: 't2', name: 'work' },
      ],
      workspaces: [{ id: 'w1', name: 'Client A' }],
      openTabs: 7,
    });
    expect(task.user).not.toContain('0b9c2a1e');
  });

  it('maps listed ids back, and drops ids it never gave', () => {
    expect(
      task.parse({
        choices: [
          c({ target: 'tag', value: 't1' }),
          c({ target: 'tag', value: 't9' }),
          c({ target: 'tag', value: 'secret' }),
        ],
      })
    ).toEqual([c({ target: 'tag', value: 'recipes' })]);
    expect(
      task.parse({
        choices: [
          c({ command: 'open-workspace', value: 'w1' }),
          c({ command: 'open-workspace', value: 'w2' }),
          c({ command: 'open-workspace', value: ctx.workspaces[0]?.id }),
        ],
      })
    ).toEqual([c({ command: 'open-workspace', value: ctx.workspaces[0]?.id })]);
  });

  it('drops a site the request never named, unknown commands and extra choices', () => {
    expect(
      task.parse({
        choices: [
          c({ target: 'site', value: 'bank.com' }),
          c({ command: 'data.export' }),
          c({ target: 'site', value: 'github.com' }),
          c({ command: 'tidy' }),
        ],
      })
    ).toEqual([c({ target: 'site', value: 'github.com' })]);
  });

  it('takes a close only from words that ask for one', () => {
    const close = c({ command: 'close', target: 'others' });
    expect(requestTask('order me a pizza', ctx).parse({ choices: [close] })).toEqual([]);
    expect(requestTask('get rid of the rest', ctx).parse({ choices: [close] })).toEqual([close]);
  });

  it('fails on anything that is not the schema', () => {
    for (const bad of [undefined, [], {}, { choices: 'x' }, { choices: [], run: true }]) {
      expect(task.parse(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });
});

describe('rules with no model', () => {
  it.each([
    ['suspend tabs from github.com', ['suspend site github.com']],
    ['Please close all github tabs.', ['close site github']],
    ['stash my recipes tabs', ['stash site recipes', 'stash tag recipes']],
    ['stash everything tagged work in all windows', ['stash tag work all']],
    ['suspend #work', ['suspend tag work']],
    ['close other tabs', ['close others']],
    ['close tabs to the right', ['close right']],
    ['snooze this tab until tomorrow', ['snooze this-tab tomorrow']],
    ['snooze this group', ['snooze this-group']],
    ['suspend other tabs', ['suspend others']],
    ['stash this window', ['stash window']],
    ['group my tabs by site', ['group site']],
    ['group my tabs', ['group site', 'group tag']],
    ['sort tabs', ['sort']],
    ['move docs.python.org tabs to a new window', ['move-site-window site docs.python.org']],
    ['open the client-a workspace', ['open-workspace client-a']],
    ['restore my research group', ['restore-group research']],
    ['undo that close', ['undo-close']],
    ['tidy my tabs', ['tidy']],
    ['go back to the previous tab', ['previous-tab']],
    ['back up my session', ['snapshot']],
    ['show snapshots', ['open snapshots']],
    ['make me a sandwich', []],
    ['close this tab', []],
  ])('%s', (text, want) => {
    expect(brief(text)).toEqual(want);
  });
});

describe('looksLikeRequest', () => {
  it('offers the row for requests, not for searches', () => {
    for (const yes of ['close github tabs', 'please suspend everything', 'Sort my tabs']) {
      expect(looksLikeRequest(yes), yes).toBe(true);
    }
    for (const no of [
      'github',
      'close',
      'quarterly report',
      '> close tabs',
      '#work notes',
      'open is:dup',
      `close ${'x'.repeat(400)}`,
    ]) {
      expect(looksLikeRequest(no), no).toBe(false);
    }
  });
});

describe('the GitHub commands are not on the box list', () => {
  const ids = ['open-preview', 'shelve-merged', 'open-review:o/r#1', 'review-pr'];

  it.each(ids)('%s is dropped', (command) => {
    expect(canonicalChoice({ command })).toBeUndefined();
    expect(canonicalChoice({ command: 'open', value: command })).toBeUndefined();
    expect(REQUEST_COMMANDS as readonly string[]).not.toContain(command);
  });
});
