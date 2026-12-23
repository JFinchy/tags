import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getOrCreateSessionId } from '../../platform/session';
import { indexOfOp, OTHER_BOOKMARKS, tabExists } from '../../test-support/env';
import { makeShelfEnv, type ShelfEnv } from '../../test-support/shelf-env';
import { DAY_MS, HOUR_MS, updateShelfSettings } from '../settings';
import { createSiteRegistry } from '../sites';
import { replayJournal } from '../stash';
import { localDateStamp } from '../stash/folder';
import { tagPage } from '../tags';
import { GROUP_TRIM_PREFIX } from './group-shelf';
import { listShelfLog, shelfPreview, shelfWarnings, undoShelf } from './index';
import { SHELF_BATCH_LIMIT, takeBatch } from './sweep';

let e: ShelfEnv;
beforeEach(async () => {
  e = makeShelfEnv();
  await e.enable(); // groups: 'unit' is the default
});
afterEach(() => e.close());

const url = (n: number | string) => `https://example.com/${n}`;
const pageOf = (t: { url?: string; pendingUrl?: string }) => t.url || t.pendingUrl || '';

/** An idle group: unfocused tabs last used long ago, grouped in order. */
async function idleGroup(
  count: number,
  props: { title?: string; color?: 'blue' | 'red' | 'grey'; idle?: number } = {}
) {
  const tabs = [];
  for (let i = 0; i < count; i += 1) {
    tabs.push(e.idleTab(url(`${props.title ?? 'g'}-${i}`), props.idle ?? 0));
  }
  const group = e.api.fake.addGroup(
    tabs.map((t) => t.id),
    { title: props.title ?? 'Research', color: props.color ?? 'blue' }
  );
  return { tabs, group };
}

/** Gets the first-seen state in, then makes `ms` of idle time pass. */
async function ready(afterMs = 2 * DAY_MS) {
  await e.pastGrace();
  await e.seen();
  e.clock.t += afterMs;
}

const shelfRoot = async () => (await e.shelfFolder())?.id as string;
const subfolders = async () =>
  (await e.api.bookmarks.getChildren(await shelfRoot())).filter((n) => n.url === undefined);

