import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemoryLockManager, STASH_LOCK } from '../../platform/locks';
import { indexOfOp, tabExists } from '../../test-support/env';
import { noSites } from '../../test-support/no-sites';
import { makeShelfEnv, type ShelfEnv } from '../../test-support/shelf-env';
import {
  DAY_MS,
  HOUR_MS,
  readShelfSettings,
  updateDeveloperSettings,
  updateShelfSettings,
} from '../settings';
import { replayJournal, stashTabs } from '../stash';
import { tagPage } from '../tags';
import { SEEN_LOCAL_KEY } from './activity';
import {
  SHELF_BATCH_LIMIT,
  saveActivity,
  shelfPreview,
  shelveOneTab,
  summariseSweep,
} from './index';
import { syncShelfAlarm } from './schedule';

let e: ShelfEnv;
beforeEach(async () => {
  e = makeShelfEnv();
  await e.enable();
});
afterEach(() => e.close());

const URL_A = 'https://example.com/a';
const URL_B = 'https://example.com/b';
const stale = 25 * HOUR_MS;

describe('the first sweep of a browser session (§7.16 rule 3)', () => {
  it('closes nothing, rebuilds state, and the next sweep shelves the tab', async () => {
    const t = e.idleTab(URL_A, 10 * DAY_MS);
    e.api.fake.clearLog();
    const first = await e.sweep();
    expect(first).toEqual({ status: 'grace', tabsSeen: 2, reason: 'startup' });
    expect(await tabExists(e.api, t.id)).toBe(true);
    expect(e.api.fake.ops()).not.toContain('tabs.remove');
    expect(e.api.fake.ops()).not.toContain('bookmarks.create');

    // The tab was first seen at the grace sweep, so it is not idle yet, whatever lastAccessed says.
    const second = await e.sweep();
    expect(second).toMatchObject({ status: 'ok', shelved: 0, due: 0 });
    e.clock.t += 24 * HOUR_MS + 1;
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 1 });
    expect(await tabExists(e.api, t.id)).toBe(false);
  });

  it('a worker restart in the same browser session is not a browser start', async () => {
    e.idleTab(URL_A, stale);
    await e.pastGrace();
    // A restarted worker has a fresh MRU tracker and the same storage.
    const second = makeShelfEnvLike(e);
    e.clock.t += HOUR_MS * 24;
    await e.keepAlive();
    expect(await second()).toMatchObject({ status: 'ok', shelved: 1 });
  });

  it('a browser restart makes the next sweep a grace sweep again, even for long-idle tabs', async () => {
    const t = e.idleTab(URL_A, stale);
    await e.pastGrace();
    await e.browserRestart();
    e.clock.t += 40 * HOUR_MS;
    expect((await e.sweep()).status).toBe('grace');
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('after a restart, first-seen is rebuilt best-effort by URL, so idle time carries over', async () => {
    const t = e.idleTab(URL_A, 1_000);
    await e.pastGrace(); // saved first-seen for URL_A: start
    e.clock.t += 20 * HOUR_MS;
    await e.sweep(); // persists again
    await e.browserRestart();
    e.clock.t += 5 * HOUR_MS; // 25h since first seen
    e.api.fake.setLastAccessed(t.id, 1);
    expect((await e.sweep()).status).toBe('grace');
    expect(await tabExists(e.api, t.id)).toBe(true);
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 1 });
  });

  it('a saved first-seen time in the future (the clock moved back) is ignored, not trusted', async () => {
    const t = e.idleTab(URL_A, 1_000);
    e.clock.t += 10 * DAY_MS;
    await e.sweep(); // saves first-seen = start + 10 days
    await e.browserRestart();
    e.clock.t -= 10 * DAY_MS; // the clock is back where it started
    e.api.fake.setLastAccessed(t.id, 1);
    expect((await e.sweep()).status).toBe('grace'); // first-seen becomes "now", not +10 days
    e.clock.t += 24 * HOUR_MS + 1;
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 1 });
  });

  it('a tab that is new after a restart (no saved URL) starts its idle time at the grace sweep', async () => {
    await e.pastGrace();
    await e.browserRestart();
    e.clock.t += 3 * DAY_MS;
    const t = e.idleTab('https://example.com/new', 10 * DAY_MS);
    expect((await e.sweep()).status).toBe('grace');
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 0 });
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('every sweep saves the activity state by URL to storage.local', async () => {
    e.idleTab(URL_A, 1_000);
    await e.sweep();
    const saved = (await e.api.storage.local.get('tagged.shelf.seen'))['tagged.shelf.seen'] as {
      entries: Record<string, number>;
    };
    expect(Object.keys(saved.entries)).toContain(URL_A);
    expect(saved.entries[URL_A]).toBe(e.clock.t);
  });
});

/** A second worker life: new tracker, same storage and database. */
function makeShelfEnvLike(base: ShelfEnv) {
  return () =>
    import('./index').then(async (m) => {
      const { createMruTracker } = await import('../mru');
      const mru = createMruTracker(base.api, { sites: noSites, now: base.deps.now });
      try {
        return await m.runShelfSweep({ ...base.deps, mru });
      } finally {
        mru.stop();
      }
    });
}

