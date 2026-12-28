import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HistoryRow } from '../domain/history/types';
import { getStoredTaggedFolderId } from '../domain/stash/folder';
import { tagPage } from '../domain/tags';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

/** Undo takes back what a step did, and nothing the person had or did besides. */

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const page = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: { id: 900 } };
const A = 'https://a.example/1';
const B = 'https://b.example/2';
const C = 'https://c.example/3';

let e: Env;
let router: ReturnType<typeof createMessageRouter>;
let clock = 0;
beforeEach(() => {
  e = makeEnv();
  clock = 1_800_000_000_000;
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: () => ++clock },
    { extensionId: ID, origin: ORIGIN }
  );
});
afterEach(() => e.close());

const value = async (op: string, args: unknown) => {
  const r = (await router.handle(
    { type: MESSAGE_TYPE, op, args },
    page as never
  )) as MessageResponse;
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  // biome-ignore lint/suspicious/noExplicitAny: replies differ per op; the assertions check them.
  return r.value as never as Record<string, any>;
};
const rows = (): Promise<HistoryRow[]> => e.db.history.orderBy('at').toArray();
const last = async () => (await rows()).at(-1) as HistoryRow;
const undo = async (id?: string) => value('history.undo', { id: id ?? (await last()).id });
const redo = async (id?: string) => value('history.redo', { id: id ?? (await last()).id });
const tab = (url: string, more = {}) =>
  e.api.fake.addTab({ url, title: url, active: false, ...more });
const at = (t: { url?: string; pendingUrl?: string }) => t.url || t.pendingUrl;
const open = async () => (await e.api.tabs.query({})).map(at) as string[];
const tagged = async (url: string, ...tags: string[]) =>
  tagPage(e.db, { url, title: url }, tags, { now: () => ++clock });
const tagsOf = async (key: string) => {
  const p = await e.db.pages.get(key);
  return (await e.db.tags.bulkGet(p?.tagIds ?? [])).map((t) => t?.name).sort();
};
const names = async () => (await e.db.tags.toArray()).map((t) => t.name).sort();

describe('a tag put on several pages', () => {
  it('stays on the page that had it before', async () => {
    const a = await tagged(A, 'travel');
    const r = await value('tabs.toggleTag', {
      pages: [{ url: A }, { url: B }],
      tag: 'Travel',
      remove: false,
    });
    expect(r.changed).toBeGreaterThan(0);
    expect((await last()).parts).toHaveLength(1);
    await undo();
    expect(await tagsOf(a.key)).toEqual(['travel']);
    expect(await tagsOf(B)).toEqual([]);
  });
});

describe('renaming, merging and deleting tags', () => {
  it('undoes and redoes a rename, twice', async () => {
    const a = await tagged(A, 'work/old');
    await value('tags.apply', { op: 'rename', name: 'work/old', to: 'work/new' });
    expect((await last()).label).toContain('Renamed #work/old to #work/new');
    for (let i = 0; i < 2; i += 1) {
      expect(await undo()).toMatchObject({ ok: true, status: 'undone' });
      expect(await tagsOf(a.key)).toEqual(['work/old']);
      expect(await redo()).toMatchObject({ ok: true, status: 'done' });
      expect(await tagsOf(a.key)).toEqual(['work/new']);
    }
  });

  it('undoes several, newest first, and never an older one over a newer', async () => {
    const a = await tagged(A, 'one');
    await value('tags.apply', { op: 'rename', name: 'one', to: 'two' });
    const first = await last();
    await value('tags.apply', { op: 'delete', name: 'two', scope: 'only' });
    const second = await last();
    const early = await undo(first.id);
    expect(early.ok).toBe(false);
    expect(early.notes.join()).toContain('Undo the newer tag change first');
    expect(await tagsOf(a.key)).toEqual([]);
    expect(await undo(second.id)).toMatchObject({ ok: true });
    expect(await tagsOf(a.key)).toEqual(['two']);
    expect(await undo(first.id)).toMatchObject({ ok: true });
    expect(await tagsOf(a.key)).toEqual(['one']);
  });

  it('the screen’s own Undo and History are one step', async () => {
    const a = await tagged(A, 'one');
    await value('tags.apply', { op: 'delete', name: 'one', scope: 'only' });
    await value('tags.undo', {});
    expect((await last()).status).toBe('undone');
    expect(await tagsOf(a.key)).toEqual(['one']);
    await redo();
    expect(await tagsOf(a.key)).toEqual([]);
    expect((await value('tags.undo', {})).summary).toContain('Undone');
    expect((await last()).status).toBe('undone');
    expect(await tagsOf(a.key)).toEqual(['one']);
  });

  it('undoes a merge without touching pages the target had', async () => {
    const a = await tagged(A, 'from');
    const b = await tagged(B, 'into');
    await value('tags.apply', { op: 'rename', name: 'from', to: 'into' });
    expect(await tagsOf(a.key)).toEqual(['into']);
    await undo();
    expect(await tagsOf(a.key)).toEqual(['from']);
    expect(await tagsOf(b.key)).toEqual(['into']);
  });

  it('does not redo a rename that would now merge, or a delete that would take more', async () => {
    await tagged(A, 'x/a');
    await value('tags.apply', { op: 'rename', name: 'x/a', to: 'y' });
    const rename = await last();
    await undo();
    await tagged(B, 'y');
    const r = await redo(rename.id);
    expect(r).toMatchObject({ ok: false });
    expect(r.notes.join()).toContain('Tags changed since');
    expect(await names()).toEqual(['x/a', 'y']);

    await value('tags.apply', { op: 'delete', name: 'x', scope: 'all' });
    const del = await last();
    await undo();
    await tagged(C, 'x/new');
    expect(await redo(del.id)).toMatchObject({ ok: false });
    expect(await names()).toEqual(['x/a', 'x/new', 'y']);
  });

  it('a color changed since a rename stays when the rename is undone', async () => {
    await tagged(A, 'one');
    await value('tags.apply', { op: 'rename', name: 'one', to: 'two' });
    const step = await last();
    await value('tags.setColor', { name: 'two', color: 'red' });
    await undo(step.id);
    expect(await e.db.tags.toArray()).toMatchObject([{ name: 'one', color: 'red' }]);
  });
});