describe('shelving an idle group as one unit', () => {
  it('closes every tab, bookmarks them in Tagged > Shelf > <title> <date>, and records one stash row and one log entry', async () => {
    const { tabs } = await idleGroup(3, { title: 'Research', color: 'red' });
    await ready();
    const at = e.clock.t;
    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 3, due: 3, failed: 0 });
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(false);

    const [folder] = await subfolders();
    expect(folder?.title).toBe(`Research ${localDateStamp(at)}`);
    const bookmarks = await e.api.bookmarks.getChildren(folder?.id as string);
    expect(bookmarks.map((b) => b.url)).toEqual([
      url('Research-0'),
      url('Research-1'),
      url('Research-2'),
    ]);
    // Nothing loose in the Shelf folder itself.
    expect((await e.shelfFolder())?.children.filter((n) => n.url !== undefined)).toEqual([]);

    const log = await listShelfLog(e.db);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ title: 'Research', tabCount: 3, bookmarkId: folder?.id });
    const stash = await e.db.stashedGroups.get(log[0]?.groupStashId as string);
    expect(stash).toMatchObject({ title: 'Research', color: 'red' });
    expect(stash?.shelf?.tabs.map((t) => t.url)).toEqual(bookmarks.map((b) => b.url));
    expect(stash?.shelf?.tabs.map((t) => t.index)).toEqual(tabs.map((t) => t.index));
    expect(stash?.pageKeys).toHaveLength(3);
    expect(await e.db.pendingClose.count()).toBe(0);
  });

  it('an untitled group is named after its colour', async () => {
    await idleGroup(2, { title: '', color: 'blue' });
    await ready();
    const at = e.clock.t;
    await e.sweep();
    expect((await subfolders())[0]?.title).toBe(`blue ${localDateStamp(at)}`);
  });

  it('journals one row per tab and bookmarks every tab before closing the first', async () => {
    await idleGroup(3);
    await ready();
    e.api.fake.clearLog();
    await e.sweep();
    const firstRemove = indexOfOp(e.api, 'tabs.remove');
    expect(firstRemove).toBeGreaterThan(-1);
    const creates = e.api.fake.log
      .map((l, i) => [l, i] as const)
      .filter(
        ([l]) =>
          l.op === 'bookmarks.create' && l.outcome === 'ok' && (l.detail as { url?: string })?.url
      );
    expect(creates).toHaveLength(3);
    for (const [, i] of creates) expect(i).toBeLessThan(firstRemove);
    // The before-shelf snapshot still runs before anything closes.
    expect((await e.db.snapshots.toArray()).some((s) => s.reason === 'before-shelf')).toBe(true);
  });

  it('re-reads every tab before closing any: a tab that changes late stops the whole group', async () => {
    const { tabs } = await idleGroup(3);
    await ready();
    // The second tabGroups.get of a sweep is the re-read right after every tab was bookmarked.
    e.api.fake.beforeCall(
      'tabGroups.get',
      async () => {
        await e.api.tabs.update((tabs[2] as { id: number }).id, {
          url: 'https://example.com/elsewhere',
        });
        e.api.fake.completeLoad((tabs[2] as { id: number }).id);
      },
      { skip: 1 }
    );
    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 0, leftOpen: 3 });
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(true);
    expect(e.api.fake.ops()).not.toContain('tabs.remove');
    expect(await e.db.pendingClose.count()).toBe(0); // no row left that a replay could act on
    expect(await e.db.shelfLog.count()).toBe(0);
    expect(await e.db.stashedGroups.count()).toBe(0);
  });

  it('a tab that changes after the first has closed stops the rest: closed tabs stay closed and undoable', async () => {
    const { tabs } = await idleGroup(3);
    await ready();
    const third = (tabs[2] as { id: number }).id;
    e.api.fake.beforeCall('tabs.remove', async () => {
      await e.api.tabs.update(third, { url: 'https://example.com/elsewhere' });
      e.api.fake.completeLoad(third);
    });
    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 2 });
    expect(await tabExists(e.api, (tabs[0] as { id: number }).id)).toBe(false);
    expect(await tabExists(e.api, (tabs[1] as { id: number }).id)).toBe(false);
    expect(await tabExists(e.api, third)).toBe(true);
    const [entry] = await listShelfLog(e.db);
    expect(entry?.tabCount).toBe(2);
    const stash = await e.db.stashedGroups.get(entry?.groupStashId as string);
    expect(stash?.shelf?.tabs).toHaveLength(2);
    expect(await e.db.pendingClose.count()).toBe(0);
    const undone = await undoShelf(e.api, e.db, { last: true }, e.deps);
    expect(undone).toMatchObject({ status: 'undone', group: { tabs: 2 } });
  });

  it('Shelf turned off between the decision and the group close closes nothing', async () => {
    const { tabs } = await idleGroup(2);
    await ready();
    e.api.fake.beforeCall('tabs.query', () => void updateShelfSettings(e.api, { enabled: false }), {
      skip: 1,
    });
    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 0 });
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(true);
  });
});

