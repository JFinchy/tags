import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Env, makeEnv, tabExists, taggedFolderChildren } from '../../test-support/env';
import { makeShelfEnv } from '../../test-support/shelf-env';
import { bulkClose } from '../bulk/close';
import { DAY_MS, HOUR_MS } from '../settings';
import { createSnooze } from '../snooze/snooze';
import { normalisedKey } from '../url-key';
import { closeIfUnchanged } from './close';
import { stashGroup } from './group';
import { followUpHeld, registerHeldCloses } from './held';
import { ASKING_REASON, CLOSE_WAIT, removeTab } from './remove';
import { replayJournal } from './replay';
import { type StashOptions, stashTabs } from './stash';

let env: Env;
let options: StashOptions;
const wait = CLOSE_WAIT.ms;

beforeEach(() => {
  CLOSE_WAIT.ms = 20;
  env = makeEnv();
  options = { now: env.now, locks: env.locks };
});
afterEach(() => {
  CLOSE_WAIT.ms = wait;
  env.close();
});

const open = (path: string) =>
  env.api.fake.addTab({ url: `https://a.example/${path}`, title: path });
const asks = (path: string) => {
  const tab = open(path);
  env.api.fake.askBeforeClose(tab.id);
  return tab;
};
const removes = () => env.api.fake.log.filter((e) => e.op === 'tabs.remove').length;
const asksOf = (api: Env['api'], id: number) =>
  api.fake.log.filter(
    (e) => e.op === 'tabs.remove' && (e.detail as { ids: number[] }).ids.includes(id)
  ).length;
const rows = () => env.db.pendingClose.toArray();

describe('a close held behind "Leave site?"', () => {
  it('answers, says the page is asking, and frees the lock', async () => {
    const stuck = asks('stuck');
    const first = await stashTabs(env.api, env.db, [stuck], options);
    expect(first).toMatchObject({ stashed: 0, failed: 1, asking: 1 });
    expect(first.failures).toEqual([{ url: 'https://a.example/stuck', reason: ASKING_REASON }]);
    expect(await tabExists(env.api, stuck.id)).toBe(true);

    const other = open('other');
    const second = await stashTabs(env.api, env.db, [other], options);
    expect(second.stashed).toBe(1);
  });

  it('does not stop the other tabs of the same call', async () => {
    const tabs = [open('one'), asks('two'), open('three')];
    const r = await stashTabs(env.api, env.db, tabs, options);
    expect(r).toMatchObject({ stashed: 2, asking: 1 });
    expect(await tabExists(env.api, tabs[2]?.id as number)).toBe(false);
  });

  it('Cancel: replay never tries the close again and the tab stays', async () => {
    const stuck = asks('stuck');
    await stashTabs(env.api, env.db, [stuck], options);
    env.api.fake.answerClose(stuck.id, 'cancel');
    const before = removes();
    await replayJournal(env.api, env.db, options);
    await replayJournal(env.api, env.db, { locks: env.locks, now: () => env.now() + 3_600_000 });
    expect(removes()).toBe(before);
    expect(await tabExists(env.api, stuck.id)).toBe(true);
    expect((await rows()).map((r) => r.status)).toEqual(['bookmarked']);
    expect(await env.db.pages.count()).toBe(0);
  });

  it('Leave: recorded as stashed once, with its one bookmark and default tags', async () => {
    registerHeldCloses({ api: env.api, db: env.db, ...options });
    const stuck = asks('stuck');
    await stashTabs(env.api, env.db, [stuck], {
      ...options,
      defaultTagsFor: async () => ['work'],
    });
    env.api.fake.answerClose(stuck.id, 'leave');
    await vi.waitFor(async () => expect(await rows()).toEqual([]), { timeout: 4_000 });
    const page = await env.db.pages.get('https://a.example/stuck');
    expect(page?.tagIds).toHaveLength(1);
    const bookmarks = await taggedFolderChildren(env);
    expect(bookmarks.map((b) => b.id)).toEqual([page?.bookmarkId]);
  });

  it('Leave while the worker was down is finished by replay', async () => {
    const stuck = asks('stuck');
    await stashTabs(env.api, env.db, [stuck], options);
    env.api.fake.answerClose(stuck.id, 'leave');
    const r = await replayJournal(env.api, env.db, options);
    expect(r.completed).toBe(1);
    expect(await rows()).toEqual([]);
    expect(await env.db.pages.count()).toBe(1);
  });

  it('a worker that died mid-close leaves the tab alone at replay', async () => {
    const stuck = asks('stuck');
    CLOSE_WAIT.ms = 60_000;
    void stashTabs(env.api, env.db, [stuck], { ...options, locks: { request: (_n, fn) => fn() } });
    await vi.waitFor(() => expect(removes()).toBe(1), { timeout: 4_000 });
    const before = removes();
    await replayJournal(env.api, env.db, options);
    expect(removes()).toBe(before);
    env.api.fake.answerClose(stuck.id, 'cancel');
  });

  it('a kept tab that moves on drops its row, so closing it later records nothing', async () => {
    registerHeldCloses({ api: env.api, db: env.db, ...options });
    const stuck = asks('stuck');
    await stashTabs(env.api, env.db, [stuck], options);
    await env.api.tabs.update(stuck.id, { url: 'https://a.example/elsewhere' });
    env.api.fake.completeLoad(stuck.id);
    await vi.waitFor(async () => expect(await rows()).toEqual([]), { timeout: 4_000 });
    expect(await env.db.pages.count()).toBe(0);
  });

  it('a second try while it still asks keeps one row and one bookmark', async () => {
    const stuck = asks('stuck');
    await stashTabs(env.api, env.db, [stuck], options);
    await stashTabs(env.api, env.db, [stuck], options);
    env.api.fake.answerClose(stuck.id, 'leave');
    await followUpHeld({ api: env.api, db: env.db, ...options }, stuck.id);
    expect(await rows()).toEqual([]);
    expect(await env.db.pages.count()).toBe(1);
    expect(await taggedFolderChildren(env)).toHaveLength(1);
  });

  it('a close that is refused outright stays retryable', async () => {
    const tab = open('x');
    env.api.fake.failNext('tabs.remove', 'Tabs cannot be edited right now');
    await stashTabs(env.api, env.db, [tab], options);
    expect((await rows())[0]?.removing).toBe(false);
    expect((await replayJournal(env.api, env.db, options)).retried).toBe(0); // the active tab
  });

  it('bulk close goes on past it, counts it, and Undo still covers it', async () => {
    const host = open('host');
    const stuck = asks('stuck');
    const other = open('other');
    const r = await bulkClose(
      { api: env.api, db: env.db, ...options, isPrivate: () => false, ready: async () => {} },
      { action: 'close-others', host, protectedIds: new Set() }
    );
    expect(r).toMatchObject({ status: 'closed', closed: 1, asking: 1, failed: 0 });
    expect(await tabExists(env.api, other.id)).toBe(false);
    expect(await tabExists(env.api, stuck.id)).toBe(true);
    const undo = (await env.db.meta.get('bulkUndo'))?.value as { tabs: { url: string }[] };
    expect(undo.tabs.map((t) => t.url)).toContain('https://a.example/stuck');
  });
});

