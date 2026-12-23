import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChromeApi } from '../../platform/chrome-api';
import { createInMemoryLockManager, createLockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import {
  type Env,
  indexOfOp,
  makeEnv,
  OTHER_BOOKMARKS,
  tabExists,
  taggedFolderChildren,
} from '../../test-support/env';
import type { PendingClose } from '../db';
import {
  ensureTaggedFolder,
  listNeedsAttention,
  replayJournal,
  stashTabs,
  stashWindow,
} from './index';

let env: Env;
beforeEach(() => {
  env = makeEnv();
});
afterEach(() => env.close());

const opts = () => ({ now: env.now, locks: env.locks });
const URL_A = 'https://example.com/a';
const URL_B = 'https://example.com/b';

describe('ensureTaggedFolder: stored id', () => {
  it('ignores a stored id that now points at a URL bookmark, and makes a real folder', async () => {
    const leaf = await env.api.bookmarks.create({
      parentId: OTHER_BOOKMARKS,
      title: 'not a folder',
      url: URL_A,
    });
    await env.db.meta.put({ key: 'taggedFolderId', value: leaf.id });

    const id = await ensureTaggedFolder(env.api, env.db);

    expect(id).not.toBe(leaf.id);
    const folder = await env.api.bookmarks.get(id);
    expect(folder).toMatchObject({ title: 'Tagged', parentId: OTHER_BOOKMARKS });
    expect(folder.url).toBeUndefined();
  });
});

describe('stashTabs: bookmark before close', () => {
  it('creates the bookmark in Other bookmarks > Tagged, verifies it, and only then closes the tab', async () => {
    const tab = env.api.fake.addTab({ url: URL_A, title: 'Page A' });
    env.api.fake.clearLog();

    const result = await stashTabs(env.api, env.db, [tab], opts());

    expect(result).toMatchObject({ stashed: 1, failed: 0 });
    expect(await tabExists(env.api, tab.id)).toBe(false);

    const [bookmark] = await taggedFolderChildren(env);
    expect(bookmark).toMatchObject({ title: 'Page A', url: URL_A });
    const folder = (await env.api.bookmarks.getChildren(OTHER_BOOKMARKS)).find(
      (n) => n.title === 'Tagged'
    );
    expect(bookmark?.parentId).toBe(folder?.id);
    // Archive metadata is persisted to db.pages when a tab is stashed (kills M7).
    expect(await env.db.pages.get(URL_A)).toMatchObject({
      key: URL_A,
      url: URL_A,
      title: 'Page A',
      bookmarkId: bookmark?.id,
      tagIds: [],
      retrievals: 0,
    });

    // The order is the point: create, then verify that same id, then close.
    const create = indexOfOp(
      env.api,
      'bookmarks.create',
      (e) => (e.detail as { url?: string }).url === URL_A
    );
    const verify = indexOfOp(
      env.api,
      'bookmarks.get',
      (e) => (e.detail as { id: string }).id === bookmark?.id,
      create
    );
    const close = indexOfOp(env.api, 'tabs.remove');
    expect(create).toBeGreaterThanOrEqual(0);
    expect(verify).toBeGreaterThan(create);
    expect(close).toBeGreaterThan(verify);

    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('writes the journal row before touching bookmarks, keyed by session and tab id, with the injected clock', async () => {
    const tab = env.api.fake.addTab({ url: URL_A });
    // Inspect the row at the moment the bookmark is created.
    let rowAtCreate: unknown;
    const spy: ChromeApi = {
      ...env.api,
      bookmarks: {
        ...env.api.bookmarks,
        create: async (props) => {
          if (props.url === URL_A) rowAtCreate = await env.db.pendingClose.toArray();
          return env.api.bookmarks.create(props);
        },
      },
    };
    await stashTabs(spy, env.db, [tab], { now: () => 424242, locks: env.locks });
    expect(rowAtCreate).toEqual([
      expect.objectContaining({
        key: `${await getOrCreateSessionId(env.api)}|${tab.id}`,
        tabId: tab.id,
        normalisedUrl: 'https://example.com/a',
        status: 'pending',
        reason: 'stash',
        createdAt: 424242,
      }),
    ]);
  });

  it('leaves the tab open and the row failed when bookmarks.create rejects', async () => {
    await ensureTaggedFolder(env.api, env.db);
    const tab = env.api.fake.addTab({ url: URL_A, title: 'A' });
    env.api.fake.failNext('bookmarks.create', 'quota exceeded');

    const result = await stashTabs(env.api, env.db, [tab], opts());

    expect(result.stashed).toBe(0);
    expect(result.failed).toBe(1);
    expect(result.failures[0]?.reason).toContain('quota exceeded');
    expect(await tabExists(env.api, tab.id)).toBe(true);
    expect(env.api.fake.ops()).not.toContain('tabs.remove');
    expect(await env.db.pendingClose.toArray()).toEqual([
      expect.objectContaining({
        status: 'failed',
        error: expect.stringContaining('quota exceeded'),
      }),
    ]);
  });

  it('does not close when the verify bookmarks.get fails', async () => {
    await ensureTaggedFolder(env.api, env.db);
    const tab = env.api.fake.addTab({ url: URL_A });
    // Calls to bookmarks.get in order: [0] the Tagged-folder check, [1] the verify step.
    env.api.fake.failNext('bookmarks.get', 'not found', { skip: 1 });

    const result = await stashTabs(env.api, env.db, [tab], opts());

    expect(result).toMatchObject({ stashed: 0, failed: 1 });
    expect(result.failures[0]?.reason).toContain('verify failed');
    expect(await tabExists(env.api, tab.id)).toBe(true);
    expect(env.api.fake.ops()).not.toContain('tabs.remove');
    expect((await env.db.pendingClose.toArray())[0]).toMatchObject({ status: 'failed' });
  });

  it('does not close when the verified bookmark is for a different URL', async () => {
    await ensureTaggedFolder(env.api, env.db);
    const tab = env.api.fake.addTab({ url: URL_A });
    const lying: ChromeApi = {
      ...env.api,
      bookmarks: {
        ...env.api.bookmarks,
        get: async (id) => {
          const node = await env.api.bookmarks.get(id);
          return node.url === URL_A ? { ...node, url: URL_B } : node;
        },
      },
    };
    const result = await stashTabs(lying, env.db, [tab], opts());
    expect(result.failed).toBe(1);
    expect(await tabExists(env.api, tab.id)).toBe(true);
  });
});

async function makeRow(over: Partial<PendingClose> & Pick<PendingClose, 'url' | 'tabId'>) {
  const sessionId = over.sessionId ?? (await getOrCreateSessionId(env.api));
  const row: PendingClose = {
    key: `${sessionId}|${over.tabId}`,
    sessionId,
    normalisedUrl: over.url.replace(/\/$/, ''),
    title: 't',
    reason: 'stash',
    status: 'bookmarked',
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
  await env.db.pendingClose.put(row);
  return row;
}

describe('journal replay', () => {
  it('a failed tabs.remove after the bookmark leaves a retryable row, and replay closes the tab without a second bookmark', async () => {
    await ensureTaggedFolder(env.api, env.db);
    const tab = env.api.fake.addTab({ active: false, url: URL_A });
    env.api.fake.failNext('tabs.remove', 'tab is being dragged');

    const result = await stashTabs(env.api, env.db, [tab], opts());
    expect(result).toMatchObject({ stashed: 0, failed: 1 });
    expect(await tabExists(env.api, tab.id)).toBe(true);
    const [row] = await env.db.pendingClose.toArray();
    expect(row).toMatchObject({ status: 'bookmarked', tabId: tab.id });
    expect(row?.bookmarkId).toBeDefined();

    const replay = await replayJournal(env.api, env.db, opts());

    expect(replay).toMatchObject({ retried: 1, completed: 0, stillFailing: 0 });
    expect(await tabExists(env.api, tab.id)).toBe(false);
    expect(await taggedFolderChildren(env)).toHaveLength(1);
    expect(env.api.fake.ops().filter((o) => o === 'bookmarks.create')).toHaveLength(2); // folder + one bookmark
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('survives the worker dying between create and close: a fresh db handle replays it', async () => {
    await ensureTaggedFolder(env.api, env.db);
    const tab = env.api.fake.addTab({ active: false, url: URL_A, title: 'A' });

    // The worker "dies" while verifying the bookmark it just created: that call never returns.
    let createdId: string | undefined;
    const dying: ChromeApi = {
      ...env.api,
      bookmarks: {
        ...env.api.bookmarks,
        create: async (props) => {
          const node = await env.api.bookmarks.create(props);
          if (props.url === URL_A) createdId = node.id;
          return node;
        },
        get: (id) => (id === createdId ? new Promise(() => {}) : env.api.bookmarks.get(id)),
      },
    };
    // The dead worker's lock is gone with it (Web Locks release when the context dies).
    void stashTabs(dying, env.db, [tab], { now: env.now, locks: createInMemoryLockManager() });
    await expect.poll(() => createdId).toBeDefined();
    await expect
      .poll(async () => (await env.db.pendingClose.toArray())[0]?.status)
      .toBe('bookmarked');
    expect(await tabExists(env.api, tab.id)).toBe(true);

    // New worker life: a new db handle over the same IndexedDB, same browser session.
    env.db.close();
    const db2 = env.openDb();
    const replay = await replayJournal(env.api, db2, opts());

    expect(replay.retried).toBe(1);
    expect(await tabExists(env.api, tab.id)).toBe(false);
    expect(await taggedFolderChildren(env)).toHaveLength(1);
    expect(await db2.pendingClose.count()).toBe(0);
  });

  it('adopts an existing bookmark when the worker died before the id was recorded', async () => {
    const folderId = await ensureTaggedFolder(env.api, env.db);
    const tab = env.api.fake.addTab({ active: false, url: URL_A });
    const bookmark = await env.api.bookmarks.create({ parentId: folderId, title: 'A', url: URL_A });
    await makeRow({ url: URL_A, tabId: tab.id, status: 'pending' });

    const replay = await replayJournal(env.api, env.db, opts());

    expect(replay).toMatchObject({ adopted: 1, retried: 1 });
    expect(await tabExists(env.api, tab.id)).toBe(false);
    expect(await taggedFolderChildren(env)).toEqual([expect.objectContaining({ id: bookmark.id })]);
  });

  it('a row with a bookmark whose tab is already closed is just finished', async () => {
    const folderId = await ensureTaggedFolder(env.api, env.db);
    const bookmark = await env.api.bookmarks.create({ parentId: folderId, title: 'A', url: URL_A });
    await makeRow({ url: URL_A, tabId: 987654, bookmarkId: bookmark.id });
    const replay = await replayJournal(env.api, env.db, opts());
    expect(replay).toMatchObject({ completed: 1, retried: 0 });
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('surfaces rows it cannot finish as needs-attention and never closes their tabs', async () => {
    await ensureTaggedFolder(env.api, env.db);
    const noBookmark = env.api.fake.addTab({ url: URL_A });
    const goneBookmark = env.api.fake.addTab({ url: URL_B });
    await makeRow({ url: URL_A, tabId: noBookmark.id, status: 'pending' });
    // the bookmark id is recorded but the bookmark was deleted since
    await makeRow({ url: URL_B, tabId: goneBookmark.id, bookmarkId: '99999' });

    const replay = await replayJournal(env.api, env.db, opts());

    expect(replay.needsAttention.map((r) => r.url).sort()).toEqual([URL_A, URL_B]);
    expect(await tabExists(env.api, noBookmark.id)).toBe(true);
    expect(await tabExists(env.api, goneBookmark.id)).toBe(true);
    expect((await env.db.pendingClose.toArray()).every((r) => r.status === 'failed')).toBe(true);
    const again = await replayJournal(env.api, env.db, opts());
    expect(again.needsAttention).toHaveLength(2);
    expect(env.api.fake.ops()).not.toContain('tabs.remove');
  });

  it('keeps the row when the retried close fails again', async () => {
    await ensureTaggedFolder(env.api, env.db);
    const tab = env.api.fake.addTab({ active: false, url: URL_A });
    env.api.fake.failNext('tabs.remove');
    await stashTabs(env.api, env.db, [tab], opts());
    env.api.fake.failNext('tabs.remove');
    const replay = await replayJournal(env.api, env.db, opts());
    expect(replay.stillFailing).toBe(1);
    expect(await env.db.pendingClose.count()).toBe(1);
    const third = await replayJournal(env.api, env.db, opts());
    expect(third.retried).toBe(1);
    expect(await env.db.pendingClose.count()).toBe(0);
  });
});

describe('replay only closes a tab it can prove it stashed', () => {
  async function bookmarked(url = URL_A) {
    const folderId = await ensureTaggedFolder(env.api, env.db);
    return env.api.bookmarks.create({ parentId: folderId, title: 't', url });
  }

  it('same session, same tab id, URL unchanged: closed', async () => {
    const tab = env.api.fake.addTab({ active: false, url: URL_A });
    const b = await bookmarked();
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: b.id });
    expect((await replayJournal(env.api, env.db, opts())).retried).toBe(1);
    expect(await tabExists(env.api, tab.id)).toBe(false);
  });

  it('another tab on the same URL in a different window is left open (identity is the tab, not the URL)', async () => {
    const win2 = env.api.fake.addWindow();
    const stashedTabGone = 424242; // the stashed tab no longer exists
    const other = env.api.fake.addTab({ windowId: win2.id, url: URL_A });
    const b = await bookmarked();
    await makeRow({ url: URL_A, tabId: stashedTabGone, bookmarkId: b.id });

    const replay = await replayJournal(env.api, env.db, opts());

    expect(replay).toMatchObject({ completed: 1, retried: 0 });
    expect(await tabExists(env.api, other.id)).toBe(true);
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('a row from an old session leaves a matching-URL tab open, and the row is deleted', async () => {
    const tab = env.api.fake.addTab({ url: URL_A });
    const b = await bookmarked();
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: b.id, sessionId: 'previous-session' });

    const replay = await replayJournal(env.api, env.db, opts());

    expect(replay).toMatchObject({ completedUnproven: 1, retried: 0 });
    expect(await tabExists(env.api, tab.id)).toBe(true);
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('an old-session row whose bookmark is gone needs attention instead', async () => {
    const tab = env.api.fake.addTab({ url: URL_A });
    await ensureTaggedFolder(env.api, env.db);
    await makeRow({
      url: URL_A,
      tabId: tab.id,
      bookmarkId: '77777',
      sessionId: 'previous-session',
    });
    const replay = await replayJournal(env.api, env.db, opts());
    expect(replay.needsAttention).toHaveLength(1);
    expect(await tabExists(env.api, tab.id)).toBe(true);
  });

  it('a pinned matching tab is not closed', async () => {
    const tab = env.api.fake.addTab({ url: URL_A, pinned: true });
    const b = await bookmarked();
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: b.id });
    const replay = await replayJournal(env.api, env.db, opts());
    expect(replay).toMatchObject({ completedUnproven: 1, retried: 0 });
    expect(await tabExists(env.api, tab.id)).toBe(true);
  });

  it('the same tab id now on a different URL is left open', async () => {
    const tab = env.api.fake.addTab({ url: URL_B });
    const b = await bookmarked(URL_A);
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: b.id });
    const replay = await replayJournal(env.api, env.db, opts());
    expect(replay).toMatchObject({ completedUnproven: 1, retried: 0 });
    expect(await tabExists(env.api, tab.id)).toBe(true);
  });

  it('a bookmark id that points at a different URL: no close, needs attention', async () => {
    const tab = env.api.fake.addTab({ url: URL_A });
    const wrong = await bookmarked(URL_B);
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: wrong.id });
    const replay = await replayJournal(env.api, env.db, opts());
    expect(replay.needsAttention).toHaveLength(1);
    expect(replay.retried).toBe(0);
    expect(await tabExists(env.api, tab.id)).toBe(true);
  });

  it('a transient bookmarks.get failure keeps the row retryable and closes nothing', async () => {
    const tab = env.api.fake.addTab({ active: false, url: URL_A });
    const b = await bookmarked();
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: b.id });
    env.api.fake.failNext('bookmarks.get', 'Service unavailable');
    const first = await replayJournal(env.api, env.db, opts());
    expect(first).toMatchObject({ stillFailing: 1, retried: 0, needsAttention: [] });
    expect(await tabExists(env.api, tab.id)).toBe(true);
    expect(await env.db.pendingClose.toArray()).toEqual([
      expect.objectContaining({ status: 'bookmarked', attempts: 1 }),
    ]);
    // The next replay succeeds.
    expect((await replayJournal(env.api, env.db, opts())).retried).toBe(1);
  });

  it("a bookmark that is definitely missing ('Can't find bookmark') needs attention", async () => {
    const tab = env.api.fake.addTab({ active: false, url: URL_A });
    await ensureTaggedFolder(env.api, env.db);
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: '55555' });
    const replay = await replayJournal(env.api, env.db, opts());
    expect(replay.needsAttention).toHaveLength(1);
    expect(replay.stillFailing).toBe(0);
    expect(await tabExists(env.api, tab.id)).toBe(true);
  });

  it('gives up after 5 failed attempts: the row is surfaced and the tab stays open', async () => {
    const tab = env.api.fake.addTab({ active: false, url: URL_A });
    const b = await bookmarked();
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: b.id });
    for (let i = 0; i < 6; i += 1) {
      env.api.fake.failNext('tabs.remove', 'cannot close');
      await replayJournal(env.api, env.db, opts());
    }
    const needs = await listNeedsAttention(env.db);
    expect(needs).toHaveLength(1);
    expect(needs[0]).toMatchObject({ status: 'failed', attempts: 5 });
    expect(await tabExists(env.api, tab.id)).toBe(true);
    // 5 real attempts; the 6th replay did not even try.
    expect(env.api.fake.log.filter((e) => e.op === 'tabs.remove')).toHaveLength(5);
  });

  it('a row older than 2 minutes is not retried: tab left open, row finished', async () => {
    const tab = env.api.fake.addTab({ active: false, url: URL_A });
    const b = await bookmarked();
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: b.id, createdAt: 1_000 });
    const replay = await replayJournal(env.api, env.db, {
      ...opts(),
      now: () => 1_000 + 2 * 60_000,
    });
    expect(replay).toMatchObject({ completedUnproven: 1, retried: 0 });
    expect(await tabExists(env.api, tab.id)).toBe(true);
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('an active tab is not closed by a retry', async () => {
    const tab = env.api.fake.addTab({ active: true, url: URL_A });
    const b = await bookmarked();
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: b.id });
    const replay = await replayJournal(env.api, env.db, opts());
    expect(replay).toMatchObject({ completedUnproven: 1, retried: 0 });
    expect(await tabExists(env.api, tab.id)).toBe(true);
  });

  it('a young row on an inactive tab is closed', async () => {
    const tab = env.api.fake.addTab({ active: false, url: URL_A });
    const b = await bookmarked();
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: b.id, createdAt: 1_000 });
    const replay = await replayJournal(env.api, env.db, { ...opts(), now: () => 1_000 + 119_000 });
    expect(replay.retried).toBe(1);
  });

  it('re-reads the tab right before closing: a navigation during replay leaves it open', async () => {
    const tab = env.api.fake.addTab({ url: URL_A });
    const b = await bookmarked();
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: b.id });
    env.api.fake.beforeCall('bookmarks.get', async () => {
      await env.api.tabs.update(tab.id, { url: URL_B });
      env.api.fake.completeLoad(tab.id);
    });
    const replay = await replayJournal(env.api, env.db, opts());
    expect(replay).toMatchObject({ completedUnproven: 1, retried: 0 });
    expect(await tabExists(env.api, tab.id)).toBe(true);
  });
});

