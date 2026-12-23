import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { indexOfOp, tabExists } from '../../test-support/env';
import { makeShelfEnv, type ShelfEnv } from '../../test-support/shelf-env';
import { DAY_MS, HOUR_MS } from '../settings';
import {
  listShelfLog,
  pruneShelfLog,
  recordShelfLog,
  SHELF_LOG_MAX_ENTRIES,
  undoShelf,
} from './index';

let e: ShelfEnv;
beforeEach(async () => {
  e = makeShelfEnv();
  await e.enable();
  await e.pastGrace();
});
afterEach(() => e.close());

const URL_A = 'https://example.com/a';
const URL_B = 'https://example.com/b';
const undo = (target: { id: string } | { last: true }, active = false) =>
  undoShelf(e.api, e.db, target, { locks: e.locks, now: e.deps.now, active });

async function shelve(url: string, windowTabs?: { windowId: number }) {
  const t = e.idleTab(url, 0);
  if (windowTabs) await e.api.tabs.move(t.id, { windowId: windowTabs.windowId, index: 1 });
  await e.seen();
  e.clock.t += 2 * DAY_MS;
  const r = await e.sweep();
  expect(r).toMatchObject({ shelved: 1 });
  const [entry] = await listShelfLog(e.db, 1);
  return { tab: t, entry: entry as NonNullable<typeof entry> };
}