describe('what a sweep shelves', () => {
  beforeEach(async () => {
    await e.pastGrace();
  });

  it('bookmarks the idle untagged tab in Tagged > Shelf BEFORE closing it, and journals first', async () => {
    const t = e.idleTab(URL_A, 0, { title: 'Page A' });
    await e.seen();
    e.clock.t += 24 * HOUR_MS + 60_000;
    let journalRowAtCreate: unknown;
    e.api.fake.beforeCall(
      'bookmarks.create',
      async () => {
        journalRowAtCreate = await e.db.pendingClose.get(`${await sessionId(e)}|${t.id}`);
      },
      { skip: 2 }
    ); // Tagged and Shelf folders are created first
    e.api.fake.clearLog();

    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 1, failed: 0, leftOpen: 0 });
    expect(journalRowAtCreate).toMatchObject({ reason: 'shelf', status: 'pending', url: URL_A });

    const createIdx = indexOfOp(
      e.api,
      'bookmarks.create',
      (x) => (x.detail as { url?: string }).url === URL_A
    );
    const removeIdx = indexOfOp(e.api, 'tabs.remove');
    expect(createIdx).toBeGreaterThanOrEqual(0);
    expect(removeIdx).toBeGreaterThan(createIdx);
    // The verify read sits between them.
    expect(indexOfOp(e.api, 'bookmarks.get', () => true, createIdx)).toBeLessThan(removeIdx);

    const shelf = await e.shelfFolder();
    expect(shelf?.children).toMatchObject([{ title: 'Page A', url: URL_A }]);
    expect(await e.db.pendingClose.count()).toBe(0);
    expect(await tabExists(e.api, t.id)).toBe(false);

    const log = await e.db.shelfLog.toArray();
    expect(log).toMatchObject([
      { url: URL_A, title: 'Page A', bookmarkId: shelf?.children[0]?.id, shelvedAt: e.clock.t },
    ]);
    expect((await e.db.pages.get(URL_A))?.bookmarkId).toBe(shelf?.children[0]?.id);
  });

  it('keeps tags: a tagged page gets its bookmarkId and stays tagged', async () => {
    const t = e.idleTab(URL_A, 0, { title: 'Tagged page' });
    await tagPage(e.db, { url: URL_A, title: 'Tagged page' }, ['keepme'], { now: e.now });
    await e.seen();
    e.clock.t += 8 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ shelved: 1 });
    const page = await e.db.pages.get(URL_A);
    expect(page?.tagIds).toHaveLength(1);
    expect(page?.bookmarkId).toBeTruthy();
    expect(await tabExists(e.api, t.id)).toBe(false);
  });

  it('a tagged tab idle 3 days stays (tagged threshold 7d); with 3d tagged it shelves; never keeps it', async () => {
    const t = e.idleTab(URL_A, 0);
    await tagPage(e.db, { url: URL_A }, ['work'], { now: e.now });
    await e.seen();
    e.clock.t += 3 * DAY_MS + HOUR_MS;
    expect(await e.sweep()).toMatchObject({ shelved: 0, due: 0 });
    await e.enable({ taggedIdleMs: null });
    await e.seen();
    e.clock.t += 60 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ shelved: 0, due: 0 });
    await e.enable({ taggedIdleMs: 3 * DAY_MS });
    expect(await e.sweep()).toMatchObject({ shelved: 1 });
    expect(await tabExists(e.api, t.id)).toBe(false);
  });

  it('a page whose tag was deleted counts as untagged', async () => {
    const t = e.idleTab(URL_A, 0);
    await tagPage(e.db, { url: URL_A }, ['gone'], { now: e.now });
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ shelved: 0 });
    await e.db.tags.clear(); // the tag is deleted; the page still lists its id
    expect(await e.sweep()).toMatchObject({ shelved: 1 });
    expect(await tabExists(e.api, t.id)).toBe(false);
  });

  it('never closes pinned, audible, active, grouped, loading or incognito tabs, however idle', async () => {
    // `groups: never` is M2's behaviour: grouped tabs are exempt (unit and tab modes are in group-shelf.test.ts).
    await updateShelfSettings(e.api, { groups: 'never' });
    const pinned = e.idleTab('https://example.com/p', 0);
    await e.api.tabs.update(pinned.id, { pinned: true });
    const audible = e.idleTab('https://example.com/au', 0);
    e.api.fake.setAudible(audible.id, true);
    const active = e.api.fake.addTab({ url: 'https://example.com/ac', active: true });
    const g1 = e.idleTab('https://example.com/g1', 0);
    e.api.fake.addGroup([g1.id], { title: 'G' });
    const incog = e.idleTab('https://example.com/in', 0);
    e.api.fake.setIncognito(incog.id, true);
    const loading = e.api.fake.addTab({
      url: 'https://example.com/lo',
      active: false,
      loading: true,
    });
    const ordinary = e.idleTab('https://example.com/ok', 0);
    await e.seen();
    e.clock.t += 30 * DAY_MS;
    // After the clock jump `firstSeen` is old for all but brand-new tabs; set lastAccessed too.
    for (const x of [pinned, audible, active, g1, incog, ordinary])
      e.api.fake.setLastAccessed(x.id, 1);

    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 1 });
    for (const x of [pinned, audible, active, g1, incog, loading]) {
      expect(await tabExists(e.api, x.id), `tab ${x.id}`).toBe(true);
    }
    expect(await tabExists(e.api, ordinary.id)).toBe(false);
  });

  it("an unfocused window's active tab is exempt too", async () => {
    const w2 = e.api.fake.addWindow({ focused: false });
    const [onlyTab] = await e.api.tabs.query({ windowId: w2.id });
    await e.api.tabs.update((onlyTab as { id: number }).id, { url: URL_B });
    e.api.fake.completeLoad((onlyTab as { id: number }).id);
    await e.seen();
    e.clock.t += 30 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ shelved: 0 });
    expect(await tabExists(e.api, (onlyTab as { id: number }).id)).toBe(true);
  });

  it('a tab with a pending journal row is left alone', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    const sessionKey = `${await sessionId(e)}|${t.id}`;
    await e.db.pendingClose.put({
      key: sessionKey,
      sessionId: await sessionId(e),
      tabId: t.id,
      normalisedUrl: URL_A,
      url: URL_A,
      title: 'x',
      reason: 'stash',
      status: 'failed',
      createdAt: 1,
      updatedAt: 1,
    });
    expect(await e.sweep()).toMatchObject({ shelved: 0, due: 0 });
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('a recently activated tab (our MRU) is not idle even when lastAccessed is old', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    await e.api.tabs.update(t.id, { active: true }); // fires onActivated -> mru at = now
    await e.mru.activations();
    const other = e.api.fake.addTab({ url: URL_B, active: true }); // t is no longer active
    e.api.fake.setLastAccessed(t.id, 1);
    expect(await e.sweep()).toMatchObject({ shelved: 0, due: 0 });
    await e.seen();
    e.clock.t += 25 * HOUR_MS;
    e.api.fake.setLastAccessed(other.id, e.clock.t); // keep the foreground tab busy
    expect(await e.sweep()).toMatchObject({ shelved: 1 });
    expect(await tabExists(e.api, t.id)).toBe(false);
  });

  it('a tab used between the evaluation and the re-read is not even bookmarked', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.beforeCall(
      'tabs.get',
      async () => void (await e.api.tabs.update(t.id, { active: true }))
    );
    e.api.fake.clearLog();
    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 0, leftOpen: 1 });
    expect(e.api.fake.ops()).not.toContain('bookmarks.create');
    expect(await e.shelfFolder()).toBeUndefined();
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('a site made private between the evaluation and the re-read is not bookmarked or closed', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.sites.ready();
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.beforeCall('tabs.get', async () => {
      await e.sites.create({ pattern: new URL(URL_A).hostname, private: true });
    });
    e.api.fake.clearLog();
    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 0, leftOpen: 1 });
    expect(e.api.fake.ops()).not.toContain('bookmarks.create');
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('a tab that navigates between the evaluation and the re-read is judged by what it is now', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.beforeCall('tabs.get', async () => {
      await e.api.tabs.update(t.id, { url: 'chrome://extensions/' });
      e.api.fake.completeLoad(t.id);
    });
    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 0, leftOpen: 1 });
    expect(await e.shelfFolder()).toBeUndefined();
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('turning Shelf off partway through a sweep leaves the remaining due tabs open', async () => {
    const a = e.idleTab(URL_A, 0);
    const b = e.idleTab(URL_B, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.beforeCall('tabs.remove', async () => {
      await updateShelfSettings(e.api, { enabled: false });
    });
    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 1, stopped: 'Shelf was turned off' });
    const open = [await tabExists(e.api, a.id), await tabExists(e.api, b.id)];
    expect(open.filter(Boolean)).toHaveLength(1);
  });

  it('raising the idle time partway through a sweep stops it', async () => {
    e.idleTab(URL_A, 0);
    const b = e.idleTab(URL_B, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.beforeCall('tabs.remove', async () => {
      await updateShelfSettings(e.api, { untaggedIdleMs: 3 * DAY_MS });
    });
    const r = await e.sweep();
    expect(r).toMatchObject({ shelved: 1, stopped: 'Shelf settings changed' });
    expect((await e.api.tabs.query({})).some((x) => x.id === b.id)).toBe(true);
  });

  it('a page tagged partway through a sweep is not closed', async () => {
    const a = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 60_000;
    const b = e.idleTab(URL_B, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS; // a is due first, then b
    e.api.fake.beforeCall('tabs.remove', async () => {
      await tagPage(e.db, { url: URL_B }, ['keep'], { now: e.deps.now });
    });
    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 1, leftOpen: 1 });
    expect(await tabExists(e.api, a.id)).toBe(false);
    expect(await tabExists(e.api, b.id)).toBe(true);
  });

  it('the saved first-seen for a URL shared by two tabs is the later time', async () => {
    const t1 = e.idleTab(URL_A, 0);
    const t2 = e.api.fake.addTab({ url: URL_A, active: false });
    await saveActivity(
      e.api,
      'sess',
      [t1, t2],
      new Map([
        [t1.id, 5_000],
        [t2.id, 9_000],
      ]),
      () => false
    );
    const saved = (await e.api.storage.local.get(SEEN_LOCAL_KEY))[SEEN_LOCAL_KEY] as {
      entries: Record<string, number>;
    };
    expect(Object.values(saved.entries)).toEqual([9_000]);
    await saveActivity(
      e.api,
      'sess',
      [t2, t1],
      new Map([
        [t1.id, 9_000],
        [t2.id, 5_000],
      ]),
      () => false
    );
    const again = (await e.api.storage.local.get(SEEN_LOCAL_KEY))[SEEN_LOCAL_KEY] as {
      entries: Record<string, number>;
    };
    expect(Object.values(again.entries)).toEqual([9_000]);
  });

  it('a clock that went backwards shelves nothing', async () => {
    e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.clock.t -= 30 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 0, due: 0 });
  });

  it('is idempotent: a second sweep right after changes nothing', async () => {
    e.idleTab(URL_A, 0);
    e.idleTab(URL_B, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ shelved: 2 });
    const before = (await e.shelfFolder())?.children.map((c) => c.id);
    const logBefore = await e.db.shelfLog.count();
    e.api.fake.clearLog();
    expect(await e.sweep()).toMatchObject({ shelved: 0, due: 0 });
    expect(e.api.fake.ops()).not.toContain('bookmarks.create');
    expect(e.api.fake.ops()).not.toContain('tabs.remove');
    expect((await e.shelfFolder())?.children.map((c) => c.id)).toEqual(before);
    expect(await e.db.shelfLog.count()).toBe(logBefore);
  });

  it('shelves oldest-idle first and caps a sweep at 50 tabs; the next sweep takes the rest', async () => {
    const n = SHELF_BATCH_LIMIT + 5;
    const tabs = Array.from({ length: n }, (_, i) => e.idleTab(`https://example.com/p${i}`, 0));
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    // Tab i was last used i hours after the start, so tab 0 is the oldest.
    for (const [i, t] of tabs.entries()) {
      e.api.fake.setLastAccessed(t.id, e.clock.t - 2 * DAY_MS + i * 1000);
    }
    const r = await e.sweep();
    expect(r).toMatchObject({ shelved: SHELF_BATCH_LIMIT, due: n, capped: true });
    expect(await tabExists(e.api, (tabs[0] as { id: number }).id)).toBe(false);
    expect(await tabExists(e.api, (tabs[n - 1] as { id: number }).id)).toBe(true);
    expect(await e.sweep()).toMatchObject({ shelved: 5, capped: false });
  });
});

