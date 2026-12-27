import { afterEach, beforeEach, expect, it } from 'vitest';
import type { HistoryRow } from '../domain/history/types';
import { DAY_MS } from '../domain/settings';
import { recordShelfLog } from '../domain/shelf';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const page = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 900, url: `${ORIGIN}/tagged.html` },
};
const A = 'https://a.example/1';
const B = 'https://b.example/2';
const C = 'https://c.example/3';

let e: ShelfEnv;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(async () => {
  e = makeShelfEnv();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.deps.now },
    { extensionId: ID, origin: ORIGIN }
  );
  await e.enable();
  await e.pastGrace();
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
const at = (t: { url?: string; pendingUrl?: string }) => t.url || t.pendingUrl;
const urls = async () => (await e.api.tabs.query({})).sort((a, b) => a.index - b.index).map(at);
/** Every tab that is opening gets to its page. */
const loaded = async () => {
  for (const t of await e.api.tabs.query({})) {
    if (t.pendingUrl) e.api.fake.completeLoad(t.id);
  }
};
const saved = async () => (await e.shelfFolder())?.children.map((n) => n.url) ?? [];
const sweep = async () => {
  await e.keepAlive();
  return value('shelf.sweep', {});
};
/** Three tabs due now, between two that stay. */
async function dueTabs() {
  e.api.fake.addTab({ url: 'https://stay.example/first', active: true });
  for (const url of [A, B, C]) e.idleTab(url, 0);
  e.api.fake.addTab({ url: 'https://stay.example/last', active: false, pinned: false });
  await e.seen();
  const last = (await e.api.tabs.query({})).find((t) => t.url === 'https://stay.example/last');
  e.clock.t += 30 * DAY_MS;
  e.api.fake.setLastAccessed((last as { id: number }).id, e.clock.t);
}

it('a sweep is one step: undo brings every tab back in its place and clears the bookmarks', async () => {
  await dueTabs();
  const before = await urls();
  const said = await sweep();
  expect(said.result.shelved).toBe(3);
  expect(await saved()).toHaveLength(3);
  const row = await only();
  expect(said.step).toBe(row.id);
  expect(row).toMatchObject({ kind: 'shelf.shelve', status: 'done' });
  expect(row.label).toBe('Saved and closed 3 idle tabs');
  expect(await value('history.undo', { id: row.id })).toMatchObject({ ok: true, status: 'undone' });
  expect(await urls()).toEqual(before);
  expect(await saved()).toEqual([]);
  expect((await e.db.shelfLog.toArray()).every((x) => x.undoneAt !== undefined)).toBe(true);
});

it('a sweep that closes nothing leaves no step', async () => {
  expect((await sweep()).step).toBeUndefined();
  expect(await rows()).toEqual([]);
});

it('the screen’s own Undo and ⌘Z never open a tab twice', async () => {
  await dueTabs();
  const { result } = await sweep();
  const row = await only();
  await value('shelf.undo', { id: result.undoIds[0] });
  expect(await only()).toMatchObject({ status: 'partial' });
  // Closed again by hand: the step is no longer about it.
  const back = (await e.api.tabs.query({})).find(
    (t) => at(t) === (row.parts[0]?.payload as { url: string }).url
  );
  await e.api.tabs.remove((back as { id: number }).id);
  await value('history.undo', { id: row.id });
  expect((await urls()).filter((u) => u === B || u === C || u === A)).toHaveLength(2);
  expect(await only()).toMatchObject({ status: 'undone' });
  await value('history.undo', { id: row.id });
  expect((await urls()).filter((u) => u === B || u === C || u === A)).toHaveLength(2);
});

it('Undo of the last one, from the list, is known to History', async () => {
  const t = e.idleTab(A, 0);
  await value('shelf.shelve', { tabId: t.id });
  expect((await only()).label).toBe('Saved and closed 1 tab');
  await value('shelf.undo', { last: true });
  expect(await only()).toMatchObject({ status: 'undone' });
});

it('redo saves the page before it closes the tab again, and undo works after that', async () => {
  const t = e.idleTab(A, 0);
  e.api.fake.addTab({ url: 'https://stay.example/', active: true });
  await value('shelf.shelve', { tabId: t.id });
  const { id } = await only();
  await value('history.undo', { id });
  expect(await saved()).toEqual([]);
  await loaded();
  expect(await value('history.redo', { id })).toMatchObject({ ok: true, status: 'done' });
  expect(await urls()).not.toContain(A);
  expect(await saved()).toEqual([A]);
  expect(await value('history.undo', { id })).toMatchObject({ ok: true });
  expect(await urls()).toContain(A);
  expect(await saved()).toEqual([]);
});

it('redo leaves a tab you are looking at open', async () => {
  const t = e.idleTab(A, 0);
  await value('shelf.shelve', { tabId: t.id });
  const { id } = await only();
  await value('history.undo', { id });
  await loaded();
  const back = (await e.api.tabs.query({})).find((x) => at(x) === A);
  await e.api.tabs.update((back as { id: number }).id, { active: true });
  await value('history.redo', { id });
  expect(await urls()).toContain(A);
});