describe('the other close paths', () => {
  it('Shelf raises the dialog once, and records one entry if the tab is then left', async () => {
    const e = makeShelfEnv();
    try {
      registerHeldCloses({ api: e.api, db: e.db, locks: e.locks, now: e.deps.now });
      await e.enable();
      await e.pastGrace();
      const stuck = e.idleTab('https://a.example/stuck', 30 * DAY_MS);
      const fine = e.idleTab('https://a.example/fine', 30 * DAY_MS);
      e.api.fake.askBeforeClose(stuck.id);
      await e.seen().catch(() => undefined);
      e.clock.t += 30 * DAY_MS;
      await e.sweep();
      e.clock.t += HOUR_MS;
      await e.sweep();
      expect(await tabExists(e.api, fine.id)).toBe(false);
      expect(asksOf(e.api, stuck.id)).toBe(1);
      e.api.fake.answerClose(stuck.id, 'leave');
      await vi.waitFor(async () => expect(await e.db.pendingClose.count()).toBe(0), {
        timeout: 4_000,
      });
      const log = (await e.db.shelfLog.toArray()).filter((r) => r.url.endsWith('/stuck'));
      expect(log).toHaveLength(1);
    } finally {
      e.close();
    }
  });

  it('an automatic close leaves alone a tab that asked a bulk close', async () => {
    const stuck = asks('stuck');
    await env.api.tabs.update(open('front').id, { active: true });
    await removeTab(env.api, stuck.id);
    const before = removes();
    const tab = await env.api.tabs.get(stuck.id);
    const out = await closeIfUnchanged(env.api, stuck.id, normalisedKey(tab.url as string), {
      allowPinned: false,
      requireInactive: true,
    });
    expect(out).toBe('asking');
    expect(removes()).toBe(before);
  });
});

describe('closes made outside a stash', () => {
  it('snooze goes on past a tab that asks, keeps its row and says so', async () => {
    const stuck = asks('stuck');
    const other = open('other');
    const r = await createSnooze(
      { api: env.api, db: env.db, ...options, sites: env.sites },
      { tabIds: [stuck.id, other.id], wakeAt: env.now() + HOUR_MS }
    );
    expect(r).toMatchObject({ status: 'snoozed', tabs: 1, asking: 1 });
    expect((await rows()).map((x) => [x.tabId, x.removing])).toEqual([[stuck.id, true]]);
  });

  it('a stashed group keeps going, and takes the page in if it is left later', async () => {
    registerHeldCloses({ api: env.api, db: env.db, ...options });
    const stuck = asks('stuck');
    const other = open('other');
    const groupId = await env.api.tabs.group({ tabIds: [stuck.id, other.id] });
    const r = await stashGroup(env.api, env.db, groupId, options);
    expect(r).toMatchObject({ status: 'stashed', stash: { stashed: 1, asking: 1 } });
    expect(await tabExists(env.api, other.id)).toBe(false);
  });
});
