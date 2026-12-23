import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Tab } from '../../platform/chrome-api';
import { makeEnv, tabExists } from '../../test-support/env';
import {
  type BulkDeps,
  bulkClose,
  moveSiteToNewWindow,
  planSort,
  sortWindowBySite,
  undoBulkClose,
} from '../bulk';
import { createOpenMarkers, registerDuplicates } from '../duplicates';
import { updateDuplicateSettings } from '../settings';
import { createSiteRegistry } from '../sites';
import { stashGroup, stashWindow } from '../stash';
import { tagPage } from '../tags';
import { groupUngroupedTabs } from './index';

/**
 * Shared-groups audit (§7.11): tabs of a group another person shares are never moved, grouped
 * into, renamed, stashed, shelved, sorted or bulk-closed. One test per path that touches tabs in
 * bulk; the Shelf paths are in `shelf/group-shelf.test.ts` and the collapsed-group suspend in
 * `groups/collapsed.test.ts`.
 */

let env: ReturnType<typeof makeEnv>;
let deps: BulkDeps;
beforeEach(() => {
  env = makeEnv();
  deps = {
    api: env.api,
    db: env.db,
    locks: env.locks,
    now: env.now,
    extensionOrigin: 'chrome://x',
    isPrivate: () => false,
  };
});
afterEach(() => env.close());

const addTab = (url: string, title = url) => env.api.fake.addTab({ url, title, active: false });
const win = async () => (await env.api.windows.getAll())[0]?.id as number;
const host = async (id: number): Promise<Tab> => env.api.tabs.get(id);

/** Two tabs of one site in a shared group plus two loose ones of the same site. */
async function sharedWorld() {
  const keeper = addTab('https://site.test/keep');
  const s1 = addTab('https://site.test/shared-1');
  const s2 = addTab('https://site.test/shared-2');
  const loose = addTab('https://site.test/loose');
  const group = env.api.fake.addGroup([s1.id, s2.id], { title: 'team', shared: true });
  return { keeper, s1, s2, loose, group };
}