describe('opening a workspace', () => {
  const workspace = async () => {
    await tagged(A, 'trip');
    await tagged(B, 'trip');
    return (
      await value('workspaces.save', {
        name: 'Trip',
        color: 'blue',
        include: ['trip'],
        exclude: [],
      })
    ).id;
  };

  it('closes only the tabs it opened', async () => {
    const id = await workspace();
    tab('https://stay.example/', { active: true });
    tab(A);
    await value('workspaces.open', { id });
    const row = await last();
    expect(row.label).toBe('Opened 1 tab for @Trip');
    expect(await open()).toContain(B);
    for (const t of await e.api.tabs.query({})) e.api.fake.completeLoad(t.id);
    expect(await undo()).toMatchObject({ ok: true });
    expect((await open()).filter((u) => u.startsWith('http')).sort()).toEqual([
      A,
      'https://stay.example/',
    ]);
  });

  it('leaves a tab that shows something else now', async () => {
    const id = await workspace();
    tab('https://stay.example/', { active: true });
    await value('workspaces.open', { id });
    const mine = (await e.api.tabs.query({})).find((t) => at(t) === B);
    await e.api.tabs.update(mine?.id as number, { url: C });
    const r = await undo();
    expect(r.notes.join()).toContain('it shows another page now');
    expect(await open()).toContain(C);
  });

  it('records nothing when it only jumps there', async () => {
    const id = await workspace();
    tab('https://stay.example/', { active: true });
    await value('workspaces.open', { id });
    const before = (await rows()).length;
    await value('workspaces.open', { id });
    expect(await rows()).toHaveLength(before);
  });
});

describe('save and close', () => {
  const saveOne = async () => {
    tab('https://stay.example/', { active: true });
    const t = tab(A);
    await value('stash.tabs', { tabIds: [t.id] });
    const saved = (await e.api.bookmarks.search({ url: A }))[0];
    return saved?.id as string;
  };

  it('leaves a bookmark that was moved to another folder since', async () => {
    const id = await saveOne();
    expect(id).toBeTruthy();
    const other = await e.api.bookmarks.create({ title: 'Mine', parentId: '1' });
    await e.api.bookmarks.move(id, { parentId: other.id });
    await undo();
    expect(await open()).toContain(A);
    expect(await e.api.bookmarks.get(id)).toMatchObject({ parentId: other.id });
  });

  it('leaves a bookmark whose address was changed since', async () => {
    const id = await saveOne();
    await e.api.bookmarks.update(id, { url: C });
    await undo();
    expect(await e.api.bookmarks.get(id)).toMatchObject({ url: C });
  });

  it('saves the bookmark again when it is done again, and takes that one back too', async () => {
    await saveOne();
    await undo();
    const folder = (await getStoredTaggedFolderId(e.db)) as string;
    expect(await e.api.bookmarks.getChildren(folder)).toEqual([]);
    for (const t of await e.api.tabs.query({})) e.api.fake.completeLoad(t.id);
    expect(await redo()).toMatchObject({ ok: true, notes: [] });
    expect(await open()).not.toContain(A);
    expect(await e.api.bookmarks.getChildren(folder)).toMatchObject([{ url: A }]);
    await undo();
    expect(await open()).toContain(A);
    expect(await e.api.bookmarks.getChildren(folder)).toEqual([]);
  });
});

