import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeTagOffers } from '../domain/context/group-watch';
import type { HistoryRow } from '../domain/history/types';
import { markOpened } from '../domain/reading/store';
import { tagPage } from '../domain/tags';
import { type Env, makeEnv } from '../test-support/env';
import { handleCommand } from './commands';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const page = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: { id: 900 } };
const A = 'https://a.example/1';
const B = 'https://b.example/2';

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
const only = async () => {
  const all = await rows();
  expect(all).toHaveLength(1);
  return all[0] as HistoryRow;
};
const undo = async (id?: string) => value('history.undo', { id: id ?? (await only()).id });
const redo = async (id?: string) => value('history.redo', { id: id ?? (await only()).id });
const at = (t: { url?: string; pendingUrl?: string }) => t.url || t.pendingUrl;
const urls = async () =>
  (await e.api.tabs.query({})).sort((a, b) => a.index - b.index).map(at) as string[];
const queue = async () => (await e.db.reading.toCollection().primaryKeys()) as string[];
const tab = (url: string) => e.api.fake.addTab({ url, title: url, active: false });

describe('Reading', () => {
  it('undoes an add, and does it again', async () => {
    const [a, b] = [tab(A), tab(B)];
    await value('reading.add', { tabIds: [a.id, b.id] });
    expect((await only()).label).toBe('Added 2 articles to Reading');
    expect(await undo()).toMatchObject({ ok: true, status: 'undone' });
    expect(await queue()).toEqual([]);
    expect(await e.db.pages.count()).toBe(0);
    expect(await urls()).toEqual(expect.arrayContaining([A, B]));
    expect(await redo()).toMatchObject({ ok: true, status: 'done' });
    expect(await queue()).toHaveLength(2);
    // What redo put there is still known as its own.
    expect(await undo()).toMatchObject({ ok: true });
    expect(await queue()).toEqual([]);
  });

  it('undoes an older add after a newer one, which the screen’s own Undo cannot', async () => {
    await value('reading.addLinks', { text: A });
    await value('reading.addLinks', { text: B });
    const [first] = await rows();
    await undo((first as HistoryRow).id);
    expect(await queue()).toEqual([B]);
    // The newer one's own Undo still works.
    const list = await value('reading.list', {});
    expect(list.undoLabel).toBe('Undo adding 1 article');
  });

  it('leaves an article alone that was opened since', async () => {
    await value('reading.addLinks', { text: `${A}\n${B}` });
    await markOpened({ db: e.db, now: () => ++clock, isPrivate: () => false }, A);
    const r = await undo();
    expect(r.notes.join()).toContain('opened or changed since');
    expect(await queue()).toEqual([A]);
  });

  it('add and close is one step: the article goes and the tabs come back in order', async () => {
    e.api.fake.addTab({ url: 'https://stay.example/', active: true });
    const [a, b] = [tab(A), tab(B)];
    const before = await urls();
    await value('reading.add', { tabIds: [a.id, b.id], close: true });
    expect(await urls()).not.toContain(A);
    expect((await only()).label).toBe('Added 2 articles to Reading and closed 2 tabs');
    await undo();
    expect(await urls()).toEqual(before);
    expect(await queue()).toEqual([]);
  });

  it('the screen’s own Undo of add and close leaves the tabs for ⌘Z', async () => {
    e.api.fake.addTab({ url: 'https://stay.example/', active: true });
    const { undo: own } = await value('reading.add', { tabIds: [tab(A).id], close: true });
    await value('reading.undo', { id: own });
    expect(await only()).toMatchObject({ status: 'partial' });
    expect(await undo()).toMatchObject({ ok: true });
    expect((await urls()).filter((u) => u === A)).toHaveLength(1);
    await undo();
    expect((await urls()).filter((u) => u === A)).toHaveLength(1);
  });

  it('closing a tab whose article was in Reading already is still a step', async () => {
    e.api.fake.addTab({ url: 'https://stay.example/', active: true });
    await value('reading.addLinks', { text: A });
    await value('reading.add', { tabIds: [tab(A).id], close: true });
    const last = (await rows())[1] as HistoryRow;
    expect(last.kind).toBe('stash.save');
    await undo(last.id);
    expect(await urls()).toContain(A);
    expect(await queue()).toEqual([A]);
  });

  it('nothing new is no step', async () => {
    await value('reading.addLinks', { text: A });
    await value('reading.addLinks', { text: A });
    expect(await rows()).toHaveLength(1);
  });

  it('a site made private since is not brought back', async () => {
    await value('reading.addLinks', { text: A });
    const { id } = await only();
    await undo();
    await e.sites.create({ pattern: 'a.example', private: true });
    expect((await redo(id)).ok).toBe(false);
    expect(await queue()).toEqual([]);
  });

  it('a suggested tag: undo removes it, redo survives the tag having been deleted', async () => {
    await value('reading.addLinks', { text: A });
    const tags = await e.db.tags.toArray();
    expect(tags).toEqual([]);
    await e.db.reading.update(A, { suggested: [{ name: 'rust' }] } as never);
    await value('reading.tag', { key: A, tags: ['rust'] });
    const step = (await rows())[1] as HistoryRow;
    expect(step.label).toBe('Tagged an article');
    await undo(step.id);
    expect((await e.db.pages.get(A))?.tagIds).toEqual([]);
    expect(await e.db.tags.count()).toBe(0);
    await tagPage(e.db, { url: B }, ['rust'], { now: () => ++clock });
    await redo(step.id);
    const [tag, ...more] = await e.db.tags.toArray();
    expect(more).toEqual([]);
    expect((await e.db.pages.get(A))?.tagIds).toEqual([tag?.id]);
  });
});