describe('undoShelf', () => {
  it('reopens the tab, inactive, in its original window and index, then removes the Shelf bookmark', async () => {
    const win = await e.api.windows.get((await e.api.tabs.query({}))[0]?.windowId as number);
    const pad = e.idleTab('https://example.com/pad1', 0);
    await e.api.tabs.update(pad.id, { pinned: true });
    const { entry } = await shelve(URL_A);
    e.api.fake.clearLog();

    const r = await undo({ id: entry.id });
    expect(r).toMatchObject({ status: 'undone', bookmark: 'removed' });
    const reopened = await e.api.tabs.get((r as { tabId: number }).tabId);
    expect(reopened.windowId).toBe(win.id);
    expect(reopened.index).toBe(Math.min(entry.index, (await e.api.tabs.query({})).length - 1));
    expect(reopened.active).toBe(false);
    expect(reopened.pendingUrl ?? reopened.url).toBe(URL_A);
    expect((await e.shelfFolder())?.children).toEqual([]);
    expect((await e.db.shelfLog.get(entry.id))?.undoneAt).toBe(e.clock.t);
    expect((await e.db.pages.get(URL_A))?.bookmarkId).toBeUndefined();
    // Order: the tab is created and checked BEFORE the bookmark goes.
    const created = indexOfOp(e.api, 'tabs.create');
    const verified = indexOfOp(e.api, 'tabs.get', () => true, created);
    const removed = indexOfOp(e.api, 'bookmarks.remove');
    expect(created).toBeGreaterThanOrEqual(0);
    expect(verified).toBeGreaterThan(created);
    expect(removed).toBeGreaterThan(verified);
  });

  it('never reopens inside a group that formed over its old index (a shared group is left alone)', async () => {
    const f1 = e.api.fake.addTab({ url: 'https://example.com/f1', active: true });
    const { entry } = await shelve(URL_A);
    const p = e.api.fake.addTab({ url: 'https://example.com/p', active: false });
    const shared = e.api.fake.addGroup([f1.id, p.id], { title: 'team', shared: true });
    // The old index of URL_A lies strictly between the two members.
    expect(entry.index).toBeGreaterThan(f1.index);
    expect(entry.index).toBeLessThanOrEqual(p.index);
    e.api.fake.clearLog();
    const r = await undo({ id: entry.id });
    expect(r).toMatchObject({ status: 'undone' });
    const reopened = await e.api.tabs.get((r as { tabId: number }).tabId);
    expect(reopened.groupId).toBe(-1);
    expect((await e.api.tabs.query({ groupId: shared.id })).map((t) => t.id).sort()).toEqual(
      [f1.id, p.id].sort()
    );
    expect(
      e.api.fake.log.filter((l) => l.op === 'tabs.create' && 'index' in (l.detail as object))
    ).toEqual([]);
  });

  it('opens it active when asked from the palette', async () => {
    const { entry } = await shelve(URL_A);
    const r = await undo({ id: entry.id }, true);
    expect((await e.api.tabs.get((r as { tabId: number }).tabId)).active).toBe(true);
  });

  it('if the tab cannot be created, the bookmark and the log entry are untouched', async () => {
    const { entry } = await shelve(URL_A);
    e.api.fake.failNext('tabs.create', 'no window');
    e.api.fake.failNext('tabs.create', 'still no window');
    e.api.fake.failNext('windows.create', 'cannot');
    const r = await undo({ id: entry.id });
    expect(r.status).toBe('failed');
    expect((await e.shelfFolder())?.children).toHaveLength(1);
    expect((await e.db.shelfLog.get(entry.id))?.undoneAt).toBeUndefined();
    // A later undo works.
    expect(await undo({ id: entry.id })).toMatchObject({ status: 'undone', bookmark: 'removed' });
  });

  it('if the new tab disappears before the check, the bookmark stays', async () => {
    const { entry } = await shelve(URL_A);
    e.api.fake.beforeCall('tabs.get', async () => {
      const [created] = (await e.api.tabs.query({})).filter(
        (t) => (t.pendingUrl ?? t.url) === URL_A
      );
      if (created) await e.api.tabs.remove(created.id);
    });
    const r = await undo({ id: entry.id });
    expect(r.status).toBe('failed');
    expect((await e.shelfFolder())?.children).toHaveLength(1);
    expect((await e.db.shelfLog.get(entry.id))?.undoneAt).toBeUndefined();
  });

  it('falls back to the last focused window when the original window is gone, ignoring the index', async () => {
    const w2 = e.api.fake.addWindow({ focused: true });
    const [w2tab] = await e.api.tabs.query({ windowId: w2.id });
    const t = e.idleTab(URL_A, 0);
    await e.api.tabs.move(t.id, { windowId: w2.id, index: 1 });
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    await e.sweep();
    const [entry] = await listShelfLog(e.db, 1);
    expect(entry?.windowId).toBe(w2.id);
    await e.api.tabs.remove((w2tab as { id: number }).id); // closing the last tab closes window 2
    expect(
      await e.api.windows.get(w2.id).then(
        () => true,
        () => false
      )
    ).toBe(false);
    const r = await undo({ id: (entry as { id: string }).id });
    expect(r).toMatchObject({ status: 'undone' });
    const reopened = await e.api.tabs.get((r as { tabId: number }).tabId);
    expect(reopened.windowId).not.toBe(w2.id);
  });

  it('an entry from an earlier browser session does not trust its window id', async () => {
    const w2 = e.api.fake.addWindow({ focused: false });
    const t = e.idleTab(URL_A, 0);
    await e.api.tabs.move(t.id, { windowId: w2.id, index: 1 });
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    await e.sweep();
    const [entry] = await listShelfLog(e.db, 1);
    expect(entry?.windowId).toBe(w2.id);
    // Same ids, but written by a session that is over: the window may be a stranger now.
    await e.db.shelfLog.update((entry as { id: string }).id, { sessionId: 'an-older-session' });
    const r = await undo({ id: (entry as { id: string }).id });
    expect(r).toMatchObject({ status: 'undone' });
    const reopened = await e.api.tabs.get((r as { tabId: number }).tabId);
    expect(reopened.windowId).not.toBe(w2.id);
  });

  it('undoing twice is a no-op: one tab, one result', async () => {
    const { entry } = await shelve(URL_A);
    expect(await undo({ id: entry.id })).toMatchObject({ status: 'undone' });
    const before = (await e.api.tabs.query({})).length;
    expect(await undo({ id: entry.id })).toEqual({ status: 'already-undone' });
    expect((await e.api.tabs.query({})).length).toBe(before);
  });

  it('two concurrent undos open one tab', async () => {
    const { entry } = await shelve(URL_A);
    const before = (await e.api.tabs.query({})).length;
    const results = await Promise.all([undo({ id: entry.id }), undo({ id: entry.id })]);
    expect(results.map((r) => r.status).sort()).toEqual(['already-undone', 'undone']);
    expect((await e.api.tabs.query({})).length).toBe(before + 1);
  });

  it('an unknown id is not-found', async () => {
    expect(await undo({ id: 'nope' })).toEqual({ status: 'not-found' });
    expect(await undo({ last: true })).toEqual({ status: 'not-found' });
  });

  it('"last" undoes the newest entry that is not undone yet', async () => {
    await shelve(URL_A);
    const second = await shelve(URL_B);
    expect(await undo({ last: true })).toMatchObject({ status: 'undone' });
    expect((await e.db.shelfLog.get(second.entry.id))?.undoneAt).toBeDefined();
    expect(await undo({ last: true })).toMatchObject({ status: 'undone' });
    expect(await undo({ last: true })).toEqual({ status: 'not-found' });
  });

  describe('the bookmark is only removed when it is still ours', () => {
    it('already deleted by the user', async () => {
      const { entry } = await shelve(URL_A);
      await e.api.bookmarks.remove(entry.bookmarkId);
      expect(await undo({ id: entry.id })).toMatchObject({ status: 'undone', bookmark: 'missing' });
    });
    it('moved out of the Shelf folder', async () => {
      const { entry } = await shelve(URL_A);
      await e.api.bookmarks.move(entry.bookmarkId, { parentId: '1' });
      expect(await undo({ id: entry.id })).toMatchObject({ status: 'undone', bookmark: 'moved' });
      expect(await e.api.bookmarks.get(entry.bookmarkId)).toBeTruthy();
    });
    it('retargeted to another URL', async () => {
      const { entry } = await shelve(URL_A);
      await e.api.bookmarks.update(entry.bookmarkId, { url: 'https://example.com/other' });
      expect(await undo({ id: entry.id })).toMatchObject({ status: 'undone', bookmark: 'changed' });
      expect((await e.api.bookmarks.get(entry.bookmarkId)).url).toBe('https://example.com/other');
    });
    it('never into a private window when the original is gone', async () => {
      const tab = e.idleTab(URL_A, 0);
      const original = e.api.fake.addTab({ windowId: tab.windowId, url: 'https://x.test/' });
      await e.seen();
      e.clock.t += 2 * DAY_MS;
      await e.sweep();
      const secret = e.api.fake.addWindow({ focused: true });
      const [hidden] = await e.api.tabs.query({ windowId: secret.id });
      e.api.fake.setIncognito(hidden?.id as number, true);
      await e.api.windows.remove(original.windowId);
      const [entry] = await listShelfLog(e.db);
      const r = await undo({ id: entry?.id as string });
      expect(r).toMatchObject({ status: 'undone' });
      const back = await e.api.tabs.get((r as { tabId: number }).tabId);
      expect(back.windowId).not.toBe(secret.id);
    });

    it('shared with another undo entry for the same page', async () => {
      e.idleTab(URL_A, 0);
      e.idleTab(URL_A, 0);
      await e.seen();
      e.clock.t += 2 * DAY_MS;
      await e.sweep();
      const [newest, older] = await listShelfLog(e.db);
      expect(newest?.bookmarkId).toBe(older?.bookmarkId);
      expect(await undo({ id: (newest as { id: string }).id })).toMatchObject({
        bookmark: 'shared',
      });
      expect(await undo({ id: (older as { id: string }).id })).toMatchObject({
        bookmark: 'removed',
      });
    });
  });
});