it('doing it again at once works while the tab is still loading', async () => {
  tab('https://stay.example/', { active: true });
  await value('stash.tabs', { tabIds: [tab(A).id] });
  await undo();
  expect(await redo()).toMatchObject({ ok: true, notes: [] });
  expect(await open()).not.toContain(A);
  expect(await e.api.bookmarks.search({ url: A })).toHaveLength(1);
});

describe('grouping tabs that were in groups', () => {
  it('gives the old group back with its name and color, and does it again', async () => {
    tab('https://stay.example/', { active: true });
    const [a, b] = [tab(A), tab(B)];
    const old = await e.api.tabs.group({ tabIds: [a.id, b.id] });
    await e.api.tabGroups.update(old, { title: 'Work', color: 'green' });
    await value('tabs.group', { tabIds: [a.id, b.id], title: 'Review' });
    for (let i = 0; i < 2; i += 1) {
      expect(await undo()).toMatchObject({ ok: true });
      const groups = await e.api.tabGroups.query({});
      expect(groups).toMatchObject([{ title: 'Work', color: 'green' }]);
      expect((await e.api.tabs.get(a.id)).groupId).toBe(groups[0]?.id);
      expect((await e.api.tabs.get(b.id)).groupId).toBe(groups[0]?.id);
      expect(await redo()).toMatchObject({ ok: true });
      expect(await e.api.tabGroups.query({})).toMatchObject([{ title: 'Review' }]);
    }
  });

  it('puts a tab back in the part of its group that stayed, and in its window', async () => {
    const other = await e.api.windows.create({ url: 'https://other.example/', focused: false });
    tab('https://stay.example/', { active: true });
    const a = tab(A);
    const [b, c] = [tab(B, { windowId: other.id }), tab(C, { windowId: other.id })];
    const old = await e.api.tabs.group({
      tabIds: [b.id, c.id],
      createProperties: { windowId: other.id as number },
    });
    await value('tabs.group', { tabIds: [a.id, b.id], title: 'Review' });
    expect((await e.api.tabs.get(b.id)).windowId).toBe(a.windowId);
    await undo();
    expect(await e.api.tabs.get(b.id)).toMatchObject({ windowId: other.id, groupId: old });
    expect(await e.api.tabs.get(a.id)).toMatchObject({ windowId: a.windowId });
  });

  it('never takes tabs out of a group shared with other people', async () => {
    const [a, b] = [tab(A), tab(B)];
    const gid = await e.api.tabs.group({ tabIds: [b.id] });
    const query = e.api.tabGroups.query.bind(e.api.tabGroups);
    e.api.tabGroups.query = async (q) =>
      (await query(q)).map((g) => (g.id === gid ? { ...g, shared: true } : g));
    const r = await value('tabs.group', { tabIds: [a.id, b.id], title: 'Review' });
    expect(r).toMatchObject({ grouped: 1, skipped: 1 });
    expect((await e.api.tabs.get(b.id)).groupId).toBe(gid);
  });
});

describe('imports', () => {
  const step = (job: string) =>
    e.db.history.put({
      id: job,
      at: ++clock,
      expiresAt: clock + 1e9,
      kind: 'import.run',
      label: 'Imported 3 pages',
      place: 'page',
      status: 'done',
      parts: [{ id: job, done: true, undone: false, payload: { kind: 'job', job } }],
    });

  it('one that can no longer be undone does not block older steps', async () => {
    await step('gone');
    const r = await undo('gone');
    expect(r).toMatchObject({ status: 'undone' });
    expect(r.notes.join()).toContain('stays');
  });

  it('is not said to be done again', async () => {
    await step('gone');
    await undo('gone');
    expect(await redo('gone')).toMatchObject({ ok: false, status: 'undone' });
  });
});