it('an offered tag is a step', async () => {
  await writeTagOffers(e.api, [{ tabId: 1, url: A, title: 'A', tags: ['x'] }] as never);
  await value('offers.tag', { tabId: 1, tag: 'x' });
  expect((await only()).label).toBe('Tagged with #x');
  await undo();
  expect((await e.db.pages.get(A))?.tagIds).toEqual([]);
  const [tag] = await e.db.tags.toArray();
  if (tag) await e.db.tags.delete(tag.id);
  // Its tag is gone: said, not made again.
  expect((await redo()).notes.join()).toContain('was deleted');
});

describe('an import from another tool', () => {
  const run = async (text = `${A} | A\n${B} | B`) => {
    const { state } = await value('importers.start', { text, mapping: 'tag' });
    for (let i = 0; i < 20; i += 1) {
      const next = (await value('importers.step', { id: state.id })).state;
      if (next.status === 'done') break;
    }
    return state.id as string;
  };

  it('is one step when it ends, and undo takes it all back', async () => {
    const id = await run();
    expect((await only()).label).toBe('Imported 2 pages');
    await undo();
    expect(await e.db.pages.count()).toBe(0);
    expect(await value('importers.undo', { id })).toMatchObject({ status: 'expired' });
    expect(await only()).toMatchObject({ status: 'undone' });
  });

  it('asking about it again does not write it down twice, nor after its own Undo', async () => {
    const id = await run();
    await value('importers.step', { id });
    await value('importers.undo', { id });
    await value('importers.step', { id });
    expect(await only()).toMatchObject({ status: 'undone' });
  });

  it('says it is too late once another import has started', async () => {
    const first = await run();
    await run('https://c.example/3 | C');
    const r = await undo(first);
    // Out of the way of older steps, though nothing it added is taken back.
    expect(r).toMatchObject({ status: 'undone' });
    expect(r.notes.join()).toContain('Too late');
    expect(await e.db.pages.count()).toBe(3);
  });
});

it('grouping every window is one step', async () => {
  const [a, b] = [tab(A), tab(B)];
  await value('tidy.applyAll', {
    windows: [
      {
        windowId: a.windowId,
        groups: [
          {
            name: 'Work',
            tabs: [
              { tabId: a.id, url: A },
              { tabId: b.id, url: B },
            ],
          },
        ],
      },
    ],
  });
  expect(await e.api.tabGroups.query({})).toHaveLength(1);
  expect((await only()).kind).toBe('tidy.apply');
  await undo();
  expect(await e.api.tabGroups.query({})).toEqual([]);
});

describe('a saved page opened beside', () => {
  const open = async () => {
    e.api.fake.setCreateSplit('ok');
    e.api.fake.enableSplitView(true);
    const front = e.api.fake.addTab({ url: 'https://front.example/', active: true });
    await e.api.windows.update(front.windowId, { focused: true });
    const saved = await tagPage(e.db, { url: A, title: 'A' }, ['x'], { now: () => ++clock });
    expect(await value('layouts.openBeside', { key: saved.key })).toMatchObject({ done: true });
  };

  it('undo closes the tab it opened', async () => {
    await open();
    expect(await urls()).toContain(A);
    await undo();
    expect(await urls()).not.toContain(A);
    expect(await urls()).toContain('https://front.example/');
  });

  it('but not once it shows something else', async () => {
    await open();
    const t = (await e.api.tabs.query({})).find((x) => at(x) === A);
    await e.api.tabs.update((t as { id: number }).id, { url: B });
    e.api.fake.completeLoad((t as { id: number }).id);
    expect((await undo()).notes.join()).toContain('Left open');
    expect(await urls()).toContain(B);
  });
});

it('undoing save and close keeps a bookmark that was there before', async () => {
  e.api.fake.addTab({ url: 'https://stay.example/', active: true });
  await value('stash.tabs', { tabIds: [tab(A).id] });
  await value('stash.tabs', { tabIds: [tab(A).id] });
  const [first, second] = await rows();
  await undo((second as HistoryRow).id);
  expect(await e.api.bookmarks.search({ url: A })).toHaveLength(1);
  await undo((first as HistoryRow).id);
  expect(await e.api.bookmarks.search({ url: A })).toHaveLength(0);
});

it('the keyboard’s save and close is a step like any other', async () => {
  e.api.fake.addTab({ url: 'https://stay.example/', active: false });
  const t = e.api.fake.addTab({ url: A, active: true });
  await e.api.windows.update(t.windowId, { focused: true });
  await handleCommand('stash-tab', { ...e, now: () => ++clock } as never);
  expect(await urls()).not.toContain(A);
  await undo();
  expect(await urls()).toContain(A);
});

it('a saved and closed group comes back as a group', async () => {
  e.api.fake.addTab({ url: 'https://stay.example/', active: false });
  const [a, b] = [e.api.fake.addTab({ url: A, active: true }), tab(B)];
  await e.api.windows.update(a.windowId, { focused: true });
  const gid = await e.api.tabs.group({ tabIds: [a.id, b.id] });
  await e.api.tabGroups.update(gid, { title: 'Trip', color: 'blue' });
  await value('commands.run', { id: 'stash-group' });
  expect(await urls()).not.toContain(A);
  await undo();
  const [group] = await e.api.tabGroups.query({});
  expect(group).toMatchObject({ title: 'Trip', color: 'blue' });
  expect((await e.api.tabs.query({ groupId: group?.id })).map(at)).toEqual([A, B]);
});
