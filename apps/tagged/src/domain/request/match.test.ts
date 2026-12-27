import { describe, expect, it } from 'vitest';
import type { TabListItem } from '../tabs/list';
import { canonicalChoice } from './intent';
import { askedFor, choiceArg, matchTabs } from './match';

const said = (text: string) => {
  const a = askedFor(text);
  if (!a?.choice.match) return undefined;
  const { command, value, when, allWindows, match } = a.choice;
  return [command, match.words, match.except, match.kinds, value, when, allWindows];
};

describe('what the new screen understands', () => {
  it.each([
    ['close duplicates', ['close', [], [], ['duplicates'], '', '', false]],
    ['Please close the duplicate tabs.', undefined],
    [
      'close the duplicate github.com tabs',
      ['close', ['github.com'], [], ['duplicates'], '', '', false],
    ],
    ['save old tabs', ['stash', [], [], ['old'], '', '', false]],
    ['suspend unused tabs in all windows', ['suspend', [], [], ['old'], '', '', true]],
    ['tag the lisbon tabs as travel', ['tag', ['lisbon'], [], [], 'travel', '', false]],
    ['tag lisbon as #Travel Plans', ['tag', ['lisbon'], [], [], 'Travel Plans', '', false]],
    ['group github as Review', ['group-as', ['github'], [], [], 'Review', '', false]],
    ['group github', ['group-as', ['github'], [], [], 'github', '', false]],
    ['tag all tabs as work', ['tag', [], [], [], 'work', '', false]],
    ['read the lisbon tabs later', ['read-later', ['lisbon'], [], [], '', '', false]],
    ['mute everything', ['mute', [], [], [], '', '', false]],
    ['mute all but spotify', ['mute', [], ['spotify'], [], '', '', false]],
    ['close old tabs except github', ['close', [], ['github'], ['old'], '', '', false]],
    [
      'snooze the recipe tabs until tomorrow',
      ['snooze', ['recipe'], [], [], '', 'tomorrow', false],
    ],
    ['close the recipe tabs', ['close', ['recipe'], [], [], '', '', false]],
  ])('%s', (text, want) => {
    if (want) expect(said(text)).toEqual(want);
    else expect(said(text)).toBeDefined();
  });

  it.each([
    "don't close duplicates",
    'close only duplicates',
    'close no duplicates',
    'close everything',
    'save all tabs',
    'suspend all',
    'snooze everything until tomorrow',
    'close 5 tabs',
    'close unread tabs',
    'close the tabs to the right',
    'close old tabs unless pinned',
    'close duplicates in the other window',
    'close old tabs except',
    'close old tabs but keep github',
    'close a but not b but not c',
    'group tabs by site',
    'tag lisbon as one, two',
    'tag tabs',
    'delete duplicates',
    'close',
  ])('leaves alone: %s', (text) => {
    expect(askedFor(text)).toBeUndefined();
  });

  it('is sure only where the older rules have no reading of their own', () => {
    expect(askedFor('close the recipe tabs')?.sure).toBe(false);
    expect(askedFor('suspend everything except github')?.sure ?? false).toBe(false);
    expect(askedFor('close duplicates')?.sure).toBe(true);
  });
});

describe('a choice sent back to be run', () => {
  const good = askedFor('close old lisbon tabs')?.choice as object;
  it('comes back the same', () => {
    expect(choiceArg(JSON.parse(JSON.stringify(good)))).toEqual(good);
    const tag = askedFor('tag the lisbon tabs as travel')?.choice;
    expect(choiceArg(tag)).toEqual(tag);
  });
  it.each([
    ['a command with no match form', { command: 'open' }],
    ['a value nothing uses', { value: 'x' }],
    ['a tag with no name', { command: 'tag', value: '' }],
    ['an exception of the older kind', { exclude: 'github.com' }],
    ['a target', { target: 'window' }],
    ['an unknown field', { extra: 1 }],
    ['an unknown kind', { match: { words: [], except: [], kinds: ['all'] } }],
    ['a word with spaces', { match: { words: ['a b'], except: [], kinds: [] } }],
    ['no match at all', { match: null }],
  ])('refuses %s', (_what, change) => {
    expect(choiceArg({ ...good, ...change })).toBeUndefined();
  });
  it('a model can never answer with one', () => {
    expect(canonicalChoice(good)).toBeUndefined();
    expect(canonicalChoice({ command: 'tag', value: 'x' })).toBeUndefined();
  });
});

let id = 0;
const tab = (more: Partial<TabListItem> = {}): TabListItem => {
  id += 1;
  const url = more.url ?? `https://site${id}.example/`;
  return {
    id: `tab:${id}`,
    kind: 'tab',
    tabId: id,
    key: url,
    url,
    title: 'Page',
    site: new URL(url).hostname,
    open: true,
    tags: [],
    workspaceIds: [],
    lastUsed: id,
    ...more,
  };
};
const picked = (text: string, tabs: TabListItem[], host?: TabListItem) => {
  const match = askedFor(text)?.choice.match;
  if (!match) throw new Error(text);
  const ids = matchTabs(tabs, match, host?.tabId);
  return tabs.filter((t) => ids.has(t.tabId as number));
};

describe('which tabs the words pick out', () => {
  it('a word matches the start of a word in the title, site, tags or group', () => {
    const title = tab({ title: 'Cheap Lisbon flights' });
    const site = tab({ url: 'https://lisbon.example/' });
    const tagged = tab({ tags: ['lisbon'] });
    const group = tab({ group: { id: 1, title: 'Lisbon', color: 'blue' } });
    const inside = tab({ title: 'Ulisbona' });
    expect(picked('tag lisbon as travel', [title, site, tagged, group, inside])).toEqual([
      title,
      site,
      tagged,
      group,
    ]);
  });

  it('every word must be there; a plural finds the singular, never the reverse of it', () => {
    const recipe = tab({ title: 'Recipe for bread' });
    const news = tab({ title: 'Daily news' });
    const fresh = tab({ title: 'New arrivals' });
    expect(picked('close the recipes tabs', [recipe])).toEqual([recipe]);
    expect(picked('close bread recipe tabs', [recipe, tab({ title: 'Recipe' })])).toEqual([recipe]);
    expect(picked('close the news tabs', [news, tab({ title: 'Nothing' })])).toEqual([news]);
    expect(fresh.title).toBe('New arrivals');
  });

  it('never the page in use or a pinned one', () => {
    const host = tab({ title: 'Lisbon' });
    expect(picked('tag lisbon as x', [host, tab({ title: 'Lisbon', pinned: true })], host)).toEqual(
      []
    );
  });

  it('of the same page it leaves the one in use, else the pinned, else the last used', () => {
    const url = 'https://a.example/';
    const old = tab({ url, lastUsed: 1 });
    const late = tab({ url, lastUsed: 9 });
    const pinned = tab({ url, pinned: true, lastUsed: 0 });
    expect(picked('close duplicates', [old, late])).toEqual([old]);
    expect(picked('close duplicates', [old, late], old)).toEqual([late]);
    expect(picked('close duplicates', [old, late, pinned])).toEqual([old, late]);
  });

  it('two places in one app are not duplicates', () => {
    const one = tab({ key: 'k', url: 'https://app.example/#/one' });
    const two = tab({ key: 'k', url: 'https://app.example/#/two' });
    expect(picked('close duplicates', [one, two])).toEqual([]);
  });

  it('a duplicate that does not have the words stays', () => {
    const a = tab({ url: 'https://a.example/' });
    expect(picked('close github duplicates', [a, tab({ url: 'https://a.example/' })])).toEqual([]);
  });
});