const sessionId = async (env: ShelfEnv) =>
  ((await env.api.storage.session.get('taggedSessionId')).taggedSessionId as string) ?? '';

describe('Shelf and the close journal', () => {
  beforeEach(async () => {
    await e.pastGrace();
  });

  it('a close that fails after the bookmark leaves a journal row; replay finishes it and logs it', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.failNext('tabs.remove', 'worker died');
    const r = await e.sweep();
    expect(r).toMatchObject({ shelved: 0, failed: 1 });
    expect(await tabExists(e.api, t.id)).toBe(true);
    const [row] = await e.db.pendingClose.toArray();
    expect(row).toMatchObject({ reason: 'shelf', status: 'bookmarked', windowId: t.windowId });
    expect(await e.db.shelfLog.count()).toBe(0);

    const replay = await replayJournal(e.api, e.db, { now: e.deps.now, locks: e.locks });
    expect(replay.retried).toBe(1);
    expect(await tabExists(e.api, t.id)).toBe(false);
    expect(await e.db.pendingClose.count()).toBe(0);
    expect(await e.db.shelfLog.toArray()).toMatchObject([
      { url: URL_A, bookmarkId: row?.bookmarkId },
    ]);
    expect((await e.db.pages.get(URL_A))?.bookmarkId).toBe(row?.bookmarkId);
    // Replaying again does not log it twice.
    await replayJournal(e.api, e.db, { now: e.deps.now, locks: e.locks });
    expect(await e.db.shelfLog.count()).toBe(1);
  });

  it('a shelf row from an older session finishes with the tab open and an "interrupted" entry that Undo skips', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.failNext('tabs.remove', 'worker died');
    await e.sweep();
    await e.browserRestart(); // a new session id: the row's tab id means nothing now
    const replay = await replayJournal(e.api, e.db, { now: e.deps.now, locks: e.locks });
    expect(replay.completedUnproven).toBe(1);
    expect(await tabExists(e.api, t.id)).toBe(true);
    expect(await e.db.pendingClose.count()).toBe(0);
    const [entry] = await e.db.shelfLog.toArray();
    expect(entry).toMatchObject({ url: URL_A, interrupted: true });
    expect(entry?.undoneAt).toEqual(expect.any(Number));
  });

  it('replay logs a shelf close whose tab already went away, once', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.failNext('tabs.remove', 'worker died');
    await e.sweep();
    await e.api.tabs.remove(t.id); // the user closed it meanwhile
    const replay = await replayJournal(e.api, e.db, { now: e.deps.now, locks: e.locks });
    expect(replay.completed).toBe(1);
    expect(await e.db.shelfLog.count()).toBe(1);
  });

  it('replay will not close a shelf tab that became audible or grouped, and does not log it', async () => {
    const a = e.idleTab(URL_A, 0);
    const b = e.idleTab(URL_B, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.failNext('tabs.remove', 'x');
    e.api.fake.failNext('tabs.remove', 'y');
    await e.sweep();
    e.api.fake.setAudible(a.id, true);
    e.api.fake.addGroup([b.id], { title: 'G' });
    const replay = await replayJournal(e.api, e.db, { now: e.deps.now, locks: e.locks });
    expect(replay.completedUnproven).toBe(2);
    expect(await tabExists(e.api, a.id)).toBe(true);
    expect(await tabExists(e.api, b.id)).toBe(true);
    expect(await e.db.shelfLog.count()).toBe(0);
  });

  it('a stale shelf row (older than the retry window) is finished without closing the tab', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.failNext('tabs.remove', 'x');
    await e.sweep();
    await e.seen();
    e.clock.t += 10 * 60_000;
    const replay = await replayJournal(e.api, e.db, { now: e.deps.now, locks: e.locks });
    expect(replay.completedUnproven).toBe(1);
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it.each([
    [
      'navigated',
      async (id: number) => {
        await e.api.tabs.update(id, { url: 'https://example.com/elsewhere' });
        e.api.fake.completeLoad(id);
      },
    ],
    ['pinned', async (id: number) => void (await e.api.tabs.update(id, { pinned: true }))],
    ['activated', async (id: number) => void (await e.api.tabs.update(id, { active: true }))],
    ['audible', async (id: number) => e.api.fake.setAudible(id, true)],
    ['grouped', async (id: number) => void e.api.fake.addGroup([id], { title: 'G' })],
  ])('a tab that %s between the bookmark and the close is left open', async (_name, change) => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    // The first bookmarks.get is the verify read: after the bookmark exists, before the close.
    e.api.fake.beforeCall('bookmarks.get', () => change(t.id));
    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 0 });
    expect(await tabExists(e.api, t.id)).toBe(true);
    expect(await e.db.shelfLog.count()).toBe(0);
  });
});