describe('a group Shelf record covers its tabs (no per-tab undo row)', () => {
  /** A group record and its one log entry that already claim `bookmarkId`. */
  async function coverWithGroup(bookmarkId: string, url = URL_A) {
    await env.db.stashedGroups.put({
      id: 'group-1',
      title: 'Research',
      color: 'blue',
      pageKeys: [url],
      stashedAt: 1,
      shelf: {
        sessionId: 's',
        windowId: 1,
        folderId: 'folder-1',
        tabs: [{ url, title: 'A', index: 0, bookmarkId }],
      },
    });
    await env.db.shelfLog.put({
      id: 'group|group-1',
      sessionId: 's',
      url,
      title: 'Research',
      bookmarkId: 'folder-1',
      windowId: 1,
      index: 0,
      shelvedAt: 1,
      groupStashId: 'group-1',
      tabCount: 1,
    });
  }

  async function bookmarked(url = URL_A) {
    const folderId = await ensureTaggedFolder(env.api, env.db);
    return env.api.bookmarks.create({ parentId: folderId, title: 't', url });
  }

  it('a shelf row a group record covers is closed without a second undo row', async () => {
    const tab = env.api.fake.addTab({ active: false, url: URL_A });
    const b = await bookmarked();
    await coverWithGroup(b.id);
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: b.id, reason: 'shelf' });

    const replay = await replayJournal(env.api, env.db, opts());

    expect(replay).toMatchObject({ retried: 1, completed: 0 });
    expect(await tabExists(env.api, tab.id)).toBe(false);
    // The group's single log entry is all the undo list needs.
    const log = await env.db.shelfLog.toArray();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ id: 'group|group-1', groupStashId: 'group-1' });
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('an old-session shelf row a group record covers leaves no per-tab interrupted entry', async () => {
    const tab = env.api.fake.addTab({ url: URL_A });
    const b = await bookmarked();
    await coverWithGroup(b.id);
    await makeRow({
      url: URL_A,
      tabId: tab.id,
      bookmarkId: b.id,
      reason: 'shelf',
      sessionId: 'previous-session',
    });

    const replay = await replayJournal(env.api, env.db, opts());

    expect(replay).toMatchObject({ completedUnproven: 1 });
    expect(await tabExists(env.api, tab.id)).toBe(true);
    expect(await env.db.shelfLog.count()).toBe(1); // still only the group entry
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('a shelf row no group record covers still gets its own undo row', async () => {
    const tab = env.api.fake.addTab({ active: false, url: URL_A });
    const b = await bookmarked();
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: b.id, reason: 'shelf' });

    const replay = await replayJournal(env.api, env.db, opts());

    expect(replay.retried).toBe(1);
    const log = await env.db.shelfLog.toArray();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ bookmarkId: b.id });
    expect(log[0]?.interrupted).toBeUndefined();
    expect(log[0]?.id).not.toMatch(/^group\|/);
  });

  it('a non-shelf row is never swallowed by a group record', async () => {
    const tab = env.api.fake.addTab({ active: false, url: URL_A });
    const b = await bookmarked();
    await coverWithGroup(b.id);
    await makeRow({ url: URL_A, tabId: tab.id, bookmarkId: b.id, reason: 'stash' });

    const replay = await replayJournal(env.api, env.db, opts());

    expect(replay.retried).toBe(1);
    expect(await tabExists(env.api, tab.id)).toBe(false);
    expect(await env.db.shelfLog.count()).toBe(1);
    expect(await env.db.pendingClose.count()).toBe(0);
  });
});

