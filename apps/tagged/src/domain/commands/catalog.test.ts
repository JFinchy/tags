import { describe, expect, it } from 'vitest';
import type { StashedGroup } from '../db';
import {
  buildCommandCatalog,
  isValidCommandId,
  listCommands,
  parseRestoreGroupId,
} from './catalog';

const makeGroup = (i: number, stashedAt: number, title = `Group ${i}`): StashedGroup => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  title,
  color: 'purple',
  pageKeys: ['https://example.com/1', 'https://example.com/2'],
  stashedAt,
});

/** A Shelf-unit row: the Shelf sweep closed the group as one unit. */
const makeShelfGroup = (i: number, stashedAt: number, title = `Shelf ${i}`): StashedGroup => ({
  ...makeGroup(i, stashedAt, title),
  shelf: {
    sessionId: 's',
    windowId: 1,
    folderId: 'folder-1',
    tabs: [{ url: 'https://example.com/1', title: '1', index: 0, bookmarkId: `b-${i}` }],
  },
});

describe('command catalog & validation', () => {
  it('lists baseline M1 commands without unbuilt M3/M4 commands when no group is active', () => {
    const items = buildCommandCatalog({ stashedGroups: [] });
    expect(items.map((c) => c.id)).toEqual([
      'stash-tab',
      'stash-window',
      'previous-tab',
      'suspend-tab',
      'suspend-others',
      'copy-url',
      'copy-markdown',
      'open-tagged-tab',
      'shelf-now',
      'undo-shelf',
      'open-shelf',
      'low-power',
      'open-performance',
      'snapshot-now',
      'open-snapshots',
      'restore-last-snapshot',
      'undo-bulk-close',
      'open-reading',
      'do-this',
      'tidy-tabs',
      'open-workspaces',
    ]);
  });

  it('adds the bulk tab commands only with a host tab, and the "from site" ones only with a site', () => {
    const ids = (hostTab?: { site?: string }) =>
      buildCommandCatalog({ stashedGroups: [], hostTab }).map((c) => c.id);
    expect(ids()).not.toContain('close-right');
    expect(ids({})).toEqual(
      expect.arrayContaining(['close-right', 'close-others', 'sort-by-site'])
    );
    expect(ids({})).not.toContain('close-site');
    expect(ids({})).not.toContain('move-site-window');
    const withSite = buildCommandCatalog({ stashedGroups: [], hostTab: { site: 'github.com' } });
    expect(withSite.find((c) => c.id === 'close-site')?.title).toBe('Close tabs from github.com');
    expect(withSite.find((c) => c.id === 'close-site-all')?.title).toBe(
      'Close tabs from github.com in all windows'
    );
    expect(withSite.find((c) => c.id === 'move-site-window')?.title).toBe(
      'Move tabs from github.com to a new window'
    );
  });

  it('every id the catalog can produce is accepted by the validator, and nothing else is', () => {
    for (const c of buildCommandCatalog({ stashedGroups: [], hostTab: { site: 'a.com' } })) {
      expect(isValidCommandId(c.id)).toBe(true);
    }
    expect(isValidCommandId('close-everything')).toBe(false);
    expect(isValidCommandId('close-site ')).toBe(false);
  });

  it('includes stash-group and copy-group-markdown for a non-shared group, and omits stash-group for shared groups', () => {
    const owned = buildCommandCatalog({
      activeGroup: { id: 7, title: 'Auth work', color: 'purple', tabCount: 3, shared: false },
      stashedGroups: [],
    });
    expect(owned.map((c) => c.id)).toContain('stash-group');
    expect(owned.map((c) => c.id)).toContain('copy-group-markdown');
    expect(owned.find((c) => c.id === 'stash-group')).toMatchObject({
      subtitle: 'Auth work · 3 tabs',
      color: 'purple',
    });

    const shared = buildCommandCatalog({
      activeGroup: { id: 8, title: 'Team', color: 'blue', tabCount: 2, shared: true },
      stashedGroups: [],
    });
    expect(shared.map((c) => c.id)).not.toContain('stash-group');
    expect(shared.map((c) => c.id)).toContain('copy-group-markdown');
  });

  it('shows up to 5 most recent stashed groups in descending stashedAt order', () => {
    const stashedGroups = [1, 2, 3, 4, 5, 6, 7].map((i) => makeGroup(i, i * 100));
    const items = buildCommandCatalog({ stashedGroups });
    const restores = items.filter((c) => c.id.startsWith('restore-group:'));
    expect(restores).toHaveLength(5);
    expect(restores.map((c) => c.title)).toEqual([
      'Restore stashed group: Group 7',
      'Restore stashed group: Group 6',
      'Restore stashed group: Group 5',
      'Restore stashed group: Group 4',
      'Restore stashed group: Group 3',
    ]);
    expect(restores[0]).toMatchObject({ subtitle: '2 pages', color: 'purple' });
  });

  it('never lists a Shelf-unit row: those are restored from the Shelf view', () => {
    // Shelf units are newer and would otherwise fill the whole list.
    const stashedGroups = [
      makeShelfGroup(1, 900),
      makeGroup(2, 800),
      makeShelfGroup(3, 700),
      makeGroup(4, 600),
      makeShelfGroup(5, 500),
      makeGroup(6, 400),
      makeGroup(7, 300),
      makeGroup(8, 200),
    ];
    const items = buildCommandCatalog({ stashedGroups });
    const restores = items.filter((c) => c.id.startsWith('restore-group:'));
    expect(restores.map((c) => c.title)).toEqual([
      'Restore stashed group: Group 2',
      'Restore stashed group: Group 4',
      'Restore stashed group: Group 6',
      'Restore stashed group: Group 7',
      'Restore stashed group: Group 8',
    ]);
  });

  it('a list of only Shelf units offers no restore-group commands', () => {
    const items = buildCommandCatalog({
      stashedGroups: [makeShelfGroup(1, 900), makeShelfGroup(2, 800)],
    });
    expect(items.filter((c) => c.id.startsWith('restore-group:'))).toEqual([]);
  });

  it('filters by title prefix first, then title words, then subtitle/keywords', () => {
    const items = listCommands(
      {
        activeGroup: { id: 1, title: 'Auth', color: 'purple', tabCount: 2, shared: false },
        stashedGroups: [makeGroup(1, 100, 'Auth')],
      },
      'copy md'
    );
    expect(items.map((c) => c.id)).toEqual(['copy-markdown']);

    const byPrefix = listCommands({ stashedGroups: [] }, 'stash');
    expect(byPrefix.map((c) => c.id)).toEqual(['stash-tab', 'stash-window']);

    expect(listCommands({ stashedGroups: [] }, 'nonexistent-xyz')).toEqual([]);
  });

  it('validates command ids strictly against the allowlist and UUID restore-group ids', () => {
    expect(isValidCommandId('stash-tab')).toBe(true);
    expect(isValidCommandId('stash-window')).toBe(true);
    expect(isValidCommandId('stash-group')).toBe(true);
    expect(isValidCommandId('previous-tab')).toBe(true);
    expect(isValidCommandId('copy-url')).toBe(true);
    expect(isValidCommandId('copy-markdown')).toBe(true);
    expect(isValidCommandId('copy-group-markdown')).toBe(true);
    expect(isValidCommandId('open-tagged-tab')).toBe(true);
    for (const id of ['group-by-tag', 'group-by-site', 'snooze-tab', 'snooze-group']) {
      expect(isValidCommandId(id), id).toBe(true);
    }
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    expect(isValidCommandId(`restore-group:${uuid}`)).toBe(true);
    expect(parseRestoreGroupId(`restore-group:${uuid}`)).toBe(uuid);

    for (const bad of [
      '',
      'run-shelf',
      'snooze-everything',
      'open-workspace',
      'dev-staging',
      'restore-group:',
      'restore-group:not-a-uuid',
      'toString',
      '__proto__',
      123,
      null,
      undefined,
    ]) {
      expect(isValidCommandId(bad), String(bad)).toBe(false);
    }
  });
});

it('says before stashing that one half of a split takes its partner along', () => {
  const title = (split: boolean) =>
    listCommands({ stashedGroups: [], hostTab: { split } }, '').find((c) => c.id === 'stash-tab')
      ?.title;
  expect(title(true)).toBe('Stash current tab and its split partner');
  expect(title(false)).toBe('Stash current tab');
});

it('says that "Add to Reading and close" leaves a split partner open', () => {
  const title = (split: boolean) =>
    listCommands({ stashedGroups: [], hostTab: { split, site: 'a.example' } }, '').find(
      (c) => c.id === 'add-reading-close'
    )?.title;
  expect(title(true)).toBe('Add to Reading and close (this pane only)');
  expect(title(false)).toBe('Add to Reading and close');
});