describe('Shelf folder handling and failures', () => {
  beforeEach(async () => {
    await e.pastGrace();
  });

  it('adopts an existing Tagged > Shelf folder instead of making a second one', async () => {
    const tagged = await e.api.bookmarks.create({ parentId: '2', title: 'Tagged' });
    const shelf = await e.api.bookmarks.create({ parentId: tagged.id, title: 'Shelf' });
    e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    await e.sweep();
    const children = await e.api.bookmarks.getChildren(tagged.id);
    expect(children.filter((c) => c.title === 'Shelf')).toHaveLength(1);
    expect((await e.api.bookmarks.getChildren(shelf.id)).map((c) => c.url)).toEqual([URL_A]);
  });

  it('repairs a deleted Shelf folder on the next sweep', async () => {
    e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    await e.sweep();
    const first = await e.shelfFolder();
    await e.api.bookmarks.removeTree(first?.id as string);
    const t2 = e.idleTab(URL_B, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ shelved: 1 });
    const second = await e.shelfFolder();
    expect(second?.id).not.toBe(first?.id);
    expect(second?.children.map((c) => c.url)).toEqual([URL_B]);
    expect(await tabExists(e.api, t2.id)).toBe(false);
  });

  it('repairs a deleted Tagged folder too', async () => {
    e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    await e.sweep();
    const tagged = (await e.api.bookmarks.getChildren('2')).find((n) => n.title === 'Tagged');
    await e.api.bookmarks.removeTree(tagged?.id as string);
    e.idleTab(URL_B, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ shelved: 1 });
    expect((await e.shelfFolder())?.children.map((c) => c.url)).toEqual([URL_B]);
  });

  it('follows a Shelf folder the user moved or renamed (by id)', async () => {
    e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    await e.sweep();
    const shelf = await e.shelfFolder();
    await e.api.bookmarks.update(shelf?.id as string, { title: 'Parked' });
    await e.api.bookmarks.move(shelf?.id as string, { parentId: '1' });
    e.idleTab(URL_B, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    await e.sweep();
    expect((await e.api.bookmarks.getChildren(shelf?.id as string)).map((c) => c.url)).toEqual([
      URL_A,
      URL_B,
    ]);
  });

  it('a second tab on an already shelved URL reuses its Shelf bookmark', async () => {
    e.idleTab(URL_A, 0);
    e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ shelved: 2 });
    expect((await e.shelfFolder())?.children).toHaveLength(1);
    expect(await e.db.shelfLog.count()).toBe(2);
  });

  it('a bookmark failure that is not about one tab stops the sweep and leaves everything open', async () => {
    const a = e.idleTab(URL_A, 0);
    const b = e.idleTab(URL_B, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    // The folder calls come first; fail the first bookmark for a page.
    e.api.fake.beforeCall('bookmarks.create', () => undefined, { skip: 0 });
    e.api.fake.failNext('bookmarks.create', 'quota', { skip: 2 });
    const r = await e.sweep();
    expect(r).toMatchObject({
      status: 'ok',
      shelved: 0,
      failed: 1,
      stopped: expect.stringContaining('quota'),
    });
    expect(await tabExists(e.api, a.id)).toBe(true);
    expect(await tabExists(e.api, b.id)).toBe(true);
  });

  it('a verify failure on one tab leaves that tab open and carries on with the next', async () => {
    const a = e.idleTab(URL_A, 0);
    const b = e.idleTab(URL_B, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.failNext('bookmarks.get', 'flaky', { skip: 0 });
    const r = await e.sweep();
    expect(r).toMatchObject({ shelved: 1, failed: 1 });
    expect(r.status === 'ok' && r.stopped).toBeFalsy();
    const open = [await tabExists(e.api, a.id), await tabExists(e.api, b.id)];
    expect(open.filter(Boolean)).toHaveLength(1);
  });

  it('when storage.sync cannot be read Shelf is off: nothing closes and nothing throws', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.failNext('storage.sync.get', 'sync unavailable');
    expect(await e.sweep()).toEqual({ status: 'disabled' });
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('disabled Shelf does nothing at all', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.enable({ enabled: false });
    e.clock.t += 2 * DAY_MS;
    e.api.fake.clearLog();
    expect(await e.sweep()).toEqual({ status: 'disabled' });
    expect(e.api.fake.ops()).not.toContain('tabs.query');
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('an unreadable activity store aborts the sweep as a failure and closes nothing', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.failNext('storage.local.get', 'disk');
    const r = await e.sweepRaw();
    expect(r.status).toBe('failed');
    expect(await tabExists(e.api, t.id)).toBe(true);
  });
});

describe('the lock', () => {
  beforeEach(async () => {
    await e.pastGrace();
  });

  it('two overlapping sweeps shelve a tab once and never interleave', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.clearLog();
    const [r1, r2] = await Promise.all([e.sweep(), e.sweep()]);
    const shelved = [r1, r2].map((r) => (r.status === 'ok' ? r.shelved : -1)).sort();
    expect(shelved).toEqual([0, 1]);
    expect(e.api.fake.ops().filter((o) => o === 'tabs.remove')).toHaveLength(1);
    expect((await e.shelfFolder())?.children).toHaveLength(1);
    expect(await e.db.shelfLog.count()).toBe(1);
    expect(await tabExists(e.api, t.id)).toBe(false);
  });

  it('a sweep during a stash waits for it; each tab ends up bookmarked and closed exactly once', async () => {
    const a = e.idleTab(URL_A, 0);
    const b = e.idleTab(URL_B, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.clearLog();
    const [stash, sweep] = await Promise.all([
      stashTabs(e.api, e.db, [a], { now: e.deps.now, locks: e.locks }),
      e.sweep(),
    ]);
    expect(stash.stashed).toBe(1);
    expect(sweep).toMatchObject({ status: 'ok' });
    expect(await tabExists(e.api, a.id)).toBe(false);
    expect(await tabExists(e.api, b.id)).toBe(false);
    // The stash ran to completion before the sweep touched anything.
    const ops = e.api.fake.log.filter((x) => x.outcome === 'ok').map((x) => x.op);
    const firstRemove = ops.indexOf('tabs.remove');
    const secondQuery = ops.indexOf('tabs.query');
    expect(secondQuery).toBeGreaterThan(firstRemove);
  });

  it('a sweep without the lock would overlap: the lock manager is what serialises (mutation anchor)', async () => {
    const order: string[] = [];
    const locks = createInMemoryLockManager();
    const a = locks.request('tagged-stash', async () => {
      order.push('a1');
      await Promise.resolve();
      order.push('a2');
    });
    const b = locks.request('tagged-stash', async () => void order.push('b'));
    await Promise.all([a, b]);
    expect(order).toEqual(['a1', 'a2', 'b']);
  });
});

describe('summariseSweep', () => {
  it('reads sensibly for each status', () => {
    expect(summariseSweep({ status: 'disabled' })).toMatch(/off/);
    expect(summariseSweep({ status: 'grace', tabsSeen: 3, reason: 'startup' })).toMatch(
      /next sweep/
    );
    expect(
      summariseSweep({
        status: 'ok',
        shelved: 3,
        undoIds: [],
        leftOpen: 1,
        failed: 2,
        failures: [],
        due: 9,
        capped: true,
      })
    ).toBe('Shelved 3 · 1 changed (left open) · 2 failed (left open) · more are due');
    expect(summariseSweep({ status: 'failed', error: 'x' })).toBe('Shelf failed: x');
  });
});

describe('after a long sleep or a clock jump', () => {
  beforeEach(async () => {
    await e.pastGrace();
  });

  it('a long gap since the last sweep is one grace sweep, then sweeps close as usual', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 3 * DAY_MS; // the laptop slept; no sweep ran in between
    expect(await e.sweepRaw()).toMatchObject({ status: 'grace', reason: 'sleep' });
    expect(await tabExists(e.api, t.id)).toBe(true);
    // The user had one interval to see the warning; the next ordinary sweep closes it.
    e.clock.t += 30 * 60_000;
    expect(await e.sweepRaw()).toMatchObject({ status: 'ok', shelved: 1 });
    expect(await tabExists(e.api, t.id)).toBe(false);
  });

  it('a clock that moved backwards is a grace sweep', async () => {
    e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t -= 60_000;
    expect(await e.sweepRaw()).toMatchObject({ status: 'grace', reason: 'clock' });
  });

  it('the normal cadence (one interval, or just under the limit) is not a grace sweep', async () => {
    e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 30 * 60_000;
    expect(await e.sweepRaw()).toMatchObject({ status: 'ok' });
    e.clock.t += 2 * HOUR_MS; // exactly the limit: still normal
    expect(await e.sweepRaw()).toMatchObject({ status: 'ok' });
    e.clock.t += 2 * HOUR_MS + 1;
    expect(await e.sweepRaw()).toMatchObject({ status: 'grace', reason: 'sleep' });
  });

  it('the limit follows the sweep interval: 3 intervals when that is longer than 2 hours', async () => {
    await updateShelfSettings(e.api, { sweepIntervalMin: 60 });
    e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 3 * HOUR_MS;
    expect(await e.sweepRaw()).toMatchObject({ status: 'ok' });
    e.clock.t += 3 * HOUR_MS + 1;
    expect(await e.sweepRaw()).toMatchObject({ status: 'grace', reason: 'sleep' });
  });
});