describe('shared groups are never touched by', () => {
  it.each([
    'close-site',
    'close-others',
    'close-right',
  ] as const)('bulk close (%s)', async (action) => {
    const w = await sharedWorld();
    const first = addTab('https://site.test/first');
    const res = await bulkClose(deps, {
      action,
      host: await host(action === 'close-right' ? w.keeper.id : first.id),
      protectedIds: new Set([first.id, w.keeper.id]),
    });
    expect(res.status === 'closed' || res.status === 'nothing').toBe(true);
    expect(await tabExists(env.api, w.s1.id)).toBe(true);
    expect(await tabExists(env.api, w.s2.id)).toBe(true);
    if (res.status === 'closed') expect(res.skipped.shared).toBe(2);
  });

  it('bulk close, when the group becomes shared after the plan was made', async () => {
    const a = addTab('https://site.test/a');
    const b = addTab('https://site.test/b');
    const host1 = addTab('https://site.test/host');
    const group = env.api.fake.addGroup([b.id], { title: 'later' });
    const hostTab = await host(host1.id);
    // The first tabGroups.query is the plan's; the second is the re-read right before closing.
    env.api.fake.beforeCall('tabGroups.query', () => env.api.fake.setGroupShared(group.id, true), {
      skip: 1,
    });
    const res = await bulkClose(deps, {
      action: 'close-site',
      host: hostTab,
      protectedIds: new Set([host1.id]),
    });
    expect(res.status).toBe('closed');
    expect(await tabExists(env.api, a.id)).toBe(false);
    expect(await tabExists(env.api, b.id)).toBe(true);
  });

  it('bulk close, when the groups cannot be listed (fails toward leaving tabs alone)', async () => {
    const w = await sharedWorld();
    const h = addTab('https://site.test/host');
    env.api.fake.failNext('tabGroups.query');
    const res = await bulkClose(deps, {
      action: 'close-site',
      host: await host(h.id),
      protectedIds: new Set([h.id]),
    });
    // Only the tabs that are in NO group may close; grouped ones stay.
    expect(await tabExists(env.api, w.s1.id)).toBe(true);
    expect(res.status).toBe('closed');
  });

  it('"move this site to a new window"', async () => {
    const w = await sharedWorld();
    const other = addTab('https://elsewhere.test/');
    const res = await moveSiteToNewWindow(env.api, env.locks, await host(w.keeper.id));
    expect(res.status).toBe('moved');
    const windowOf = async (id: number) => (await env.api.tabs.get(id)).windowId;
    expect(await windowOf(w.s1.id)).toBe(await win());
    expect(await windowOf(w.s2.id)).toBe(await win());
    expect((await env.api.tabs.get(w.s1.id)).groupId).toBe(w.group.id);
    expect(await windowOf(w.loose.id)).not.toBe(await win());
    expect(await windowOf(other.id)).toBe(await win());
  });

  it('sort by site: the group stays put and tabs do not cross it', async () => {
    const z = addTab('https://z.test/');
    const m = addTab('https://m.test/');
    const s1 = addTab('https://b.test/shared');
    const g = env.api.fake.addGroup([s1.id], { title: 'team', shared: true });
    const z2 = addTab('https://y.test/');
    const a2 = addTab('https://a.test/');
    const before = (await env.api.tabs.query({})).sort((p, q) => p.index - q.index);
    const sharedIndex = before.find((t) => t.id === s1.id)?.index as number;
    const res = await sortWindowBySite(env.api, await win());
    expect(res.status).toBe('sorted');
    const after = (await env.api.tabs.query({})).sort((p, q) => p.index - q.index);
    expect(after.find((t) => t.id === s1.id)?.index).toBe(sharedIndex);
    expect(after.find((t) => t.id === s1.id)?.groupId).toBe(g.id);
    const left = after.filter((t) => t.index < sharedIndex).map((t) => t.url);
    const right = after.filter((t) => t.index > sharedIndex).map((t) => t.url);
    expect(new Set(left)).toEqual(
      new Set(before.filter((t) => t.index < sharedIndex).map((t) => t.url))
    );
    expect(left).toEqual([...left].sort());
    expect(right).toEqual([...right].sort());
    void [z, m, z2, a2];
    expect(planSort([], new Set([1]))).toEqual([]);
  });

  it('sort by site, when the group is not shared it is sorted as a block as before', async () => {
    const z = addTab('https://z.test/');
    const g1 = addTab('https://a.test/');
    env.api.fake.addGroup([g1.id], { title: 'mine' });
    await sortWindowBySite(env.api, await win());
    const urls = (await env.api.tabs.query({})).sort((p, q) => p.index - q.index).map((t) => t.url);
    expect(urls.indexOf('https://a.test/')).toBeLessThan(urls.indexOf('https://z.test/'));
    void z;
  });

  it('stash group', async () => {
    const w = await sharedWorld();
    const res = await stashGroup(env.api, env.db, w.group.id, { now: env.now, locks: env.locks });
    expect(res.status).toBe('skipped-shared');
    expect(await tabExists(env.api, w.s1.id)).toBe(true);
  });

  it('stash window', async () => {
    const w = await sharedWorld();
    await stashWindow(env.api, env.db, await win(), { now: env.now, locks: env.locks });
    expect(await tabExists(env.api, w.s1.id)).toBe(true);
    expect(await tabExists(env.api, w.s2.id)).toBe(true);
    expect(await tabExists(env.api, w.loose.id)).toBe(false);
  });

  it('group by tag: not grouped into, not renamed, not moved', async () => {
    const sites = createSiteRegistry({ api: env.api, db: env.db, locks: env.locks, now: env.now });
    await sites.ready();
    const w = await sharedWorld();
    // Same title as the shared group, and a tag of that very name.
    const t1 = addTab('https://tag.test/1');
    const t2 = addTab('https://tag.test/2');
    for (const t of [t1, t2])
      await tagPage(env.db, { url: t.url as string, title: 'x' }, ['team'], { now: env.now });
    const sharedOrder = (await env.api.tabs.query({}))
      .filter((t) => t.groupId === w.group.id)
      .map((t) => t.index);
    await groupUngroupedTabs(
      { api: env.api, db: env.db, locks: env.locks, now: env.now, sites },
      await win(),
      'tag'
    );
    const g = await env.api.tabGroups.get(w.group.id);
    expect(g).toMatchObject({ title: 'team', shared: true });
    expect(
      (await env.api.tabs.query({})).filter((t) => t.groupId === w.group.id).map((t) => t.index)
    ).toEqual(sharedOrder);
    expect((await env.api.tabs.get(t1.id)).groupId).not.toBe(w.group.id);
  });

  it('group by site: not grouped into the shared group of the same title', async () => {
    const sites = createSiteRegistry({ api: env.api, db: env.db, locks: env.locks, now: env.now });
    await sites.ready();
    const w = await sharedWorld();
    await env.api.tabGroups.update(w.group.id, { title: 'site.test' });
    await groupUngroupedTabs(
      { api: env.api, db: env.db, locks: env.locks, now: env.now, sites },
      await win(),
      'site'
    );
    expect((await env.api.tabs.get(w.loose.id)).groupId).not.toBe(w.group.id);
    expect((await env.api.tabs.get(w.s1.id)).groupId).toBe(w.group.id);
  });
});

