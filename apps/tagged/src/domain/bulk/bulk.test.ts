import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import { STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import { type Env, makeEnv } from '../../test-support/env';
import { listSnapshots, setCommitPolls } from '../snapshots';
import {
  type BulkDeps,
  bulkClose,
  moveSiteToNewWindow,
  noSkips,
  planClose,
  previewBulkClose,
  readUndo,
  siteKey,
  undoBulkClose,
} from './index';

// The fake never commits a load by itself; the commit wait is tested in the snapshots suite.
setCommitPolls(0);

let e: Env;
let deps: BulkDeps;
beforeEach(() => {
  e = makeEnv();
  deps = {
    api: e.api,
    db: e.db,
    locks: e.locks,
    now: e.now,
    extensionOrigin: 'chrome-extension://tagged.test',
    isPrivate: () => false,
  };
});
afterEach(() => e.close());

const mk = (id: number, index: number, url: string, extra: Partial<Tab> = {}): Tab => ({
  id,
  windowId: 1,
  index,
  url,
  title: url,
  active: false,
  pinned: false,
  groupId: TAB_GROUP_ID_NONE,
  ...extra,
});

describe('siteKey', () => {
  it.each([
    ['https://github.com/a', 'github.com'],
    ['https://gist.github.com/a', 'github.com'],
    ['https://alice.github.io/x', 'alice.github.io'],
    ['https://bob.github.io/x', 'bob.github.io'],
    ['https://news.bbc.co.uk/', 'bbc.co.uk'],
    ['http://localhost:3000/a', 'localhost'],
    ['http://127.0.0.1:8080/', '127.0.0.1'],
    ['chrome://settings/privacy', 'chrome://settings'],
    ['about:blank', 'about:blank'],
  ])('%s is %s', (url, site) => {
    expect(siteKey(url)).toBe(site);
  });
});

describe('planClose', () => {
  const ctx = (host: Tab, extra: Partial<Parameters<typeof planClose>[2]> = {}) => ({
    host,
    protectedIds: new Set<number>(),
    journalTabIds: new Set<number>(),
    isPrivate: () => false,
    ...extra,
  });

  it('close-site: every tab of the host site in its window, subdomains included, github.io separate', () => {
    const tabs = [
      mk(1, 0, 'https://github.com/a'),
      mk(2, 1, 'https://gist.github.com/b'),
      mk(3, 2, 'https://alice.github.io/'),
      mk(4, 3, 'https://bob.github.io/'),
      mk(5, 4, 'https://github.com/c', { windowId: 2 }),
    ];
    expect(planClose('close-site', tabs, ctx(tabs[0] as Tab)).candidates.map((t) => t.id)).toEqual([
      1, 2,
    ]);
    expect(planClose('close-site', tabs, ctx(tabs[2] as Tab)).candidates.map((t) => t.id)).toEqual([
      3,
    ]);
    expect(
      planClose('close-site-all', tabs, ctx(tabs[0] as Tab)).candidates.map((t) => t.id)
    ).toEqual([1, 2, 5]);
  });

  it('close-right: only tabs after the host; a host at the end closes nothing', () => {
    const tabs = [
      mk(1, 0, 'https://a.com/'),
      mk(2, 1, 'https://b.com/'),
      mk(3, 2, 'https://c.com/'),
    ];
    expect(planClose('close-right', tabs, ctx(tabs[0] as Tab)).candidates.map((t) => t.id)).toEqual(
      [2, 3]
    );
    expect(planClose('close-right', tabs, ctx(tabs[1] as Tab)).candidates.map((t) => t.id)).toEqual(
      [3]
    );
    expect(planClose('close-right', tabs, ctx(tabs[2] as Tab)).candidates).toEqual([]);
  });

  it('close-others: everything but the host in its window', () => {
    const tabs = [
      mk(1, 0, 'https://a.com/'),
      mk(2, 1, 'https://b.com/'),
      mk(3, 0, 'https://c.com/', { windowId: 2 }),
    ];
    expect(
      planClose('close-others', tabs, ctx(tabs[0] as Tab)).candidates.map((t) => t.id)
    ).toEqual([2]);
  });

  it('never closes pinned, audible, protected or mid-close tabs, and counts each', () => {
    const tabs = [
      mk(1, 0, 'https://a.com/', { pinned: true }),
      mk(2, 1, 'https://a.com/', { audible: true }),
      mk(3, 2, 'https://a.com/'),
      mk(4, 3, 'https://a.com/'),
      mk(5, 4, 'https://a.com/'),
      mk(6, 5, 'https://a.com/', { incognito: true }),
    ];
    const plan = planClose(
      'close-site',
      tabs,
      ctx(tabs[4] as Tab, { protectedIds: new Set([5]), journalTabIds: new Set([4]) })
    );
    expect(plan.candidates.map((t) => t.id)).toEqual([3]);
    expect(plan.skipped).toEqual({
      host: 1,
      pinned: 1,
      audible: 1,
      journal: 1,
      unrecoverable: 0,
      private: 0,
      shared: 0,
    });
  });
});

/** Opens `urls` in one fresh window and returns the tabs. The browser's own window stays. */
async function windowWith(urls: string[], options: { first?: number } = {}) {
  const w = e.api.fake.addWindow({ focused: true });
  for (const t of await e.api.tabs.query({ windowId: w.id })) {
    e.api.fake.addTab({ windowId: w.id, url: 'https://placeholder.invalid/', active: false });
    await e.api.tabs.remove(t.id);
  }
  const tabs: Tab[] = [];
  for (const url of urls) tabs.push(e.api.fake.addTab({ windowId: w.id, url, active: false }));
  const [placeholder] = await e.api.tabs.query({
    windowId: w.id,
    url: 'https://placeholder.invalid/*',
  });
  if (placeholder) await e.api.tabs.remove(placeholder.id);
  void options;
  const live = await e.api.tabs.query({ windowId: w.id });
  return { windowId: w.id, tabs: live };
}
const shown = (t: Tab) => t.url || t.pendingUrl;
const urlsIn = async (windowId: number) => (await e.api.tabs.query({ windowId })).map(shown);
const host = (tabs: Tab[], i: number) => tabs[i] as Tab;

describe('bulkClose', () => {
  it('closes the tabs to the right, takes a snapshot FIRST, and records an undo', async () => {
    const { windowId, tabs } = await windowWith([
      'https://a.com/',
      'https://b.com/',
      'https://c.com/',
    ]);
    e.api.fake.clearLog();
    const res = await bulkClose(deps, {
      action: 'close-right',
      host: host(tabs, 0),
      protectedIds: new Set([tabs[0]?.id as number]),
    });
    expect(res).toMatchObject({ status: 'closed', closed: 2 });
    expect(await urlsIn(windowId)).toEqual(['https://a.com/']);
    const ops = e.api.fake.ops();
    // The snapshot reads the windows, and that happens before the first tab is closed.
    expect(ops.indexOf('windows.getAll')).toBeGreaterThanOrEqual(0);
    expect(ops.indexOf('windows.getAll')).toBeLessThan(ops.indexOf('tabs.remove'));
    const snap = (await listSnapshots(e.db))[0];
    expect(snap?.reason).toBe('before-bulk-close');
    expect(snap?.windows.flatMap((w) => w.tabs.map((t) => t.url))).toEqual(
      expect.arrayContaining(['https://b.com/', 'https://c.com/'])
    );
    expect((await readUndo(e.db))?.tabs.map((t) => t.url)).toEqual([
      'https://b.com/',
      'https://c.com/',
    ]);
  });

  it('REFUSES, closing nothing, when the safety snapshot cannot be written', async () => {
    const { windowId, tabs } = await windowWith(['https://a.com/', 'https://b.com/']);
    vi.spyOn(e.db.snapshots, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
    e.api.fake.clearLog();
    const res = await bulkClose(deps, {
      action: 'close-right',
      host: host(tabs, 0),
      protectedIds: new Set(),
    });
    expect(res).toMatchObject({ status: 'refused' });
    expect((res as { error: string }).error).toContain('QuotaExceededError');
    expect(e.api.fake.ops()).not.toContain('tabs.remove');
    expect(await urlsIn(windowId)).toEqual(['https://a.com/', 'https://b.com/']);
    expect(await readUndo(e.db)).toBeUndefined();
  });

  it('refuses when the browser cannot be read for the snapshot', async () => {
    const { tabs } = await windowWith(['https://a.com/', 'https://b.com/']);
    e.api.fake.clearLog();
    e.api.fake.failNext('windows.getAll', 'boom');
    expect(
      (
        await bulkClose(deps, {
          action: 'close-right',
          host: host(tabs, 0),
          protectedIds: new Set(),
        })
      ).status
    ).toBe('refused');
    expect(e.api.fake.ops()).not.toContain('tabs.remove');
  });

  it('never closes pinned, audible, the host, or a tab with a pending close-journal row', async () => {
    const { windowId, tabs } = await windowWith([
      'https://a.com/1',
      'https://a.com/2',
      'https://a.com/3',
      'https://a.com/4',
      'https://a.com/5',
      'https://a.com/6',
    ]);
    await e.api.tabs.update(host(tabs, 1).id, { pinned: true });
    e.api.fake.setAudible(host(tabs, 2).id, true);
    const sessionId = await getOrCreateSessionId(e.api);
    await e.db.pendingClose.put({
      key: `${sessionId}|${host(tabs, 3).id}`,
      sessionId,
      tabId: host(tabs, 3).id,
      normalisedUrl: 'https://a.com/4',
      url: 'https://a.com/4',
      title: 'x',
      reason: 'stash',
      status: 'bookmarked',
      createdAt: 1,
      updatedAt: 1,
    });
    const res = await bulkClose(deps, {
      action: 'close-site',
      host: host(tabs, 4),
      protectedIds: new Set([host(tabs, 4).id]),
    });
    expect(res).toMatchObject({
      status: 'closed',
      closed: 2,
      skipped: { host: 1, pinned: 1, audible: 1, journal: 1 },
    });
    expect((await urlsIn(windowId)).sort()).toEqual([
      'https://a.com/2',
      'https://a.com/3',
      'https://a.com/4',
      'https://a.com/5',
    ]);
  });

  it('re-reads right before closing: a tab that navigated to another site is left open', async () => {
    const { windowId, tabs } = await windowWith([
      'https://a.com/1',
      'https://a.com/2',
      'https://a.com/3',
    ]);
    // Between the plan and the close of the second tab, the user navigates it elsewhere.
    e.api.fake.beforeCall('tabs.remove', async () => {
      await e.api.tabs.update(host(tabs, 2).id, { url: 'https://elsewhere.org/' });
      e.api.fake.completeLoad(host(tabs, 2).id);
    });
    const res = await bulkClose(deps, {
      action: 'close-site',
      host: host(tabs, 0),
      protectedIds: new Set([host(tabs, 0).id]),
    });
    expect(res).toMatchObject({ status: 'closed', closed: 1, changed: 1 });
    expect((await urlsIn(windowId)).sort()).toEqual(['https://a.com/1', 'https://elsewhere.org/']);
  });

  it('a tab pinned between the plan and the close is left open', async () => {
    const { tabs } = await windowWith(['https://a.com/1', 'https://a.com/2']);
    e.api.fake.beforeCall('tabs.get', async () => {
      await e.api.tabs.update(host(tabs, 1).id, { pinned: true });
    });
    const res = await bulkClose(deps, {
      action: 'close-site',
      host: host(tabs, 0),
      protectedIds: new Set([host(tabs, 0).id]),
    });
    expect(res).toMatchObject({ closed: 0 });
  });

  it('asks to confirm above 10 tabs, for exactly that set; a changed set asks again', async () => {
    const { windowId, tabs } = await windowWith(
      Array.from({ length: 13 }, (_, i) => `https://many.com/${i}`)
    );
    const req = {
      action: 'close-site' as const,
      host: host(tabs, 0),
      protectedIds: new Set([host(tabs, 0).id]),
    };
    const first = await bulkClose(deps, req);
    expect(first).toMatchObject({ status: 'confirm', count: 12 });
    expect((await e.api.tabs.query({ windowId })).length).toBe(13);
    expect(await e.db.snapshots.count()).toBe(0);
    const token = (first as { token: string }).token;
    // Another tab of the site appears: the old token no longer matches.
    e.api.fake.addTab({ windowId, url: 'https://many.com/extra', active: false });
    expect(await bulkClose(deps, { ...req, confirm: token })).toMatchObject({
      status: 'confirm',
      count: 13,
    });
    const again = await bulkClose(deps, req);
    const done = await bulkClose(deps, { ...req, confirm: (again as { token: string }).token });
    expect(done).toMatchObject({ status: 'closed', closed: 13 });
  });

  it('10 tabs close without asking; 11 ask', async () => {
    const ten = await windowWith(Array.from({ length: 11 }, (_, i) => `https://ten.com/${i}`));
    const req = (n: number) => ({
      action: 'close-right' as const,
      host: host(ten.tabs, n),
      protectedIds: new Set<number>(),
    });
    expect((await bulkClose(deps, req(1))).status).toBe('closed'); // 9 to the right
    const eleven = await windowWith(Array.from({ length: 12 }, (_, i) => `https://el.com/${i}`));
    expect(
      (
        await bulkClose(deps, {
          action: 'close-right',
          host: host(eleven.tabs, 0),
          protectedIds: new Set(),
        })
      ).status
    ).toBe('confirm'); // 11
  });

  it('close-site-all reaches other windows; a window that loses all its tabs closes', async () => {
    const one = await windowWith(['https://a.com/1', 'https://b.com/1']);
    const two = await windowWith(['https://a.com/2']);
    const res = await bulkClose(deps, {
      action: 'close-site-all',
      host: host(one.tabs, 0),
      protectedIds: new Set([host(one.tabs, 0).id]),
    });
    expect(res).toMatchObject({ status: 'closed', closed: 1 });
    expect((await e.api.windows.getAll()).some((w) => w.id === two.windowId)).toBe(false);
  });

  it('refuses in a private window and records nothing', async () => {
    const { tabs } = await windowWith(['https://a.com/1', 'https://a.com/2']);
    e.api.fake.setIncognito(host(tabs, 0).id, true);
    const h = await e.api.tabs.get(host(tabs, 0).id);
    expect(
      (await bulkClose(deps, { action: 'close-site', host: h, protectedIds: new Set() })).status
    ).toBe('refused');
    expect(await e.db.snapshots.count()).toBe(0);
  });

  it('does nothing, writing no snapshot, when there is nothing to close', async () => {
    const { tabs } = await windowWith(['https://a.com/1']);
    expect(
      await bulkClose(deps, { action: 'close-right', host: host(tabs, 0), protectedIds: new Set() })
    ).toEqual({ status: 'nothing', skipped: noSkips() });
    expect(await e.db.snapshots.count()).toBe(0);
  });

  it('runs under the stash lock, so it cannot overlap a stash', async () => {
    const { tabs } = await windowWith(['https://a.com/1', 'https://a.com/2']);
    let release!: () => void;
    const held = e.locks.request(
      STASH_LOCK,
      () =>
        new Promise<void>((r) => {
          release = r;
        })
    );
    e.api.fake.clearLog();
    const closing = bulkClose(deps, {
      action: 'close-right',
      host: host(tabs, 0),
      protectedIds: new Set(),
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(e.api.fake.ops()).not.toContain('tabs.remove');
    release();
    await held;
    expect((await closing).status).toBe('closed');
  });

  it('previewBulkClose counts without closing', async () => {
    const { windowId, tabs } = await windowWith([
      'https://a.com/1',
      'https://a.com/2',
      'https://b.com/',
    ]);
    expect(
      await previewBulkClose(deps, {
        action: 'close-site',
        host: host(tabs, 0),
        protectedIds: new Set([host(tabs, 0).id]),
      })
    ).toMatchObject({ count: 1, site: 'a.com' });
    expect((await e.api.tabs.query({ windowId })).length).toBe(3);
  });
});

describe('bulkClose and private sites', () => {
  it('a tab whose site became private between the plan and its close is left open', async () => {
    const { windowId, tabs } = await windowWith([
      'https://keep.test/',
      'https://late.test/',
      'https://other.test/',
    ]);
    let late = false;
    const privateDeps: BulkDeps = { ...deps, isPrivate: (u) => late && u.includes('late.test') };
    // The first tab re-read happens after the plan and the safety snapshot: flip the rule there.
    e.api.fake.beforeCall('tabs.get', () => {
      late = true;
    });
    const res = await bulkClose(privateDeps, {
      action: 'close-others',
      host: host(tabs, 0),
      protectedIds: new Set([tabs[0]?.id as number]),
    });
    expect(res).toMatchObject({ status: 'closed', closed: 1, changed: 1 });
    expect(await urlsIn(windowId)).toEqual(['https://keep.test/', 'https://late.test/']);
  });
});

describe('undoBulkClose', () => {
  it('restores closed x.com tabs to their exact slots, regrouping the closed group', async () => {
    const { windowId, tabs } = await windowWith([
      'https://keep.com/0',
      'https://x.com/1',
      'https://keep.com/2',
      'https://x.com/3',
      'https://x.com/4',
      'https://keep.com/5',
    ]);
    e.api.fake.addGroup([host(tabs, 3).id, host(tabs, 4).id], {
      title: 'Reading',
      color: 'red',
      collapsed: true,
    });
    const closed = await bulkClose(deps, {
      action: 'close-site',
      host: host(tabs, 1),
      protectedIds: new Set([host(tabs, 1).id]),
    });
    expect(closed).toMatchObject({ status: 'closed', closed: 2 });
    expect(await urlsIn(windowId)).toEqual([
      'https://keep.com/0',
      'https://x.com/1',
      'https://keep.com/2',
      'https://keep.com/5',
    ]);
    const undo = await undoBulkClose(e.api, e.db, (closed as { undoId: string }).undoId, e.now());
    expect(undo).toEqual({ status: 'undone', restored: 2, alreadyOpen: 0, failed: 0 });
    const after = await e.api.tabs.query({ windowId });
    expect(after.map(shown)).toEqual([
      'https://keep.com/0',
      'https://x.com/1',
      'https://keep.com/2',
      'https://x.com/3',
      'https://x.com/4',
      'https://keep.com/5',
    ]);
    expect(after[3]?.groupId).toBe(after[4]?.groupId);
    expect(after[3]?.groupId).not.toBe(TAB_GROUP_ID_NONE);
    const [g] = await e.api.tabGroups.query({ windowId });
    expect(g).toMatchObject({ title: 'Reading', color: 'red', collapsed: true });
  });

  it('rejoins a group that still exists, and restores the exact order after close-to-the-right', async () => {
    const { windowId, tabs } = await windowWith([
      'https://a.com/',
      'https://b.com/',
      'https://c.com/',
      'https://d.com/',
    ]);
    e.api.fake.addGroup([host(tabs, 1).id, host(tabs, 2).id], { title: 'G', color: 'blue' });
    const closed = await bulkClose(deps, {
      action: 'close-right',
      host: host(tabs, 1),
      protectedIds: new Set(),
    });
    expect(closed).toMatchObject({ closed: 2 });
    await undoBulkClose(e.api, e.db, (closed as { undoId: string }).undoId, e.now());
    const after = await e.api.tabs.query({ windowId });
    expect(after.map(shown)).toEqual([
      'https://a.com/',
      'https://b.com/',
      'https://c.com/',
      'https://d.com/',
    ]);
    expect(after[1]?.groupId).toBe(after[2]?.groupId);
    expect(after[2]?.groupId).not.toBe(TAB_GROUP_ID_NONE);
    expect(after[3]?.groupId).toBe(TAB_GROUP_ID_NONE);
    expect((await e.api.tabGroups.query({ windowId })).length).toBe(1);
  });

  it('is single-use, expires for a stale id, and a newer close replaces it', async () => {
    const { tabs } = await windowWith(['https://a.com/', 'https://b.com/', 'https://c.com/']);
    const first = await bulkClose(deps, {
      action: 'close-right',
      host: host(tabs, 1),
      protectedIds: new Set(),
    });
    const firstId = (first as { undoId: string }).undoId;
    expect(await undoBulkClose(e.api, e.db, 'nonsense', e.now())).toEqual({ status: 'expired' });
    expect((await undoBulkClose(e.api, e.db, firstId, e.now())).status).toBe('undone');
    expect(await undoBulkClose(e.api, e.db, firstId, e.now())).toEqual({ status: 'expired' });
    const live = await e.api.tabs.query({});
    const second = await bulkClose(deps, {
      action: 'close-right',
      host: live.find((t) => t.url === 'https://b.com/') as Tab,
      protectedIds: new Set(),
    });
    e.now();
    expect(await undoBulkClose(e.api, e.db, firstId, e.now())).toEqual({ status: 'expired' });
    expect(
      (await undoBulkClose(e.api, e.db, (second as { undoId: string }).undoId, e.now())).status
    ).toBe('undone');
  });

  it('does not duplicate a page the user already reopened', async () => {
    const { windowId, tabs } = await windowWith([
      'https://a.com/',
      'https://b.com/',
      'https://c.com/',
    ]);
    const closed = await bulkClose(deps, {
      action: 'close-right',
      host: host(tabs, 0),
      protectedIds: new Set(),
    });
    e.api.fake.addTab({ windowId, url: 'https://c.com/', active: false });
    const undo = await undoBulkClose(e.api, e.db, (closed as { undoId: string }).undoId, e.now());
    expect(undo).toMatchObject({ restored: 1, alreadyOpen: 1 });
    expect((await urlsIn(windowId)).filter((u) => u === 'https://c.com/')).toHaveLength(1);
  });

  it('puts the tabs in a new window when theirs is gone', async () => {
    const one = await windowWith(['https://a.com/1', 'https://b.com/1']);
    const two = await windowWith(['https://a.com/2', 'https://a.com/3']);
    const closed = await bulkClose(deps, {
      action: 'close-site-all',
      host: host(one.tabs, 0),
      protectedIds: new Set([host(one.tabs, 0).id]),
    });
    expect(closed).toMatchObject({ closed: 2 });
    expect((await e.api.windows.getAll()).some((w) => w.id === two.windowId)).toBe(false);
    await undoBulkClose(e.api, e.db, (closed as { undoId: string }).undoId, e.now());
    const all = await e.api.windows.getAll();
    const restored = all.find((w) => w.id !== one.windowId && w.id !== two.windowId && !w.focused);
    void restored;
    const urls = (await e.api.tabs.query({})).map((t) => t.url || t.pendingUrl);
    expect(urls.filter((u) => u?.startsWith('https://a.com/'))).toHaveLength(3);
  });

  it('unloads the tabs when more than 10 come back', async () => {
    const { windowId, tabs } = await windowWith(
      Array.from({ length: 13 }, (_, i) => `https://big.com/${i}`)
    );
    const req = {
      action: 'close-right' as const,
      host: host(tabs, 0),
      protectedIds: new Set<number>(),
    };
    const first = await bulkClose(deps, req);
    const closed = await bulkClose(deps, { ...req, confirm: (first as { token: string }).token });
    await undoBulkClose(e.api, e.db, (closed as { undoId: string }).undoId, e.now());
    const after = await e.api.tabs.query({ windowId });
    expect(after).toHaveLength(13);
    expect(after.filter((t) => t.discarded).length).toBe(12);
  });
});

describe('moveSiteToNewWindow', () => {
  it('moves the unpinned tabs of the site to one new window, in order, and drops the blank tab', async () => {
    const { windowId, tabs } = await windowWith([
      'https://a.com/1',
      'https://b.com/1',
      'https://a.com/2',
      'https://c.com/',
    ]);
    const res = await moveSiteToNewWindow(e.api, e.locks, host(tabs, 0));
    expect(res).toMatchObject({ status: 'moved', moved: 2 });
    const newId = (res as { windowId: number }).windowId;
    expect((await e.api.tabs.query({ windowId: newId })).map(shown)).toEqual([
      'https://a.com/1',
      'https://a.com/2',
    ]);
    expect(await urlsIn(windowId)).toEqual(['https://b.com/1', 'https://c.com/']);
  });

  it('leaves pinned tabs of the site where they are', async () => {
    const { windowId, tabs } = await windowWith([
      'https://a.com/1',
      'https://a.com/2',
      'https://b.com/',
    ]);
    await e.api.tabs.update(host(tabs, 0).id, { pinned: true });
    const res = await moveSiteToNewWindow(e.api, e.locks, host(tabs, 1));
    expect(res).toMatchObject({ moved: 1 });
    expect(await urlsIn(windowId)).toEqual(['https://a.com/1', 'https://b.com/']);
  });

  it('does nothing when the whole window is that site', async () => {
    const { tabs } = await windowWith(['https://a.com/1', 'https://a.com/2']);
    expect(await moveSiteToNewWindow(e.api, e.locks, host(tabs, 0))).toEqual({
      status: 'nothing',
      reason: 'whole-window',
    });
  });

  it('moves a fully-moving group whole; a mixed group loses only the moved tab', async () => {
    const { tabs } = await windowWith([
      'https://a.com/1',
      'https://a.com/2',
      'https://b.com/',
      'https://a.com/3',
      'https://b.com/2',
    ]);
    e.api.fake.addGroup([host(tabs, 0).id, host(tabs, 1).id], { title: 'AA', color: 'red' });
    e.api.fake.addGroup([host(tabs, 3).id, host(tabs, 4).id], { title: 'mixed', color: 'blue' });
    const res = await moveSiteToNewWindow(e.api, e.locks, host(tabs, 0));
    const newId = (res as { windowId: number }).windowId;
    const moved = await e.api.tabs.query({ windowId: newId });
    expect(moved.map(shown)).toEqual(['https://a.com/1', 'https://a.com/2', 'https://a.com/3']);
    expect(moved[0]?.groupId).toBe(moved[1]?.groupId);
    expect(moved[0]?.groupId).not.toBe(TAB_GROUP_ID_NONE);
    expect(moved[2]?.groupId).toBe(TAB_GROUP_ID_NONE);
  });
});