describe('shelveOneTab ("Shelve now" on one row)', () => {
  const one = (id: number) => shelveOneTab(e.deps, id);
  beforeEach(async () => {
    await e.pastGrace();
  });

  it('shelves a tab that is not idle yet through the same pipeline, with an undo entry', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.api.fake.clearLog();
    expect(await one(t.id)).toMatchObject({ status: 'shelved' });
    expect(await tabExists(e.api, t.id)).toBe(false);
    const ops = e.api.fake.ops();
    expect(ops.indexOf('bookmarks.create')).toBeLessThan(ops.indexOf('tabs.remove'));
    expect((await e.shelfFolder())?.children.map((c) => c.url)).toEqual([URL_A]);
    expect(await e.db.shelfLog.count()).toBe(1);
    expect(await e.db.pendingClose.count()).toBe(0);
  });

  it('marks the panes of a split in Upcoming, so the view can say both go', async () => {
    const a = e.idleTab(URL_A, 0);
    const b = e.idleTab(URL_B, 0);
    e.idleTab('https://example.com/c', 0);
    e.api.fake.setSplitView([a.id, b.id]);
    await e.seen();
    e.clock.t += 23 * HOUR_MS + 30 * 60_000;
    await e.keepAlive();
    const { upcoming } = await shelfPreview(e.deps);
    expect(Object.fromEntries(upcoming.map((u) => [u.url, u.split]))).toEqual({
      [URL_A]: true,
      [URL_B]: true,
      'https://example.com/c': undefined,
    });
  });

  it('leaves exempt tabs open, and says why', async () => {
    const pinned = e.idleTab(URL_A, 0);
    await e.api.tabs.update(pinned.id, { pinned: true });
    const audible = e.idleTab(URL_B, 0);
    e.api.fake.setAudible(audible.id, true);
    const active = e.api.fake.addTab({ url: 'https://example.com/c', active: true });
    await e.seen();
    expect(await one(pinned.id)).toMatchObject({ status: 'kept', reason: 'it is pinned.' });
    expect(await one(audible.id)).toMatchObject({ status: 'kept', reason: 'it is playing sound.' });
    expect(await one(active.id)).toMatchObject({ status: 'kept' });
    expect(await e.db.shelfLog.count()).toBe(0);
    expect(await one(99_999)).toEqual({ status: 'not-found' });
  });

  it('leaves a tab with a pending close-journal row alone', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    const sessionId =
      ((await e.api.storage.session.get('taggedSessionId')).taggedSessionId as string) ?? '';
    await e.db.pendingClose.put({
      key: `${sessionId}|${t.id}`,
      sessionId,
      tabId: t.id,
      url: URL_A,
      normalisedUrl: URL_A,
      title: 't',
      status: 'pending',
      reason: 'stash',
      createdAt: e.clock.t,
    } as never);
    expect(await one(t.id)).toEqual({ status: 'kept', reason: 'it is already being closed.' });
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('does nothing while Shelf is off', async () => {
    const t = e.idleTab(URL_A, 0);
    await updateShelfSettings(e.api, { enabled: false });
    expect(await one(t.id)).toMatchObject({ status: 'kept' });
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('waits for whoever holds the stash lock before touching the tab', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    let release: () => void = () => undefined;
    const held = e.locks.request(
      STASH_LOCK,
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    const pending = one(t.id);
    await new Promise((r) => setTimeout(r, 25));
    expect(await tabExists(e.api, t.id)).toBe(true);
    release();
    await held;
    expect(await pending).toMatchObject({ status: 'shelved' });
    expect(await tabExists(e.api, t.id)).toBe(false);
  });

  it('takes the stash lock: it waits for a sweep and closes the tab once', async () => {
    const a = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    await e.keepAlive();
    e.api.fake.clearLog();
    const [r, sweep] = await Promise.all([one(a.id), e.sweep()]);
    const closed = (r.status === 'shelved' ? 1 : 0) + (sweep.status === 'ok' ? sweep.shelved : 0);
    expect(closed).toBe(1);
    expect(e.api.fake.ops().filter((o) => o === 'tabs.remove')).toHaveLength(1);
    expect(await e.db.shelfLog.count()).toBe(1);
  });
});

describe('re-enabling Shelf', () => {
  it('after a long time off is not mistaken for waking from sleep', async () => {
    await e.pastGrace();
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    await updateShelfSettings(e.api, { enabled: false });
    await syncShelfAlarm(e.api, (await readShelfSettings(e.api)).settings, e.deps.now);
    e.clock.t += 10 * DAY_MS;
    await updateShelfSettings(e.api, { enabled: true });
    await syncShelfAlarm(e.api, (await readShelfSettings(e.api)).settings, e.deps.now);
    const r = await e.sweepRaw();
    expect(r.status).toBe('ok'); // not 'grace' / 'sleep'
    expect(await tabExists(e.api, t.id)).toBe(false);
  });
});

describe('the snapshot before a sweep (M2-3)', () => {
  beforeEach(async () => {
    await e.pastGrace();
  });

  it('is taken before the first tab closes, and holds the tab that is about to go', async () => {
    e.idleTab(URL_A, 0, { title: 'Page A' });
    await e.seen();
    e.clock.t += 24 * HOUR_MS + 60_000;
    e.api.fake.clearLog();
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 1 });
    const read = indexOfOp(e.api, 'windows.getAll');
    expect(read).toBeGreaterThanOrEqual(0);
    expect(read).toBeLessThan(indexOfOp(e.api, 'tabs.remove'));
    const [snap] = await e.db.snapshots.toArray();
    expect(snap?.reason).toBe('before-shelf');
    expect(snap?.windows.flatMap((w) => w.tabs.map((t) => t.url))).toContain(URL_A);
  });

  it('is not taken when nothing is due', async () => {
    e.idleTab(URL_A, 0);
    await e.seen();
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 0, due: 0 });
    expect(await e.db.snapshots.count()).toBe(0);
  });

  it('a snapshot that cannot be written does NOT stop the sweep: the bookmark-first pipeline covers it', async () => {
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 24 * HOUR_MS + 60_000;
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(e.db.snapshots, 'put').mockRejectedValue(new Error('QuotaExceededError'));
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 1, failed: 0 });
    expect(await tabExists(e.api, t.id)).toBe(false);
    expect((await e.shelfFolder())?.children).toMatchObject([{ url: URL_A }]);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('no snapshot before the sweep'),
      'QuotaExceededError'
    );
    vi.restoreAllMocks();
  });
});