describe('the session id', () => {
  it('is generated once and stored in storage.session, so it survives worker restarts', async () => {
    const a = await getOrCreateSessionId(env.api);
    const b = await getOrCreateSessionId(env.api);
    expect(a).toBe(b);
    expect((await env.api.storage.session.get('taggedSessionId')).taggedSessionId).toBe(a);
    expect(await env.api.storage.local.get('taggedSessionId')).toEqual({});
  });
});

describe('the Tagged folder', () => {
  it('is recreated, and the new id stored, when the user deleted it', async () => {
    const first = env.api.fake.addTab({ url: URL_A });
    await stashTabs(env.api, env.db, [first], opts());
    const oldId = await ensureTaggedFolder(env.api, env.db);
    await env.api.bookmarks.removeTree(oldId);

    const second = env.api.fake.addTab({ url: URL_B });
    const result = await stashTabs(env.api, env.db, [second], opts());

    expect(result.stashed).toBe(1);
    const newId = (await env.db.meta.get('taggedFolderId'))?.value;
    expect(newId).toBeTypeOf('string');
    expect(newId).not.toBe(oldId);
    expect(await env.api.bookmarks.get(newId as string)).toMatchObject({
      title: 'Tagged',
      parentId: OTHER_BOOKMARKS,
    });
    expect((await taggedFolderChildren(env)).map((n) => n.url)).toEqual([URL_B]);
  });

  it('follows a renamed folder by id instead of making a second one', async () => {
    const id = await ensureTaggedFolder(env.api, env.db);
    await env.api.bookmarks.update(id, { title: 'My stash' });
    await stashTabs(env.api, env.db, [env.api.fake.addTab({ url: URL_A })], opts());
    const folders = (await env.api.bookmarks.getChildren(OTHER_BOOKMARKS)).filter((n) => !n.url);
    expect(folders.map((f) => f.title)).toEqual(['My stash']);
    expect(await env.api.bookmarks.getChildren(id)).toHaveLength(1);
  });

  it('adopts an existing "Tagged" folder when the stored id is lost, instead of duplicating it', async () => {
    const existing = await env.api.bookmarks.create({ parentId: OTHER_BOOKMARKS, title: 'Tagged' });
    const id = await ensureTaggedFolder(env.api, env.db);
    expect(id).toBe(existing.id);
    expect(await env.api.bookmarks.getChildren(OTHER_BOOKMARKS)).toHaveLength(1);
  });
});