describe('what keeps a group open', () => {
  it.each([
    [
      'an audible tab',
      (tabs: Array<{ id: number }>) => e.api.fake.setAudible(tabs[1]?.id as number, true),
    ],
    [
      'the active tab',
      (tabs: Array<{ id: number }>) =>
        void e.api.tabs.update(tabs[0]?.id as number, { active: true }),
    ],
    [
      'a tab on a private site',
      async () => {
        const sites = createSiteRegistry({ api: e.api, db: e.db, locks: e.locks, now: e.deps.now });
        await sites.create({ pattern: 'example.com/g-1', private: true });
        e.deps.sites = sites;
      },
    ],
    [
      'a loading tab',
      async (_tabs: Array<{ id: number }>, groupId: number) => {
        const t = e.api.fake.addTab({ url: url('loading'), active: false, loading: true });
        await e.api.tabs.group({ tabIds: t.id, groupId });
      },
    ],
    [
      'a tab that is not a web page',
      async (_tabs: Array<{ id: number }>, groupId: number) => {
        const t = e.api.fake.addTab({ url: 'chrome://settings', active: false });
        await e.api.tabs.group({ tabIds: t.id, groupId });
      },
    ],
  ])('%s keeps the whole group', async (_name, arrange) => {
    const { tabs, group } = await idleGroup(3);
    await e.pastGrace();
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    await arrange(tabs, group.id);
    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 0 });
    for (const t of tabs) expect(await tabExists(e.api, t.id), `tab ${t.id}`).toBe(true);
    expect(await e.db.shelfLog.count()).toBe(0);
  });

  it('a shared group is never shelved, however idle', async () => {
    const { tabs, group } = await idleGroup(3);
    e.api.fake.setGroupShared(group.id, true);
    await ready();
    expect(await e.sweep()).toMatchObject({ status: 'ok', shelved: 0, due: 0 });
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(true);
    expect(e.api.fake.ops()).not.toContain('tabs.remove');
  });

  it('a group becoming shared after the decision is left alone', async () => {
    const { tabs, group } = await idleGroup(2);
    await ready();
    e.api.fake.beforeCall('tabGroups.get', () => e.api.fake.setGroupShared(group.id, true), {
      skip: 1,
    });
    const r = await e.sweep();
    expect(r).toMatchObject({ shelved: 0 });
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('the group is idle from its NEWEST tab: one recent tab keeps all', async () => {
    const { tabs } = await idleGroup(3);
    await e.pastGrace();
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.setLastAccessed((tabs[1] as { id: number }).id, e.clock.t - HOUR_MS);
    expect(await e.sweep()).toMatchObject({ shelved: 0 });
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(true);
    e.clock.t += 25 * HOUR_MS;
    expect(await e.sweep()).toMatchObject({ shelved: 3 });
  });

  it('a tagged page anywhere in the group makes it tagged: the 7-day threshold applies', async () => {
    const { tabs } = await idleGroup(3);
    await tagPage(e.db, { url: tabs[2]?.url as string, title: 'x' }, ['keep'], { now: e.deps.now });
    await ready(3 * DAY_MS);
    expect(await e.sweep()).toMatchObject({ shelved: 0 });
    e.clock.t += 5 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ shelved: 3 });
  });

  it('site rules: the most conservative Shelf override among the tabs decides', async () => {
    const sites = createSiteRegistry({ api: e.api, db: e.db, locks: e.locks, now: e.deps.now });
    await sites.create({ pattern: 'example.com/g-0', shelf: 'slow' }); // 3 days
    await sites.create({ pattern: 'example.com/g-1', shelf: 'fast' }); // 2 hours
    e.deps.sites = sites;
    const { tabs } = await idleGroup(3);
    await ready(2 * DAY_MS);
    expect(await e.sweep()).toMatchObject({ shelved: 0 }); // 2 days < slow's 3 days
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(true);
    e.clock.t += 2 * DAY_MS;
    expect(await e.sweep()).toMatchObject({ shelved: 3 });
  });

  it('a "never" site rule keeps the group forever', async () => {
    const sites = createSiteRegistry({ api: e.api, db: e.db, locks: e.locks, now: e.deps.now });
    await sites.create({ pattern: 'example.com/g-2', shelf: 'never' });
    e.deps.sites = sites;
    const { tabs } = await idleGroup(3);
    await ready(400 * DAY_MS);
    expect(await e.sweep()).toMatchObject({ shelved: 0, due: 0 });
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(true);
  });
});

describe('groups: never and tab modes', () => {
  it('`never` is M2: grouped tabs stay open, ungrouped ones shelve', async () => {
    await updateShelfSettings(e.api, { groups: 'never' });
    const { tabs } = await idleGroup(2);
    const lone = e.idleTab(url('lone'), 0);
    await ready();
    expect(await e.sweep()).toMatchObject({ shelved: 1 });
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(true);
    expect(await tabExists(e.api, lone.id)).toBe(false);
  });

  it('`tab` shelves each idle grouped tab on its own (bookmark in the Shelf folder, per-tab log), not shared ones', async () => {
    await updateShelfSettings(e.api, { groups: 'tab' });
    const { tabs } = await idleGroup(3, { title: 'mixed' });
    const s1 = e.idleTab(url('s1'), 0);
    const sharedGroup = e.api.fake.addGroup([s1.id], { title: 'team', shared: true });
    await e.pastGrace();
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.setLastAccessed((tabs[1] as { id: number }).id, e.clock.t - HOUR_MS); // one tab is fresh
    const r = await e.sweep();
    expect(r).toMatchObject({ shelved: 2 });
    expect(await tabExists(e.api, (tabs[1] as { id: number }).id)).toBe(true);
    expect(await tabExists(e.api, s1.id)).toBe(true);
    expect((await e.api.tabs.get(s1.id)).groupId).toBe(sharedGroup.id);
    const log = await listShelfLog(e.db);
    expect(log).toHaveLength(2);
    expect(log.every((l) => l.groupStashId === undefined)).toBe(true);
    expect(await subfolders()).toHaveLength(0);
    expect(await e.db.stashedGroups.count()).toBe(0);
  });

  it('`tab` mode: a tab whose group becomes shared before its close is left open', async () => {
    await updateShelfSettings(e.api, { groups: 'tab' });
    const { tabs, group } = await idleGroup(2);
    await ready();
    e.api.fake.beforeCall('bookmarks.get', () => e.api.fake.setGroupShared(group.id, true));
    const r = await e.sweep();
    expect(r).toMatchObject({ shelved: 0 });
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(true);
  });
});