describe('duplicate handling (jump / close-old)', () => {
  it.each([
    'close-old',
    'jump',
  ] as const)('%s never closes a tab of a shared group', async (action) => {
    await updateDuplicateSettings(env.api, { action });
    const sites = createSiteRegistry({ api: env.api, db: env.db, locks: env.locks, now: env.now });
    await sites.ready();
    const markers = createOpenMarkers({ api: env.api, now: env.now });
    const reg = registerDuplicates({
      api: env.api,
      db: env.db,
      locks: env.locks,
      now: env.now,
      sites,
      markers,
    });
    try {
      const old = addTab('https://dup.test/page');
      const fresh = await env.api.tabs.create({ url: 'https://dup.test/page', active: true });
      // close-old would close the older twin, jump would close the new one: both are shared.
      env.api.fake.addGroup([old.id, fresh.id], { title: 'team', shared: true });
      env.api.fake.completeLoad(fresh.id);
      await reg.engine.idle();
      expect(await tabExists(env.api, old.id)).toBe(true);
      expect(await tabExists(env.api, fresh.id)).toBe(true);
    } finally {
      reg.stop();
    }
  });
});

describe('bulk Undo', () => {
  it('reopens a tab at its old index without joining a (shared) group that formed there', async () => {
    const x = addTab('https://u2.test/x');
    const a = addTab('https://u2.test/a');
    const y = addTab('https://u2.test/y');
    const hostTab = addTab('https://other2.test/');
    const closed = await bulkClose(deps, {
      action: 'close-site',
      host: await host(a.id),
      protectedIds: new Set([hostTab.id, x.id, y.id]),
    });
    expect(closed.status).toBe('closed');
    const group = env.api.fake.addGroup([x.id, y.id], { title: 'team', shared: true });
    env.api.fake.clearLog();
    await undoBulkClose(env.api, env.db, (closed as { undoId: string }).undoId, env.now());
    const back = (await env.api.tabs.query({})).find(
      (t) => (t.url || t.pendingUrl) === 'https://u2.test/a'
    );
    expect(back).toBeDefined();
    expect(back?.groupId).toBe(-1);
    expect((await env.api.tabs.query({ groupId: group.id })).map((t) => t.id).sort()).toEqual(
      [x.id, y.id].sort()
    );
    expect(
      env.api.fake.log.filter((l) => l.op === 'tabs.create' && 'index' in (l.detail as object))
    ).toEqual([]);
  });

  it('does not regroup reopened tabs into a group that became shared after the close', async () => {
    const a = addTab('https://u.test/a');
    const stays = addTab('https://stays.test/');
    const hostTab = addTab('https://other.test/');
    const group = env.api.fake.addGroup([a.id, stays.id], { title: 'mine' });
    const closed = await bulkClose(deps, {
      action: 'close-site',
      host: await host(a.id),
      protectedIds: new Set([hostTab.id]),
    });
    expect(closed.status).toBe('closed');
    env.api.fake.setGroupShared(group.id, true);
    await undoBulkClose(env.api, env.db, (closed as { undoId: string }).undoId, env.now());
    const back = (await env.api.tabs.query({})).find(
      (t) => (t.url || t.pendingUrl) === 'https://u.test/a'
    );
    expect(back).toBeDefined();
    expect(back?.groupId).not.toBe(group.id);
    expect((await env.api.tabs.get(stays.id)).groupId).toBe(group.id);
  });
});