describe('the undo list is pruned', () => {
  const entry = (i: number, shelvedAt: number) => ({
    id: `e${i}`,
    sessionId: 's',
    url: `https://example.com/${i}`,
    title: String(i),
    bookmarkId: `b${i}`,
    windowId: 1,
    index: 0,
    shelvedAt,
  });

  it('drops entries older than 7 days, keeps newer ones', async () => {
    const now = e.clock.t;
    await recordShelfLog(e.db, entry(1, now - 7 * DAY_MS - 1));
    await recordShelfLog(e.db, entry(2, now - 7 * DAY_MS));
    await recordShelfLog(e.db, entry(3, now - HOUR_MS));
    expect(await pruneShelfLog(e.db, now)).toBe(1);
    expect((await e.db.shelfLog.toArray()).map((x) => x.id).sort()).toEqual(['e2', 'e3']);
  });

  it('keeps only the newest 200', async () => {
    const now = e.clock.t;
    for (let i = 0; i < SHELF_LOG_MAX_ENTRIES + 7; i += 1) {
      await recordShelfLog(e.db, entry(i, now - 1000 + i));
    }
    await pruneShelfLog(e.db, now);
    const kept = await e.db.shelfLog.orderBy('shelvedAt').toArray();
    expect(kept).toHaveLength(SHELF_LOG_MAX_ENTRIES);
    expect(kept[0]?.id).toBe('e7');
  });

  it('recording an id twice does not resurrect an undone entry', async () => {
    const now = e.clock.t;
    await recordShelfLog(e.db, entry(1, now));
    await e.db.shelfLog.update('e1', { undoneAt: now });
    await recordShelfLog(e.db, entry(1, now));
    expect((await e.db.shelfLog.get('e1'))?.undoneAt).toBe(now);
  });

  it('a sweep prunes', async () => {
    await recordShelfLog(e.db, entry(1, e.clock.t - 8 * DAY_MS));
    await e.sweep();
    expect(await e.db.shelfLog.count()).toBe(0);
  });
});

describe('after an undo the tab is a normal tab again', () => {
  it('a second sweep does not shelve the reopened tab straight away', async () => {
    const { entry } = await shelve(URL_A);
    const r = await undo({ id: entry.id });
    const tabId = (r as { tabId: number }).tabId;
    await e.seen(); // first seen now
    e.clock.t += 2 * HOUR_MS;
    expect(await e.sweep()).toMatchObject({ shelved: 0 });
    expect(await tabExists(e.api, tabId)).toBe(true);
  });
});
