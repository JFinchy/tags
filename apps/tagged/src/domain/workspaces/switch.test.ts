import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { createSiteRegistry } from '../sites';
import { tagPage } from '../tags/tags';
import { saveWorkspace } from './store';
import {
  clearActiveWorkspace,
  readActiveWorkspace,
  SWITCH_WARNED_KEY,
  switchWorkspace,
} from './switch';

let env: Env;
let sites: ReturnType<typeof createSiteRegistry>;

beforeEach(async () => {
  env = makeEnv();
  sites = createSiteRegistry({ api: env.api, db: env.db, locks: env.locks, now: env.now });
  await sites.ready();
});

afterEach(() => {
  env.close();
});

function deps(overrides: { isPrivate?: (u: string) => boolean } = {}) {
  return {
    api: env.api,
    db: env.db,
    locks: env.locks,
    now: env.now,
    sites,
    isPrivate: overrides.isPrivate ?? (() => false),
    extensionOrigin: 'chrome-extension://test-ext',
  };
}

describe('switchWorkspace', () => {
  it('warns on first switch before moving or closing anything', async () => {
    const win = env.api.fake.addWindow({ focused: true });
    const other = env.api.fake.addTab({
      windowId: win.id,
      url: 'https://other.example/1',
      title: 'Other',
    });
    const ws = await saveWorkspace(
      env.db,
      { name: 'Focus', color: 'blue', include: ['work'], exclude: [] },
      env.now()
    );

    const warn = await switchWorkspace(deps(), ws.id, { windowId: win.id });
    expect(warn.status).toBe('warn');
    expect((await env.api.tabs.get(other.id)).id).toBe(other.id);
    expect(await readActiveWorkspace(env.api)).toBeUndefined();
  });

  it('snapshots first, moves cross-window tabs, stashes non-workspace tabs safely, and keeps pinned/audible/private', async () => {
    await env.api.storage.local.set({ [SWITCH_WARNED_KEY]: true });
    const winA = env.api.fake.addWindow({ focused: true });
    const winB = env.api.fake.addWindow({ focused: false });

    const wsTabInB = env.api.fake.addTab({
      windowId: winB.id,
      url: 'https://work.example/pr',
      title: 'Work PR',
    });
    const regularInA = env.api.fake.addTab({
      windowId: winA.id,
      url: 'https://news.example/1',
      title: 'News',
    });
    const pinnedInA = env.api.fake.addTab({
      windowId: winA.id,
      url: 'https://mail.example/',
      title: 'Pinned Mail',
      pinned: true,
    });
    const audibleInA = env.api.fake.addTab({
      windowId: winA.id,
      url: 'https://music.example/',
      title: 'Playing',
    });
    env.api.fake.setAudible(audibleInA.id, true);
    const privInA = env.api.fake.addTab({
      windowId: winA.id,
      url: 'https://bank.example/',
      title: 'Bank',
    });

    await tagPage(env.db, { url: 'https://work.example/pr', title: 'Work PR' }, ['work'], {
      now: env.now,
    });
    await tagPage(env.db, { url: 'https://work.example/saved', title: 'Saved Doc' }, ['work'], {
      now: env.now,
    });
    const ws = await saveWorkspace(
      env.db,
      { name: 'Work', color: 'green', emoji: '💼', include: ['work'], exclude: [] },
      env.now()
    );

    const res = await switchWorkspace(
      deps({ isPrivate: (u) => u.includes('bank.example') }),
      ws.id,
      { windowId: winA.id }
    );
    expect(res.status).toBe('switched');
    if (res.status !== 'switched') return;

    expect(res.moved).toBe(1);
    expect(res.opened).toBe(1);
    expect(res.stashed).toBe(1);
    expect(res.snapshotId).toBeDefined();
    expect(await env.db.snapshots.count()).toBeGreaterThanOrEqual(1);

    // Moved tab is now in winA; regularInA is closed and bookmarked; pinned/audible/private stayed.
    expect((await env.api.tabs.get(wsTabInB.id)).windowId).toBe(winA.id);
    await expect(env.api.tabs.get(regularInA.id)).rejects.toThrow();
    expect((await env.api.tabs.get(pinnedInA.id)).windowId).toBe(winA.id);
    expect((await env.api.tabs.get(audibleInA.id)).windowId).toBe(winA.id);
    expect((await env.api.tabs.get(privInA.id)).windowId).toBe(winA.id);

    const active = await readActiveWorkspace(env.api);
    expect(active).toMatchObject({ id: ws.id, name: 'Work', color: 'green', emoji: '💼' });
    await clearActiveWorkspace(env.api);
    expect(await readActiveWorkspace(env.api)).toBeUndefined();
  });

  it('leaves non-workspace tab open when bookmark save fails (safe stash path)', async () => {
    await env.api.storage.local.set({ [SWITCH_WARNED_KEY]: true });
    const win = env.api.fake.addWindow({ focused: true });
    const other = env.api.fake.addTab({
      windowId: win.id,
      url: 'https://unsaved.example/page',
      title: 'Unsaved',
    });
    const ws = await saveWorkspace(
      env.db,
      { name: 'Empty', color: 'blue', include: ['work'], exclude: [] },
      env.now()
    );
    const origCreate = env.api.bookmarks.create.bind(env.api.bookmarks);
    env.api.bookmarks.create = async () => {
      throw new Error('bookmark failure');
    };
    try {
      const res = await switchWorkspace(deps(), ws.id, { windowId: win.id });
      expect(res.status).toBe('switched');
      if (res.status === 'switched') expect(res.stashed).toBe(0);
      expect((await env.api.tabs.get(other.id)).url).toBe('https://unsaved.example/page');
    } finally {
      env.api.bookmarks.create = origCreate;
    }
  });

  it('does not move pinned or audible cross-window tabs and keeps fallback tab when switching a second window', async () => {
    await env.api.storage.local.set({ [SWITCH_WARNED_KEY]: true });
    const winA = env.api.fake.addWindow({ focused: true });
    const winB = env.api.fake.addWindow({ focused: false });

    const pinnedInB = env.api.fake.addTab({
      windowId: winB.id,
      url: 'https://work.example/pinned',
      title: 'Pinned Work',
      pinned: true,
    });
    const audibleInB = env.api.fake.addTab({
      windowId: winB.id,
      url: 'https://work.example/call',
      title: 'Call Work',
    });
    env.api.fake.setAudible(audibleInB.id, true);

    await tagPage(env.db, { url: 'https://work.example/pinned', title: 'Pinned Work' }, ['work'], {
      now: env.now,
    });
    await tagPage(env.db, { url: 'https://work.example/call', title: 'Call Work' }, ['work'], {
      now: env.now,
    });

    // Only one regular tab in winA, none matching the workspace.
    const onlyInA = env.api.fake.addTab({
      windowId: winA.id,
      url: 'https://solo.example/page',
      title: 'Solo',
    });
    // Drop the default New Tab created by addWindow so onlyInA is literally the sole tab in winA.
    for (const t of await env.api.tabs.query({ windowId: winA.id })) {
      if (t.id !== onlyInA.id) await env.api.tabs.remove(t.id);
    }

    const ws = await saveWorkspace(
      env.db,
      { name: 'Work', color: 'green', include: ['work'], exclude: [] },
      env.now()
    );

    const res = await switchWorkspace(deps(), ws.id, { windowId: winA.id });
    expect(res.status).toBe('switched');
    if (res.status !== 'switched') return;

    // Pinned and audible tabs in winB stay in winB.
    expect(res.moved).toBe(0);
    expect((await env.api.tabs.get(pinnedInB.id)).windowId).toBe(winB.id);
    expect((await env.api.tabs.get(audibleInB.id)).windowId).toBe(winB.id);
    // winA still survives with a fallback tab even though winB exists.
    const remainingInA = await env.api.tabs.query({ windowId: winA.id });
    expect(remainingInA.length).toBeGreaterThanOrEqual(1);
  });
});
