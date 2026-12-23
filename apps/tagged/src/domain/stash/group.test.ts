import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TAB_GROUP_ID_NONE } from '../../platform/chrome-api';
import {
  type Env,
  indexOfOp,
  makeEnv,
  tabExists,
  taggedFolderChildren,
} from '../../test-support/env';
import { pagesForTags, tagPage } from '../tags';
import { restoreStashedGroup, stashGroup } from './index';

let env: Env;
beforeEach(() => {
  env = makeEnv();
});
afterEach(() => env.close());

const opts = () => ({ now: env.now, locks: env.locks });
const URL_A = 'https://example.com/auth-a';
const URL_B = 'https://example.com/auth-b';

describe('stashGroup & restoreStashedGroup', () => {
  it('bookmarks before closing, tags pages with normalised group title and matching colour, and writes StashedGroup', async () => {
    const a = env.api.fake.addTab({ url: URL_A, title: 'Login flow', active: false });
    const b = env.api.fake.addTab({ url: URL_B, title: 'Session tokens', active: false });
    const other = env.api.fake.addTab({ url: 'https://example.com/other', active: false });
    const group = env.api.fake.addGroup([a.id, b.id], {
      title: 'Auth work',
      color: 'purple',
    });
    env.api.fake.clearLog();

    const result = await stashGroup(env.api, env.db, group.id, opts());

    expect(result.status).toBe('stashed');
    if (result.status !== 'stashed') throw new Error('expected stashed');
    expect(result.tagName).toBe('Auth-work');
    expect(result.stash).toMatchObject({ stashed: 2, failed: 0 });
    expect(result.group).toMatchObject({
      title: 'Auth work',
      color: 'purple',
      pageKeys: [URL_A, URL_B],
    });

    // Bookmarks exist before tabs are closed, and journal is clean.
    const createA = indexOfOp(
      env.api,
      'bookmarks.create',
      (e) => (e.detail as { url?: string }).url === URL_A
    );
    const removeA = indexOfOp(
      env.api,
      'tabs.remove',
      (e) => (e.detail as { ids?: number[] }).ids?.includes(a.id) ?? false
    );
    expect(createA).toBeGreaterThanOrEqual(0);
    expect(removeA).toBeGreaterThan(createA);
    expect(await env.db.pendingClose.count()).toBe(0);

    expect(await tabExists(env.api, a.id)).toBe(false);
    expect(await tabExists(env.api, b.id)).toBe(false);
    expect(await tabExists(env.api, other.id)).toBe(true);
    await expect(env.api.tabGroups.get(group.id)).rejects.toThrow();

    expect((await taggedFolderChildren(env)).map((n) => n.url)).toEqual([URL_A, URL_B]);
    const tag = await env.db.tags.where('key').equals('auth-work').first();
    expect(tag).toMatchObject({ name: 'Auth-work', color: 'purple' });
    const tagged = await pagesForTags(env.db, ['auth-work']);
    expect(tagged.map((p) => p.key)).toEqual([URL_B, URL_A]);
    expect(await env.db.stashedGroups.get(result.group.id)).toEqual(result.group);
  });

  it('preserves an existing tag colour instead of overwriting it with the group colour', async () => {
    await tagPage(env.db, { url: 'https://existing.example/' }, ['Auth-work'], {
      now: env.now,
      initialColor: 'orange',
    });
    const a = env.api.fake.addTab({ url: URL_A, active: false });
    const group = env.api.fake.addGroup([a.id], { title: 'Auth work', color: 'purple' });

    const res = await stashGroup(env.api, env.db, group.id, opts());
    expect(res.status).toBe('stashed');
    const tag = await env.db.tags.where('key').equals('auth-work').first();
    expect(tag?.color).toBe('orange');
  });

  it('refuses shared groups without closing any tab or writing bookmarks/StashedGroup', async () => {
    const a = env.api.fake.addTab({ url: URL_A, active: false });
    const b = env.api.fake.addTab({ url: URL_B, active: false });
    const shared = env.api.fake.addGroup([a.id, b.id], {
      title: 'Shared Team',
      color: 'blue',
      shared: true,
    });
    env.api.fake.clearLog();

    const result = await stashGroup(env.api, env.db, shared.id, opts());
    expect(result).toEqual({
      status: 'skipped-shared',
      groupId: shared.id,
      title: 'Shared Team',
      color: 'blue',
    });
    expect(await tabExists(env.api, a.id)).toBe(true);
    expect(await tabExists(env.api, b.id)).toBe(true);
    expect(env.api.fake.ops()).not.toContain('bookmarks.create');
    expect(env.api.fake.ops()).not.toContain('tabs.remove');
    expect(await env.db.stashedGroups.count()).toBe(0);
  });

  it('handles untitled groups cleanly without creating an empty tag and restores them whole', async () => {
    const a = env.api.fake.addTab({ url: URL_A, title: 'Untitled A', active: false });
    const group = env.api.fake.addGroup([a.id], { title: '   ', color: 'cyan' });

    const stashed = await stashGroup(env.api, env.db, group.id, opts());
    expect(stashed.status).toBe('stashed');
    if (stashed.status !== 'stashed') throw new Error('expected stashed');
    expect(stashed.tagName).toBeUndefined();
    expect(await env.db.tags.count()).toBe(0);
    expect(await env.db.pages.get(URL_A)).toBeDefined();

    const restored = await restoreStashedGroup(env.api, env.db, stashed.group.id, {
      isPrivate: () => false,
    });
    expect(restored.status).toBe('restored');
    if (restored.status !== 'restored') throw new Error('expected restored');
    expect(restored).toMatchObject({ color: 'cyan', restoredCount: 1 });
    expect((await env.api.tabGroups.get(restored.groupId)).color).toBe('cyan');
  });

  it('returns empty and writes no StashedGroup when no http(s) tab could be stashed', async () => {
    const ext = env.api.fake.addTab({ url: 'chrome://settings', active: false });
    const g1 = env.api.fake.addGroup([ext.id], { title: 'Internal', color: 'grey' });
    expect(await stashGroup(env.api, env.db, g1.id, opts())).toMatchObject({ status: 'empty' });
    expect(await tabExists(env.api, ext.id)).toBe(true);
    expect(await env.db.stashedGroups.count()).toBe(0);

    const a = env.api.fake.addTab({ url: URL_A, active: false });
    const g2 = env.api.fake.addGroup([a.id], { title: 'FailBm', color: 'red' });
    env.api.fake.failNext('bookmarks.create', 'disk full');
    expect(await stashGroup(env.api, env.db, g2.id, opts())).toMatchObject({ status: 'empty' });
    expect(await tabExists(env.api, a.id)).toBe(true);
    expect(await env.db.stashedGroups.count()).toBe(0);
  });

  it('restoreStashedGroup recreates tabs, group title & colour, increments retrievals, and skips non-http URLs', async () => {
    const a = env.api.fake.addTab({ url: URL_A, title: 'One', active: false });
    const b = env.api.fake.addTab({ url: URL_B, title: 'Two', active: false });
    const group = env.api.fake.addGroup([a.id, b.id], { title: 'Auth work', color: 'purple' });
    const stashed = await stashGroup(env.api, env.db, group.id, opts());
    if (stashed.status !== 'stashed') throw new Error('expected stashed');

    // Inject an unsafe pageKey into the stored group record to confirm server-side filtering.
    await env.db.pages.put({
      key: 'javascript:alert(1)',
      url: 'javascript:alert(1)',
      title: 'Unsafe',
      tagIds: [],
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    });
    await env.db.stashedGroups.update(stashed.group.id, {
      pageKeys: [URL_A, 'javascript:alert(1)', URL_B],
    });

    const restored = await restoreStashedGroup(env.api, env.db, stashed.group.id, {
      isPrivate: () => false,
    });
    expect(restored.status).toBe('restored');
    if (restored.status !== 'restored') throw new Error('expected restored');
    expect(restored).toMatchObject({
      title: 'Auth work',
      color: 'purple',
      restoredCount: 2,
    });
    expect(restored.tabIds).toHaveLength(2);
    const liveGroup = await env.api.tabGroups.get(restored.groupId);
    expect(liveGroup).toMatchObject({ title: 'Auth work', color: 'purple' });
    const t0 = await env.api.tabs.get(restored.tabIds[0] as number);
    const t1 = await env.api.tabs.get(restored.tabIds[1] as number);
    expect(t0.groupId).toBe(restored.groupId);
    expect(t1.groupId).toBe(restored.groupId);
    expect(t0.active).toBe(true);
    expect(t1.groupId).not.toBe(TAB_GROUP_ID_NONE);
    expect((await env.db.pages.get(URL_A))?.retrievals).toBe(1);
    expect((await env.db.pages.get(URL_B))?.retrievals).toBe(1);
    expect((await env.db.pages.get('javascript:alert(1)'))?.retrievals).toBe(0);

    expect(
      await restoreStashedGroup(env.api, env.db, 'missing-id', { isPrivate: () => false })
    ).toEqual({
      status: 'not-found',
      id: 'missing-id',
    });

    await env.db.stashedGroups.put({
      id: 'bad-only',
      title: 'Bad',
      color: 'red',
      pageKeys: ['javascript:alert(1)', 'https://missing.example/'],
      stashedAt: env.now(),
    });
    expect(
      await restoreStashedGroup(env.api, env.db, 'bad-only', { isPrivate: () => false })
    ).toEqual({
      status: 'no-valid-pages',
      id: 'bad-only',
      title: 'Bad',
    });
  });

  it('deduplicates pageKeys in stashGroup (kills M9) and restoreStashedGroup, and returns not-found for missing group ids', async () => {
    expect(await stashGroup(env.api, env.db, 9999, opts())).toEqual({
      status: 'not-found',
      groupId: 9999,
    });

    const a = env.api.fake.addTab({ url: URL_A, title: 'Dup 1', active: false });
    const b = env.api.fake.addTab({ url: `${URL_A}/`, title: 'Dup 2', active: false });
    const group = env.api.fake.addGroup([a.id, b.id], { title: 'Dups', color: 'green' });

    const stashed = await stashGroup(env.api, env.db, group.id, opts());
    expect(stashed.status).toBe('stashed');
    if (stashed.status !== 'stashed') throw new Error('expected stashed');
    expect(stashed.stash).toMatchObject({ stashed: 2, alreadySaved: 1 });
    expect(stashed.group.pageKeys).toEqual([URL_A]);

    // Even if a stored StashedGroup row contains duplicate pageKeys, restore opens one tab per page.
    await env.db.stashedGroups.update(stashed.group.id, { pageKeys: [URL_A, URL_A] });
    const restored = await restoreStashedGroup(env.api, env.db, stashed.group.id, {
      isPrivate: () => false,
    });
    expect(restored).toMatchObject({ status: 'restored', restoredCount: 1 });
    if (restored.status === 'restored') expect(restored.tabIds).toHaveLength(1);
    expect((await env.db.pages.get(URL_A))?.retrievals).toBe(1);
  });

  it('rolls back created tabs and leaves retrievals untouched if restoreStashedGroup fails mid-flight (Minor #1)', async () => {
    const a = env.api.fake.addTab({ url: URL_A, title: 'One', active: false });
    const b = env.api.fake.addTab({ url: URL_B, title: 'Two', active: false });
    const group = env.api.fake.addGroup([a.id, b.id], { title: 'Rollback', color: 'orange' });
    const stashed = await stashGroup(env.api, env.db, group.id, opts());
    if (stashed.status !== 'stashed') throw new Error('expected stashed');

    const tabsBefore = (await env.api.tabs.query({})).length;

    // 1. Mid-loop tabs.create failure closes the first created tab and leaves retrievals at 0.
    env.api.fake.failNext('tabs.create', 'create failed', { skip: 1 });
    await expect(
      restoreStashedGroup(env.api, env.db, stashed.group.id, { isPrivate: () => false })
    ).rejects.toThrow('create failed');
    expect(await env.api.tabs.query({})).toHaveLength(tabsBefore);
    expect(await env.api.tabGroups.query({})).toEqual([]);
    expect((await env.db.pages.get(URL_A))?.retrievals).toBe(0);
    expect((await env.db.pages.get(URL_B))?.retrievals).toBe(0);

    // 2. tabGroups.update failure removes both created tabs (auto-pruning the untitled group) and keeps retrievals at 0.
    env.api.fake.failNext('tabGroups.update', 'group update locked');
    await expect(
      restoreStashedGroup(env.api, env.db, stashed.group.id, { isPrivate: () => false })
    ).rejects.toThrow('group update locked');
    expect(await env.api.tabs.query({})).toHaveLength(tabsBefore);
    expect(await env.api.tabGroups.query({})).toEqual([]);
    expect((await env.db.pages.get(URL_A))?.retrievals).toBe(0);
    expect((await env.db.pages.get(URL_B))?.retrievals).toBe(0);
  });
  it('restores into an unfocused target window instead of letting the group move the tabs (M1c follow-up)', async () => {
    const a = env.api.fake.addTab({ url: URL_A, title: 'One', active: false });
    const group = env.api.fake.addGroup([a.id], { title: 'Away', color: 'blue' });
    const stashed = await stashGroup(env.api, env.db, group.id, opts());
    if (stashed.status !== 'stashed') throw new Error('expected stashed');

    const [first] = await env.api.tabs.query({});
    const unfocusedWindow = (first as { windowId: number }).windowId;
    const focused = env.api.fake.addWindow({ focused: true });
    expect(focused.id).not.toBe(unfocusedWindow);

    const restored = await restoreStashedGroup(env.api, env.db, stashed.group.id, {
      windowId: unfocusedWindow,
      isPrivate: () => false,
    });
    if (restored.status !== 'restored') throw new Error('expected restored');
    expect((await env.api.tabGroups.get(restored.groupId)).windowId).toBe(unfocusedWindow);
    for (const id of restored.tabIds) {
      expect((await env.api.tabs.get(id)).windowId).toBe(unfocusedWindow);
    }
  });

  it('restoring a group whose site became private opens the pages but counts no retrieval', async () => {
    const a = env.api.fake.addTab({ url: URL_A, title: 'A', active: false });
    const b = env.api.fake.addTab({ url: URL_B, title: 'B', active: false });
    const group = env.api.fake.addGroup([a.id, b.id], { title: 'G', color: 'red' });
    const stashed = await stashGroup(env.api, env.db, group.id, opts());
    if (stashed.status !== 'stashed') throw new Error('expected stashed');
    const restored = await restoreStashedGroup(env.api, env.db, stashed.group.id, {
      isPrivate: (url) => url === URL_A,
    });
    expect(restored).toMatchObject({ status: 'restored', restoredCount: 2 });
    expect((await env.db.pages.get(URL_A))?.retrievals).toBe(0);
    expect((await env.db.pages.get(URL_B))?.retrievals).toBe(1);
  });

  it('a tabGroups.get failure that is not "no such group" is rethrown, not reported as not-found (kills M47)', async () => {
    const a = env.api.fake.addTab({ url: URL_A, active: false });
    const group = env.api.fake.addGroup([a.id], { title: 'G' });
    env.api.fake.failNext('tabGroups.get', 'tabGroups IPC failure');
    await expect(stashGroup(env.api, env.db, group.id, opts())).rejects.toThrow(
      'tabGroups IPC failure'
    );
    expect(await tabExists(env.api, a.id)).toBe(true);
  });
});