it('a group closed as one comes back as a group', async () => {
  await e.enable({ groups: 'unit' });
  e.api.fake.addTab({ url: 'https://stay.example/', active: true });
  const ids = [A, B].map((u) => e.idleTab(u, 0).id);
  const gid = await e.api.tabs.group({ tabIds: ids });
  await e.api.tabGroups.update(gid, { title: 'Trip', color: 'blue' });
  await e.seen();
  e.clock.t += 30 * DAY_MS;
  const stay = (await e.api.tabs.query({})).find((t) => t.active);
  e.api.fake.setLastAccessed((stay as { id: number }).id, e.clock.t);
  expect((await sweep()).result.shelved).toBe(2);
  const row = await only();
  expect(row.label).toBe('Saved and closed 2 idle tabs');
  expect(await value('history.undo', { id: row.id })).toMatchObject({ ok: true });
  const [group] = await e.api.tabGroups.query({});
  expect(group).toMatchObject({ title: 'Trip', color: 'blue' });
  expect((await e.api.tabs.query({ groupId: group?.id })).map(at)).toEqual([A, B]);
  // Closing a whole group again needs the idle screen: it says so and closes nothing.
  expect((await value('history.redo', { id: row.id })).ok).toBe(false);
  expect(await urls()).toEqual(expect.arrayContaining([A, B]));
});

it('two groups the idle list has forgotten still come back as two', async () => {
  await e.enable({ groups: 'unit' });
  const stay = e.api.fake.addTab({ url: 'https://stay.example/', active: true });
  for (const [title, ...pages] of [
    ['One', A, B],
    ['Two', C, 'https://d.example/4'],
  ]) {
    const gid = await e.api.tabs.group({ tabIds: pages.map((u) => e.idleTab(u, 0).id) });
    await e.api.tabGroups.update(gid, { title });
  }
  await e.seen();
  e.clock.t += 30 * DAY_MS;
  e.api.fake.setLastAccessed(stay.id, e.clock.t);
  expect((await sweep()).result.shelved).toBe(4);
  await e.db.shelfLog.clear();
  await value('history.undo', { id: (await only()).id });
  const groups = await e.api.tabGroups.query({});
  expect(groups.map((g) => g.title).sort()).toEqual(['One', 'Two']);
  const [one] = groups.filter((g) => g.title === 'One');
  expect((await e.api.tabs.query({ groupId: one?.id })).map(at)).toEqual([A, B]);
});

it('a grouped tab closed on its own goes back into its group', async () => {
  await e.enable({ groups: 'tab' });
  e.api.fake.addTab({ url: 'https://stay.example/', active: true });
  const [a, b] = [e.idleTab(A, 0), e.idleTab(B, 0)];
  const gid = await e.api.tabs.group({ tabIds: [a.id, b.id] });
  await value('shelf.shelve', { tabId: a.id });
  await value('history.undo', { id: (await only()).id });
  expect((await e.api.tabs.query({ groupId: gid })).map(at).sort()).toEqual([A, B]);
});

it('an extra copy left open is no reason to skip the one that was closed', async () => {
  e.api.fake.addTab({ url: A, active: true });
  const t = e.idleTab(A, 0);
  await value('shelf.shelve', { tabId: t.id });
  await value('history.undo', { id: (await only()).id });
  expect((await urls()).filter((u) => u === A)).toHaveLength(2);
});

it('works after a browser restart, and after the idle list has forgotten the tab', async () => {
  e.api.fake.addTab({ url: 'https://stay.example/', active: true });
  const t = e.idleTab(A, 0);
  await value('shelf.shelve', { tabId: t.id });
  await e.browserRestart();
  await e.db.shelfLog.clear();
  expect(await value('history.undo', { id: (await only()).id })).toMatchObject({ ok: true });
  expect(await urls()).toContain(A);
  // Its bookmark is not touched: nothing says any more that it is only this tab's.
  expect(await saved()).toEqual([A]);
});

it('a bookmark another closed tab still needs stays', async () => {
  const t = e.idleTab(A, 0);
  await value('shelf.shelve', { tabId: t.id });
  const [log] = await e.db.shelfLog.toArray();
  await recordShelfLog(e.db, { ...(log as NonNullable<typeof log>), id: 'other' });
  await value('history.undo', { id: (await only()).id });
  expect(await saved()).toEqual([A]);
});

it('a site made private since stays closed', async () => {
  const t = e.idleTab(A, 0);
  await value('shelf.shelve', { tabId: t.id });
  const { id } = await only();
  await e.sites.create({ pattern: 'a.example', private: true });
  expect((await value('history.undo', { id })).ok).toBe(false);
  expect(await urls()).not.toContain(A);
});

it('the palette’s “close idle tabs now” is the same step', async () => {
  await dueTabs();
  await e.keepAlive();
  await value('commands.run', { id: 'shelf-now' });
  const row = await only();
  expect(row.parts).toHaveLength(3);
  await value('commands.run', { id: 'undo-shelf' });
  expect(await only()).toMatchObject({ status: 'partial' });
});

it.each([
  'stash-tab',
  'stash-window',
  'stash-tree',
])('the palette’s %s is in History', async (id) => {
  const root = e.api.fake.addTab({ url: A, active: true });
  e.api.fake.addTab({ url: B, active: false, openerTabId: root.id });
  await e.api.windows.update(root.windowId, { focused: true });
  await value('commands.run', { id });
  const row = await only();
  expect(row).toMatchObject({ kind: 'stash.save' });
  expect(row.parts).toHaveLength(id === 'stash-tab' ? 1 : 2);
  await value('history.undo', { id: row.id });
  expect(await urls()).toEqual(expect.arrayContaining([A, B]));
});