describe('one PR = one page on the Shelf read side (§7.17, review #1)', () => {
  const PR = 'https://github.com/ledger/ledger/pull/482';

  it('a stashed PR base keeps an open sub-page on the tagged tier, not the untagged one', async () => {
    await tagPage(e.db, { url: PR, title: 'Fix stash' }, ['keepme'], { now: e.now });
    const t = e.idleTab(`${PR}/files`, 10 * DAY_MS);
    await e.pastGrace();
    e.clock.t += 4 * DAY_MS; // past the untagged 24 h, well inside the tagged 7 d
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 0, due: 0 });
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('the preview carries the sub-page as tagged, with the base page’s tags', async () => {
    await tagPage(e.db, { url: PR, title: 'Fix stash' }, ['keepme'], { now: e.now });
    e.idleTab(`${PR}/commits`, 10 * DAY_MS);
    await e.pastGrace();
    e.clock.t += 7 * DAY_MS - HOUR_MS; // inside the tagged tier’s 2 h warning window
    const preview = await shelfPreview(e.deps);
    const row = preview.upcoming.find((u) => u.url === `${PR}/commits`);
    expect(row).toMatchObject({ tagged: true, tagNames: ['keepme'] });
  });

  it('the “Treat PR sub-pages as one page” toggle turns the read-side identity off', async () => {
    await updateDeveloperSettings(e.api, { subPagesAsOne: false });
    await tagPage(e.db, { url: PR, title: 'Fix stash' }, ['keepme'], { now: e.now });
    e.idleTab(`${PR}/files`, 10 * DAY_MS);
    await e.pastGrace();
    e.clock.t += 4 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 1 });
  });

  it('a switched-off provider loses the read-side identity too (§7.9)', async () => {
    await updateDeveloperSettings(e.api, { providers: { github: false } });
    await tagPage(e.db, { url: PR, title: 'Fix stash' }, ['keepme'], { now: e.now });
    e.idleTab(`${PR}/files`, 10 * DAY_MS);
    await e.pastGrace();
    e.clock.t += 4 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 1 });
  });

  it('the master switch turns it off as well', async () => {
    await updateDeveloperSettings(e.api, { enabled: false });
    await tagPage(e.db, { url: PR, title: 'Fix stash' }, ['keepme'], { now: e.now });
    e.idleTab(`${PR}/files`, 10 * DAY_MS);
    await e.pastGrace();
    e.clock.t += 4 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 1 });
  });

  it('an issue-stashed record keeps an open PR tab of the same number tagged (review R2)', async () => {
    // GitHub numbers issues and PRs in one space, so the engine collapses `/issues/482` and
    // `/pull/482`; the read side must answer for either form from either URL.
    const ISSUE = 'https://github.com/ledger/ledger/issues/482';
    await tagPage(e.db, { url: ISSUE, title: 'Ledger bug' }, ['keepme'], { now: e.now });
    const t = e.idleTab(PR, 10 * DAY_MS);
    await e.pastGrace();
    e.clock.t += 4 * DAY_MS; // past the untagged 24 h, well inside the tagged 7 d
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 0, due: 0 });
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('a PR-stashed record keeps an open issue tab of the same number tagged (review R2)', async () => {
    await tagPage(
      e.db,
      { url: 'https://github.com/ledger/ledger/pull/700', title: 'Fix' },
      ['keepme'],
      { now: e.now }
    );
    const t = e.idleTab('https://github.com/ledger/ledger/issues/700', 10 * DAY_MS);
    await e.pastGrace();
    e.clock.t += 4 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 0, due: 0 });
    expect(await tabExists(e.api, t.id)).toBe(true);
  });
});