describe('what gets stashed', () => {
  it('stash window skips pinned tabs, leaves private ones open, and counts everything', async () => {
    const win = env.api.fake.addWindow(); // starts with a new-tab page (chrome://newtab/)
    const w = win.id;
    const pinned = env.api.fake.addTab({
      windowId: w,
      url: 'https://pinned.example/',
      pinned: true,
    });
    const secret = env.api.fake.addTab({ windowId: w, url: 'https://bank.example/account' });
    const a = env.api.fake.addTab({ windowId: w, url: URL_A, title: 'A' });
    const b = env.api.fake.addTab({ windowId: w, url: URL_B, title: 'B' });
    const ext = env.api.fake.addTab({ windowId: w, url: 'chrome://extensions' });
    // A tab in the first window, which must not be touched by stashing `w`.
    const elsewhere = env.api.fake.addTab({ windowId: 1, url: 'https://elsewhere.example/' });

    const result = await stashWindow(env.api, env.db, w, {
      ...opts(),
      isPrivate: (url) => new URL(url).hostname === 'bank.example',
    });

    // The window's new-tab page and chrome://extensions are unsupported.
    expect(result).toMatchObject({
      stashed: 2,
      skippedPinned: 1,
      leftPrivate: 1,
      skippedUnsupported: 2,
      failed: 0,
      alreadyClosed: 0,
    });
    expect(await tabExists(env.api, pinned.id)).toBe(true);
    expect(await tabExists(env.api, secret.id)).toBe(true);
    expect(await tabExists(env.api, ext.id)).toBe(true);
    expect(await tabExists(env.api, a.id)).toBe(false);
    expect(await tabExists(env.api, b.id)).toBe(false);
    expect(await tabExists(env.api, elsewhere.id)).toBe(true);
    expect((await taggedFolderChildren(env)).map((n) => n.url).sort()).toEqual([URL_A, URL_B]);
    // Private and pinned tabs never even got a journal row.
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it.each([
    ['chrome://extensions'],
    ['chrome://newtab/'],
    ['about:blank'],
    ['chrome-extension://abcdefghijklmnop/page.html'],
    ['file:///Users/me/notes.html'],
    ['view-source:https://example.com/'],
  ])('leaves %s open and counts it as not stashable', async (url) => {
    const tab = env.api.fake.addTab({ url });
    const result = await stashTabs(env.api, env.db, [tab], opts());
    expect(result).toMatchObject({ stashed: 0, skippedUnsupported: 1, failed: 0 });
    expect(await tabExists(env.api, tab.id)).toBe(true);
    expect(await taggedFolderChildren(env)).toHaveLength(0);
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('a pinned tab is stashed when asked for explicitly (skipPinned is for window stashes)', async () => {
    const tab = env.api.fake.addTab({ url: URL_A, pinned: true });
    expect((await stashTabs(env.api, env.db, [tab], opts())).stashed).toBe(1);
  });

  it('stashes what the tab is now, not what the caller saw (it navigated since)', async () => {
    const tab = env.api.fake.addTab({ url: URL_A });
    await env.api.tabs.update(tab.id, { url: URL_B });
    env.api.fake.completeLoad(tab.id);
    await stashTabs(env.api, env.db, [tab], opts());
    expect((await taggedFolderChildren(env)).map((n) => n.url)).toEqual([URL_B]);
  });

  it('uses the URL as the title when the tab has none', async () => {
    const tab = env.api.fake.addTab({ url: URL_A, title: '   ' });
    await stashTabs(env.api, env.db, [tab], opts());
    expect((await taggedFolderChildren(env))[0]?.title).toBe(URL_A);
  });
});

describe('duplicate normalised URLs', () => {
  it('two tabs with the same normalised URL in one window share one bookmark and each get a journal row', async () => {
    // "/a" and "/a/" normalise to the same key.
    const t1 = env.api.fake.addTab({ active: false, url: 'https://example.com/a' });
    const t2 = env.api.fake.addTab({ active: false, url: 'https://example.com/a/' });
    env.api.fake.failNext('tabs.remove'); // t1's close fails ...
    env.api.fake.failNext('tabs.remove'); // ... and so does t2's, so both rows coexist

    await stashTabs(env.api, env.db, [t1, t2], opts());

    const rows = await env.db.pendingClose.toArray();
    const session = await getOrCreateSessionId(env.api);
    expect(rows.map((r) => r.key).sort()).toEqual(
      [`${session}|${t1.id}`, `${session}|${t2.id}`].sort()
    );
    expect(rows[0]?.bookmarkId).toBe(rows[1]?.bookmarkId);
    expect(await taggedFolderChildren(env)).toHaveLength(1);

    const replay = await replayJournal(env.api, env.db, opts());
    expect(replay.retried).toBe(2); // each row closed a different tab
    expect(await tabExists(env.api, t1.id)).toBe(false);
    expect(await tabExists(env.api, t2.id)).toBe(false);
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('stashes both duplicates normally: one bookmark, two tabs closed', async () => {
    const t1 = env.api.fake.addTab({ url: URL_A });
    const t2 = env.api.fake.addTab({ url: URL_A });
    const result = await stashTabs(env.api, env.db, [t1, t2], opts());
    expect(result).toMatchObject({ stashed: 2, alreadySaved: 1 }); // the second reuses the bookmark
    expect(await taggedFolderChildren(env)).toHaveLength(1);
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('strict matching: hash routes and query strings are different pages, so different bookmarks', async () => {
    const tabs = [
      env.api.fake.addTab({ url: 'https://app.example/#/inbox' }),
      env.api.fake.addTab({ url: 'https://app.example/#/sent' }),
      env.api.fake.addTab({ url: 'https://app.example/list?page=1' }),
      env.api.fake.addTab({ url: 'https://app.example/list?page=2' }),
    ];
    const result = await stashTabs(env.api, env.db, tabs, opts());
    expect(result.stashed).toBe(4);
    expect(await taggedFolderChildren(env)).toHaveLength(4);
  });

  it('the same URL in two windows gets distinct journal rows (the tab is the identity)', async () => {
    const w2 = env.api.fake.addWindow();
    const t1 = env.api.fake.addTab({ windowId: 1, url: URL_A });
    const t2 = env.api.fake.addTab({ windowId: w2.id, url: URL_A });
    env.api.fake.failNext('tabs.remove');
    env.api.fake.failNext('tabs.remove');
    await stashTabs(env.api, env.db, [t1, t2], opts());
    expect((await env.db.pendingClose.toArray()).map((r) => r.tabId).sort()).toEqual(
      [t1.id, t2.id].sort()
    );
  });
});

describe('concurrent stashes', () => {
  it('overlapping calls serialise: one bookmark per URL, each tab closed exactly once, one folder', async () => {
    const [a, b, c] = [
      env.api.fake.addTab({ url: URL_A }),
      env.api.fake.addTab({ url: URL_B }),
      env.api.fake.addTab({ url: 'https://example.com/c' }),
    ];
    env.api.fake.clearLog();

    const [r1, r2] = await Promise.all([
      stashTabs(env.api, env.db, [a, b], opts()),
      stashTabs(env.api, env.db, [b, c], opts()),
    ]);

    expect(r1.stashed + r2.stashed).toBe(3);
    expect(r1).toMatchObject({ stashed: 2, alreadyClosed: 0 });
    expect(r2).toMatchObject({ stashed: 1, alreadyClosed: 1 }); // b was already closed by the first
    expect(r1.failed + r2.failed).toBe(0);
    expect(await taggedFolderChildren(env)).toHaveLength(3);
    const folders = (await env.api.bookmarks.getChildren(OTHER_BOOKMARKS)).filter(
      (n) => n.title === 'Tagged'
    );
    expect(folders).toHaveLength(1);
    expect(
      env.api.fake.log.filter((e) => e.op === 'tabs.remove' && e.outcome === 'ok')
    ).toHaveLength(3);
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('the same tab stashed concurrently twice yields one bookmark and no failure', async () => {
    const tab = env.api.fake.addTab({ url: URL_A });
    const results = await Promise.all([
      stashTabs(env.api, env.db, [tab], opts()),
      stashTabs(env.api, env.db, [tab], opts()),
    ]);
    expect(results.map((r) => r.stashed).sort()).toEqual([0, 1]);
    expect(results.map((r) => r.alreadyClosed).sort()).toEqual([0, 1]);
    expect(await taggedFolderChildren(env)).toHaveLength(1);
  });

  it('a replay racing a stash does not interleave with it', async () => {
    await ensureTaggedFolder(env.api, env.db);
    const tab = env.api.fake.addTab({ url: URL_A });
    const [stash, replay] = await Promise.all([
      stashTabs(env.api, env.db, [tab], opts()),
      replayJournal(env.api, env.db, opts()),
    ]);
    expect(stash.stashed).toBe(1);
    expect(replay).toMatchObject({ completed: 0, retried: 0, needsAttention: [] });
  });
});

describe('a stale failed row', () => {
  it('is cleared once the same page is stashed successfully', async () => {
    await ensureTaggedFolder(env.api, env.db);
    const tab = env.api.fake.addTab({ url: URL_A });
    env.api.fake.failNext('bookmarks.create');
    await stashTabs(env.api, env.db, [tab], opts());
    expect(await env.db.pendingClose.count()).toBe(1);

    expect((await stashTabs(env.api, env.db, [tab], opts())).stashed).toBe(1);
    expect(await env.db.pendingClose.count()).toBe(0);
  });
});

describe('re-read before every close', () => {
  async function stashWhileNavigating(navigate: (tabId: number) => Promise<void>) {
    await ensureTaggedFolder(env.api, env.db);
    const tab = env.api.fake.addTab({ url: URL_A });
    // bookmarks.get calls: [0] the Tagged-folder check, [1] the verify step. Navigate then.
    env.api.fake.beforeCall('bookmarks.get', () => navigate(tab.id), { skip: 1 });
    const result = await stashTabs(env.api, env.db, [tab], opts());
    return { tab, result };
  }

  it('a tab that navigated after the bookmark was written is left open, and the row is dropped', async () => {
    const { tab, result } = await stashWhileNavigating(async (id) => {
      await env.api.tabs.update(id, { url: URL_B });
      env.api.fake.completeLoad(id);
    });
    expect(result).toMatchObject({ stashed: 0, failed: 1 });
    expect(result.failures[0]?.reason).toBe('navigated');
    expect(await tabExists(env.api, tab.id)).toBe(true);
    expect(env.api.fake.ops()).not.toContain('tabs.remove');
    expect(await env.db.pendingClose.count()).toBe(0);
    expect(await taggedFolderChildren(env)).toHaveLength(1); // the bookmark is harmless and stays
  });

  it('a tab still loading a different pendingUrl counts as navigated', async () => {
    const { tab, result } = await stashWhileNavigating(async (id) => {
      await env.api.tabs.update(id, { url: URL_B }); // no completeLoad: url is still A, pendingUrl is B
    });
    expect(result.failures[0]?.reason).toBe('navigated');
    expect(await tabExists(env.api, tab.id)).toBe(true);
  });

  it('a tab pinned after the bookmark was written is left open', async () => {
    const { tab, result } = await stashWhileNavigating(async (id) => {
      await env.api.tabs.update(id, { pinned: true });
    });
    expect(result.failures[0]?.reason).toBe('navigated');
    expect(await tabExists(env.api, tab.id)).toBe(true);
  });

  it('a tab the user closed meanwhile counts as already closed, and the row is dropped', async () => {
    const { result } = await stashWhileNavigating(async (id) => {
      await env.api.tabs.remove(id);
    });
    expect(result).toMatchObject({ stashed: 0, alreadyClosed: 1, failed: 0 });
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('a tab reloading the same URL is still closed', async () => {
    const { tab, result } = await stashWhileNavigating(async (id) => {
      await env.api.tabs.update(id, { url: URL_A });
    });
    expect(result.stashed).toBe(1);
    expect(await tabExists(env.api, tab.id)).toBe(false);
  });
});

describe('locking across contexts', () => {
  it('two db handles on the same IndexedDB stash the same URL: one bookmark, each tab closed once', async () => {
    const dbA = env.openDb();
    const dbB = env.openDb();
    const t1 = env.api.fake.addTab({ url: URL_A });
    const t2 = env.api.fake.addTab({ url: URL_A });
    env.api.fake.clearLog();

    const [r1, r2] = await Promise.all([
      stashTabs(env.api, dbA, [t1], opts()),
      stashTabs(env.api, dbB, [t2], opts()),
    ]);

    expect(r1.stashed + r2.stashed).toBe(2);
    expect(r1.alreadySaved + r2.alreadySaved).toBe(1);
    expect(await taggedFolderChildren(env)).toHaveLength(1);
    const folders = (await env.api.bookmarks.getChildren(OTHER_BOOKMARKS)).filter(
      (n) => n.title === 'Tagged'
    );
    expect(folders).toHaveLength(1);
    expect(
      env.api.fake.log.filter((e) => e.op === 'tabs.remove' && e.outcome === 'ok')
    ).toHaveLength(2);
    expect(await dbA.pendingClose.count()).toBe(0);
  });

  it('a rejected job releases the lock: the next job still runs', async () => {
    const locks = createInMemoryLockManager();
    const ran: string[] = [];
    const first = locks.request('x', async () => {
      ran.push('first');
      throw new Error('boom');
    });
    const second = locks.request('x', async () => {
      ran.push('second');
      return 'ok';
    });
    await expect(first).rejects.toThrow('boom');
    await expect(second).resolves.toBe('ok');
    expect(ran).toEqual(['first', 'second']);
  });

  it('jobs for one name run one at a time, in order', async () => {
    const locks = createInMemoryLockManager();
    const events: string[] = [];
    const job = (name: string) => async () => {
      events.push(`start ${name}`);
      await new Promise((r) => setTimeout(r, 5));
      events.push(`end ${name}`);
    };
    await Promise.all([locks.request('x', job('a')), locks.request('x', job('b'))]);
    expect(events).toEqual(['start a', 'end a', 'start b', 'end b']);
  });
});

describe('folder adoption', () => {
  it('does not adopt an unrelated user folder called Tagged that holds subfolders', async () => {
    const userFolder = await env.api.bookmarks.create({
      parentId: OTHER_BOOKMARKS,
      title: 'Tagged',
    });
    await env.api.bookmarks.create({ parentId: userFolder.id, title: 'Projects' }); // a subfolder
    const id = await ensureTaggedFolder(env.api, env.db);
    expect(id).not.toBe(userFolder.id);
    expect(await env.api.bookmarks.get(id)).toMatchObject({
      title: 'Tagged',
      parentId: OTHER_BOOKMARKS,
    });
    expect(await env.api.bookmarks.getChildren(userFolder.id)).toHaveLength(1);
  });

  it('adopts an empty Tagged folder, and one holding only bookmarks and a Shelf subfolder', async () => {
    const f = await env.api.bookmarks.create({ parentId: OTHER_BOOKMARKS, title: 'Tagged' });
    await env.api.bookmarks.create({ parentId: f.id, title: 'x', url: URL_A });
    await env.api.bookmarks.create({ parentId: f.id, title: 'Shelf' });
    expect(await ensureTaggedFolder(env.api, env.db)).toBe(f.id);
  });

  it('never adopts a folder with some other name', async () => {
    const other = await env.api.bookmarks.create({
      parentId: OTHER_BOOKMARKS,
      title: 'Reading list',
    });
    const id = await ensureTaggedFolder(env.api, env.db);
    expect(id).not.toBe(other.id);
    expect((await env.api.bookmarks.get(id)).title).toBe('Tagged');
  });

  it('only adopts under Other bookmarks, not from elsewhere', async () => {
    await env.api.bookmarks.create({ parentId: '1', title: 'Tagged' }); // Bookmarks bar
    const id = await ensureTaggedFolder(env.api, env.db);
    expect((await env.api.bookmarks.get(id)).parentId).toBe(OTHER_BOOKMARKS);
  });

  it('keeps using the stored id after the user moves and renames the folder', async () => {
    const id = await ensureTaggedFolder(env.api, env.db);
    await env.api.bookmarks.move(id, { parentId: '1' }); // to the Bookmarks bar
    await env.api.bookmarks.update(id, { title: 'My stash' });
    await stashTabs(env.api, env.db, [env.api.fake.addTab({ url: URL_A })], opts());
    expect(await env.api.bookmarks.getChildren(id)).toHaveLength(1);
    expect(await env.api.bookmarks.getChildren(OTHER_BOOKMARKS)).toHaveLength(0);
  });
});

describe('createLockManager', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('delegates to navigator.locks under the stash lock name', async () => {
    const request = vi.fn((_name: string, fn: () => Promise<unknown>) => fn());
    vi.stubGlobal('navigator', { locks: { request } });
    const result = await createLockManager().request(STASH_LOCK, async () => 'done');
    expect(result).toBe('done');
    expect(request).toHaveBeenCalledWith(STASH_LOCK, expect.any(Function));
  });

  it('falls back to an in-memory chain that serialises overlapping jobs when navigator.locks is absent', async () => {
    vi.stubGlobal('navigator', {});
    const locks = createLockManager();
    const events: string[] = [];
    const job = (n: string) => async () => {
      events.push(`start ${n}`);
      await new Promise((r) => setTimeout(r, 5));
      events.push(`end ${n}`);
    };
    await Promise.all([locks.request('x', job('a')), locks.request('x', job('b'))]);
    expect(events).toEqual(['start a', 'end a', 'start b', 'end b']);
  });
});

describe('stale failed rows', () => {
  const failedRow = (over: Partial<PendingClose>): PendingClose => ({
    key: 'old|1',
    sessionId: 'old',
    tabId: 1,
    normalisedUrl: 'https://example.com/a',
    url: URL_A,
    title: 't',
    reason: 'stash',
    status: 'failed',
    createdAt: 1,
    updatedAt: 1,
    ...over,
  });

  it('a failed row for another tab (same session) with the same URL is cleared by a successful stash', async () => {
    const session = await getOrCreateSessionId(env.api);
    await env.db.pendingClose.put(
      failedRow({ key: `${session}|9999`, sessionId: session, tabId: 9999 })
    );
    const tab = env.api.fake.addTab({ url: URL_A });
    expect((await stashTabs(env.api, env.db, [tab], opts())).stashed).toBe(1);
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('a failed row from an old session with the same URL is cleared too, but other URLs are kept', async () => {
    await env.db.pendingClose.put(failedRow({}));
    await env.db.pendingClose.put(
      failedRow({ key: 'old|2', tabId: 2, normalisedUrl: 'https://example.com/b', url: URL_B })
    );
    const tab = env.api.fake.addTab({ url: URL_A });
    await stashTabs(env.api, env.db, [tab], opts());
    expect((await env.db.pendingClose.toArray()).map((r) => r.key)).toEqual(['old|2']);
  });
});

describe('session edge cases', () => {
  it('a storage.session read that rejects fails every tab fast: nothing closes, no row is written', async () => {
    const tabs = [env.api.fake.addTab({ url: URL_A }), env.api.fake.addTab({ url: URL_B })];
    env.api.fake.failNext('storage.session.get', 'session storage unavailable');
    const result = await stashTabs(env.api, env.db, tabs, opts());
    expect(result).toMatchObject({ stashed: 0, failed: 2 });
    for (const t of tabs) expect(await tabExists(env.api, t.id)).toBe(true);
    expect(await env.db.pendingClose.count()).toBe(0);
    expect(env.api.fake.ops()).not.toContain('tabs.remove');
  });

  it('an empty session store at the first stash gets an id, which is persisted', async () => {
    expect(await env.api.storage.session.get('taggedSessionId')).toEqual({});
    const tab = env.api.fake.addTab({ url: URL_A });
    env.api.fake.failNext('tabs.remove');
    await stashTabs(env.api, env.db, [tab], opts());
    const id = (await env.api.storage.session.get('taggedSessionId')).taggedSessionId;
    expect(id).toBeTypeOf('string');
    expect((await env.db.pendingClose.toArray())[0]?.sessionId).toBe(id);
  });

  it('storage.session cleared mid-session: a new id, and old rows finish unproven with tabs left open', async () => {
    await ensureTaggedFolder(env.api, env.db);
    const tab = env.api.fake.addTab({ active: false, url: URL_A });
    env.api.fake.failNext('tabs.remove');
    await stashTabs(env.api, env.db, [tab], opts());
    const before = await getOrCreateSessionId(env.api);

    await env.api.storage.session.remove('taggedSessionId');
    const replay = await replayJournal(env.api, env.db, opts());

    expect(await getOrCreateSessionId(env.api)).not.toBe(before);
    expect(replay).toMatchObject({ completedUnproven: 1, retried: 0 });
    expect(await tabExists(env.api, tab.id)).toBe(true);
    expect(await env.db.pendingClose.count()).toBe(0);
  });
});

describe('stashWindow shared-group safety (§7.11)', () => {
  it('leaves tabs in shared groups open without bookmarking while stashing non-shared and ungrouped tabs', async () => {
    const win = env.api.fake.addWindow();
    const w = win.id;
    const pinned = env.api.fake.addTab({
      windowId: w,
      url: 'https://pinned.example/',
      pinned: true,
    });
    const sharedA = env.api.fake.addTab({ windowId: w, url: 'https://shared.example/1' });
    const sharedB = env.api.fake.addTab({ windowId: w, url: 'https://shared.example/2' });
    env.api.fake.addGroup([sharedA.id, sharedB.id], {
      title: 'Shared group',
      color: 'blue',
      shared: true,
    });
    const ownGrouped = env.api.fake.addTab({ windowId: w, url: URL_A });
    env.api.fake.addGroup([ownGrouped.id], { title: 'My group', color: 'purple', shared: false });
    const ungrouped = env.api.fake.addTab({ windowId: w, url: URL_B });

    const result = await stashWindow(env.api, env.db, w, opts());

    expect(result).toMatchObject({
      stashed: 2,
      skippedPinned: 1,
      skippedShared: 2,
      failed: 0,
    });
    expect(await tabExists(env.api, pinned.id)).toBe(true);
    expect(await tabExists(env.api, sharedA.id)).toBe(true);
    expect(await tabExists(env.api, sharedB.id)).toBe(true);
    expect(await tabExists(env.api, ownGrouped.id)).toBe(false);
    expect(await tabExists(env.api, ungrouped.id)).toBe(false);
    expect((await taggedFolderChildren(env)).map((n) => n.url).sort()).toEqual([URL_A, URL_B]);
    expect(await env.db.pages.get(URL_A)).toMatchObject({ key: URL_A, url: URL_A });
    expect(await env.db.pages.get(URL_B)).toMatchObject({ key: URL_B, url: URL_B });
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('fails closed in stashWindow when tabGroups.query rejects so shared groups are never closed (Major #1)', async () => {
    const win = env.api.fake.addWindow();
    const sharedA = env.api.fake.addTab({ windowId: win.id, url: 'https://shared.example/1' });
    const sharedB = env.api.fake.addTab({ windowId: win.id, url: 'https://shared.example/2' });
    env.api.fake.addGroup([sharedA.id, sharedB.id], {
      title: 'Team Shared',
      color: 'blue',
      shared: true,
    });
    const normal = env.api.fake.addTab({ windowId: win.id, url: URL_A });
    env.api.fake.clearLog();
    env.api.fake.failNext('tabGroups.query', 'tabGroups unavailable');

    await expect(stashWindow(env.api, env.db, win.id, opts())).rejects.toThrow(
      'tabGroups unavailable'
    );
    expect(await tabExists(env.api, sharedA.id)).toBe(true);
    expect(await tabExists(env.api, sharedB.id)).toBe(true);
    expect(await tabExists(env.api, normal.id)).toBe(true);
    expect(await taggedFolderChildren(env)).toHaveLength(0);
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('guards direct stashTabs against shared groups and tabGroups.get failures (Minor #1)', async () => {
    const sharedTab = env.api.fake.addTab({ url: 'https://shared.example/direct' });
    env.api.fake.addGroup([sharedTab.id], { title: 'Team Shared', color: 'blue', shared: true });
    const ownTab = env.api.fake.addTab({ url: URL_A });
    env.api.fake.addGroup([ownTab.id], { title: 'Own', color: 'purple', shared: false });
    env.api.fake.clearLog();

    const skippedRes = await stashTabs(env.api, env.db, [sharedTab], opts());
    expect(skippedRes).toMatchObject({ stashed: 0, skippedShared: 1, failed: 0 });
    expect(await tabExists(env.api, sharedTab.id)).toBe(true);
    expect(await taggedFolderChildren(env)).toHaveLength(0);

    env.api.fake.failNext('tabGroups.get', 'tabGroups unavailable');
    const failedRes = await stashTabs(env.api, env.db, [ownTab], opts());
    expect(failedRes).toMatchObject({ stashed: 0, failed: 1 });
    expect(failedRes.failures[0]?.reason).toContain('tabGroups unavailable');
    expect(await tabExists(env.api, ownTab.id)).toBe(true);
    expect(await taggedFolderChildren(env)).toHaveLength(0);
  });
});