describe('the re-decision before closing a group', () => {
  it('a member that gained a pending close-journal row keeps the whole group open', async () => {
    const { tabs } = await idleGroup(3);
    await ready();
    const sessionId = await getOrCreateSessionId(e.api);
    // The first tabGroups.get is shelveGroup's fresh read (the sweep itself only queries).
    e.api.fake.beforeCall('tabGroups.get', async () => {
      await e.db.pendingClose.put({
        key: `${sessionId}|${tabs[1]?.id}`,
        sessionId,
        tabId: tabs[1]?.id as number,
        normalisedUrl: url('g-1'),
        url: url('g-1'),
        title: 't',
        reason: 'stash',
        status: 'pending',
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const r = await e.sweep();
    expect(r).toMatchObject({ shelved: 0 });
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(true);
    expect(await e.db.shelfLog.count()).toBe(0);
  });
});

describe('a partial close whose record trim fails', () => {
  it('queues the trim and the next replay redoes it', async () => {
    await idleGroup(3);
    await ready();
    // The first close succeeds and the second fails: one of the three is shelved.
    e.api.fake.failNext('tabs.remove', 'tab is being dragged', { skip: 1 });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const put = e.db.stashedGroups.put.bind(e.db.stashedGroups);
    let puts = 0;
    vi.spyOn(e.db.stashedGroups, 'put').mockImplementation((async (row) => {
      puts += 1;
      if (puts === 2) throw new Error('QuotaExceededError'); // the trim, not the record write
      return put(row);
    }) as typeof e.db.stashedGroups.put);

    const r = await e.sweep();
    expect(r).toMatchObject({ status: 'ok', shelved: 1 });

    // The trim could not be written: the record still claims all three tabs and says so.
    const [entry] = await listShelfLog(e.db);
    const stash = await e.db.stashedGroups.get(entry?.groupStashId as string);
    expect(stash?.shelf?.tabs).toHaveLength(3);
    expect(entry?.tabCount).toBe(3);
    const marker = await e.db.meta.get(`${GROUP_TRIM_PREFIX}${entry?.groupStashId}`);
    expect(marker?.value).toMatchObject({ stashId: entry?.groupStashId });
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('could not trim the group record'),
      'QuotaExceededError'
    );
    vi.restoreAllMocks();

    // The next replay redoes the trim: the record and the log tell the truth again.
    await replayJournal(e.api, e.db, { now: e.deps.now, locks: e.deps.locks });
    const after = await e.db.stashedGroups.get(entry?.groupStashId as string);
    expect(after?.shelf?.tabs.map((t) => t.url)).toEqual([url('g-0')]);
    expect((await listShelfLog(e.db))[0]?.tabCount).toBe(1);
    expect(await e.db.meta.get(`${GROUP_TRIM_PREFIX}${entry?.groupStashId}`)).toBeUndefined();
  });

  it('a trim that fails again at replay stays queued rather than being dropped', async () => {
    const { tabs } = await idleGroup(3);
    await ready();
    e.api.fake.failNext('tabs.remove', 'tab is being dragged', { skip: 1 });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const put = e.db.stashedGroups.put.bind(e.db.stashedGroups);
    let puts = 0;
    vi.spyOn(e.db.stashedGroups, 'put').mockImplementation((async (row) => {
      puts += 1;
      if (puts >= 2) throw new Error('QuotaExceededError');
      return put(row);
    }) as typeof e.db.stashedGroups.put);
    await e.sweep();
    await replayJournal(e.api, e.db, { now: e.deps.now, locks: e.deps.locks });
    const [entry] = await listShelfLog(e.db);
    expect(entry?.tabCount).toBe(3); // still untrimmed
    expect(await e.db.meta.get(`${GROUP_TRIM_PREFIX}${entry?.groupStashId}`)).toBeDefined();

    // Once the disk is happy again, the queued trim goes through.
    vi.restoreAllMocks();
    await replayJournal(e.api, e.db, { now: e.deps.now, locks: e.deps.locks });
    expect((await listShelfLog(e.db))[0]?.tabCount).toBe(1);
    expect(await e.db.meta.get(`${GROUP_TRIM_PREFIX}${entry?.groupStashId}`)).toBeUndefined();
    expect(tabs).toHaveLength(3);
  });
});

describe('batch cap', () => {
  it('counts tabs and never splits a group: a group that does not fit waits whole', async () => {
    for (let i = 0; i < SHELF_BATCH_LIMIT - 2; i += 1) e.idleTab(url(`s${i}`), 0);
    const { tabs } = await idleGroup(3);
    await ready();
    // The singles are older (first seen earlier is not modelled): make the group the newest.
    for (const t of tabs) e.api.fake.setLastAccessed(t.id, e.clock.t - 25 * HOUR_MS);
    const first = await e.sweep();
    expect(first).toMatchObject({ status: 'ok', shelved: SHELF_BATCH_LIMIT - 2, capped: true });
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(true);
    const second = await e.sweep();
    expect(second).toMatchObject({ status: 'ok', shelved: 3 });
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(false);
  });

  it('takeBatch: whole groups only, a group bigger than the cap still goes alone', () => {
    const t = (id: number, gid?: number) =>
      ({
        tab: { id },
        decision: { action: 'shelve', shelvesAt: id },
        ...(gid === undefined ? {} : { unit: { groupId: gid, title: '', color: 'grey', size: 0 } }),
      }) as never;
    const due = [t(1), t(2, 9), t(3, 9), t(4, 9), t(5)];
    expect(takeBatch(due, 4).units.map((u) => u.tabs.length)).toEqual([1, 3]);
    expect(takeBatch(due, 3).units.map((u) => u.tabs.length)).toEqual([1]);
    expect(takeBatch(due, 2).units.map((u) => u.tabs.length)).toEqual([1]);
    const big = [t(1, 5), t(2, 5), t(3, 5), t(4)];
    expect(takeBatch(big, 2).units.map((u) => u.tabs.length)).toEqual([3]);
    expect(takeBatch([], 2)).toEqual({ batch: [], units: [] });
  });
});

describe('Undo of a shelved group', () => {
  async function shelved() {
    const { tabs } = await idleGroup(3, { title: 'Research', color: 'red' });
    await ready();
    await e.sweep();
    return tabs;
  }

  it('reopens the pages in order, regrouped with the old title and colour, then removes the bookmarks and the subfolder', async () => {
    const tabs = await shelved();
    const result = await undoShelf(e.api, e.db, { last: true }, e.deps);
    expect(result).toMatchObject({ status: 'undone', group: { tabs: 3, alreadyOpen: 0 } });
    const live = (await e.api.tabs.query({})).filter((t) => pageOf(t).includes('Research-'));
    expect(live.sort((a, b) => a.index - b.index).map(pageOf)).toEqual(tabs.map((t) => t.url));
    const gid = live[0]?.groupId as number;
    expect(live.every((t) => t.groupId === gid)).toBe(true);
    const g = await e.api.tabGroups.get(gid);
    expect(g).toMatchObject({ title: 'Research', color: 'red' });
    expect(await subfolders()).toHaveLength(0);
    expect((await e.db.shelfLog.toArray())[0]?.undoneAt).toBeDefined();
    expect(await e.db.stashedGroups.count()).toBe(0);
    expect(await undoShelf(e.api, e.db, { last: true }, e.deps)).toEqual({ status: 'not-found' });
  });

  it('never reopens a page inside a group that formed over its old index (a shared group stays as it was)', async () => {
    const { tabs } = await idleGroup(3, { title: 'Research', color: 'red' });
    await ready();
    await e.sweep();
    // Another person's group now sits over the indexes the shelved group had.
    const p = e.api.fake.addTab({ url: url('p'), active: false });
    const q = e.api.fake.addTab({ url: url('q'), active: false });
    const shared = e.api.fake.addGroup([p.id, q.id], { title: 'team', shared: true });
    expect(Math.min(...tabs.map((t) => t.index))).toBeLessThanOrEqual(p.index);
    e.api.fake.clearLog();
    const result = await undoShelf(e.api, e.db, { last: true }, e.deps);
    expect(result).toMatchObject({ status: 'undone', group: { tabs: 3 } });
    expect((await e.api.tabs.query({ groupId: shared.id })).map((t) => t.id).sort()).toEqual(
      [p.id, q.id].sort()
    );
    // No tab was ever created at an index (Chrome would have put it into a group there).
    expect(
      e.api.fake.log.filter((l) => l.op === 'tabs.create' && 'index' in (l.detail as object))
    ).toEqual([]);
    const back = (await e.api.tabs.query({})).filter((t) => pageOf(t).includes('Research-'));
    expect(new Set(back.map((t) => t.groupId)).size).toBe(1);
    expect(back[0]?.groupId).not.toBe(shared.id);
  });

  it('reopens in the original window while it exists, else the last focused one', async () => {
    const tabs = await shelved();
    const original = tabs[0]?.windowId as number;
    const other = e.api.fake.addWindow({ focused: false });
    // The original window is the one the browser started with; keep it, so the tabs return there.
    await undoShelf(e.api, e.db, { last: true }, e.deps);
    const back = (await e.api.tabs.query({})).filter((t) => pageOf(t).includes('Research-'));
    expect(new Set(back.map((t) => t.windowId))).toEqual(new Set([original]));
    expect(other.id).not.toBe(original);
  });

  it('uses the last focused window when the old one is gone', async () => {
    const tabs = await shelved();
    const original = tabs[0]?.windowId as number;
    const keep = e.api.fake.addWindow({ focused: true });
    await e.api.windows.remove(original);
    await undoShelf(e.api, e.db, { last: true }, e.deps);
    const back = (await e.api.tabs.query({})).filter((t) => pageOf(t).includes('Research-'));
    expect(back).toHaveLength(3);
    expect(new Set(back.map((t) => t.windowId))).toEqual(new Set([keep.id]));
    expect(new Set(back.map((t) => t.groupId)).size).toBe(1);
  });

  it.each([
    'gone',
    'there',
  ])('never reopens into a private window (the original is %s)', async (what) => {
    const tabs = await shelved();
    const original = tabs[0]?.windowId as number;
    const secret = e.api.fake.addWindow({ focused: true });
    const hidden = e.api.fake.addTab({ windowId: secret.id, url: url('p'), active: true });
    e.api.fake.setIncognito(hidden.id, true);
    if (what === 'gone') await e.api.windows.remove(original);
    await undoShelf(e.api, e.db, { last: true }, e.deps);
    const back = (await e.api.tabs.query({})).filter((t) => pageOf(t).includes('Research-'));
    expect(back).toHaveLength(3);
    expect(back.map((t) => t.windowId)).not.toContain(secret.id);
    expect(new Set(back.map((t) => t.windowId)).size).toBe(1);
  });

  it('brings back both of two tabs that showed the same page', async () => {
    const { tabs } = await idleGroup(2, { title: 'Twins' });
    await e.api.tabs.update(tabs[1]?.id as number, { url: tabs[0]?.url });
    e.api.fake.completeLoad(tabs[1]?.id as number);
    await ready();
    await e.sweep();
    expect((await e.api.tabs.query({})).filter((t) => pageOf(t) === tabs[0]?.url)).toEqual([]);
    const r = await undoShelf(e.api, e.db, { last: true }, e.deps);
    expect(r).toMatchObject({ status: 'undone', group: { tabs: 2, alreadyOpen: 0 } });
    expect(r).toMatchObject({ bookmark: 'removed' });
    expect((await e.api.tabs.query({})).filter((t) => pageOf(t) === tabs[0]?.url)).toHaveLength(2);
  });

  it('one of two same-page tabs already open: only the other comes back', async () => {
    const { tabs } = await idleGroup(2, { title: 'Twins' });
    await e.api.tabs.update(tabs[1]?.id as number, { url: tabs[0]?.url });
    e.api.fake.completeLoad(tabs[1]?.id as number);
    await ready();
    await e.sweep();
    e.api.fake.addTab({ url: tabs[0]?.url, active: false });
    const r = await undoShelf(e.api, e.db, { last: true }, e.deps);
    expect(r).toMatchObject({ status: 'undone', group: { tabs: 1, alreadyOpen: 1 } });
  });

  it('does not reopen a page that is already open again, and groups only the ones it opened', async () => {
    const tabs = await shelved();
    e.api.fake.addTab({ url: tabs[1]?.url, active: false });
    const r = await undoShelf(e.api, e.db, { last: true }, e.deps);
    expect(r).toMatchObject({ status: 'undone', group: { tabs: 2, alreadyOpen: 1 } });
    expect((await e.api.tabs.query({})).filter((t) => pageOf(t) === tabs[1]?.url)).toHaveLength(1);
  });

  it('leaves a bookmark the person moved, and the subfolder that still holds something', async () => {
    await shelved();
    const [folder] = await subfolders();
    const kids = await e.api.bookmarks.getChildren(folder?.id as string);
    await e.api.bookmarks.move((kids[0] as { id: string }).id, { parentId: OTHER_BOOKMARKS });
    const r = await undoShelf(e.api, e.db, { last: true }, e.deps);
    expect(r).toMatchObject({ status: 'undone', bookmark: 'moved' });
    expect((await e.api.bookmarks.get((kids[0] as { id: string }).id)).parentId).toBe(
      OTHER_BOOKMARKS
    );
    // The other two were still ours and went; the folder is empty then, so it went too.
    await expect(e.api.bookmarks.get(folder?.id as string)).rejects.toThrow();
  });

  it('a bookmark the person added to the subfolder keeps the folder', async () => {
    await shelved();
    const [folder] = await subfolders();
    await e.api.bookmarks.create({
      parentId: folder?.id as string,
      title: 'mine',
      url: 'https://mine.example/',
    });
    await undoShelf(e.api, e.db, { last: true }, e.deps);
    expect((await e.api.bookmarks.getChildren(folder?.id as string)).map((b) => b.url)).toEqual([
      'https://mine.example/',
    ]);
  });

  it('removes nothing if the reopen fails', async () => {
    await shelved();
    e.api.fake.failNext('tabs.create');
    e.api.fake.failNext('tabs.create');
    const r = await undoShelf(e.api, e.db, { last: true }, e.deps);
    expect(r.status).toBe('failed');
    const [folder] = await subfolders();
    expect(await e.api.bookmarks.getChildren(folder?.id as string)).toHaveLength(3);
    expect((await e.db.shelfLog.toArray())[0]?.undoneAt).toBeUndefined();
  });

  it('undoing twice is a no-op', async () => {
    await shelved();
    const [entry] = await listShelfLog(e.db);
    await undoShelf(e.api, e.db, { id: entry?.id as string }, e.deps);
    expect(await undoShelf(e.api, e.db, { id: entry?.id as string }, e.deps)).toEqual({
      status: 'already-undone',
    });
  });
});

describe('the Shelf view and the ⏳ warning', () => {
  it('every tab of a group is warned about together, and the preview carries the group', async () => {
    const { tabs } = await idleGroup(3, { title: 'Research' });
    await e.pastGrace();
    await e.seen();
    e.clock.t += 23 * HOUR_MS; // inside the 2h warning window
    const warnings = await shelfWarnings(e.deps);
    expect([...warnings.keys()].sort()).toEqual(tabs.map((t) => t.id).sort());
    expect(new Set(warnings.values()).size).toBe(1);
    const preview = await shelfPreview(e.deps);
    expect(preview.upcoming).toHaveLength(3);
    expect(preview.upcoming.every((u) => u.group?.title === 'Research' && u.group.size === 3)).toBe(
      true
    );
  });

  it('one exempt tab means no warning for any tab of the group', async () => {
    const { tabs } = await idleGroup(3);
    await e.pastGrace();
    await e.seen();
    e.clock.t += 23 * HOUR_MS;
    e.api.fake.setAudible((tabs[0] as { id: number }).id, true);
    expect((await shelfWarnings(e.deps)).size).toBe(0);
  });
});

describe('a group Shelf never touches in the browser tree', () => {
  it('only the group tabs of an idle group close; an ungrouped fresh tab stays', async () => {
    const { tabs } = await idleGroup(2);
    const fresh = e.idleTab(url('fresh'), 0);
    await e.pastGrace();
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    e.api.fake.setLastAccessed(fresh.id, e.clock.t - HOUR_MS);
    expect(await e.sweep()).toMatchObject({ shelved: 2 });
    expect(await tabExists(e.api, fresh.id)).toBe(true);
    for (const t of tabs) expect(await tabExists(e.api, t.id)).toBe(false);
    expect(DAY_MS).toBeGreaterThan(0);
  });
});
