import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TAB_GROUP_ID_NONE } from '../../platform/chrome-api';
import { getOrCreateSessionId } from '../../platform/session';
import { makeEnv, OTHER_BOOKMARKS, tabExists } from '../../test-support/env';
import { HOUR_MS } from '../settings';
import { createSiteRegistry, type SiteRegistry } from '../sites';
import { setCommitPolls } from '../snapshots';
import { replayJournal } from '../stash';
import {
  cancelSnooze,
  createSnooze,
  listSnoozes,
  MAX_WAKE_ATTEMPTS,
  recoverPendingSnoozes,
  registerSnoozeNotifications,
  SNOOZE_ALARM,
  type SnoozeDeps,
  syncSnoozeAlarm,
  takeBackBadge,
  WAKE_BACKOFF_MIN,
  wakeDueSnoozes,
} from './index';

setCommitPolls(0);

let env: ReturnType<typeof makeEnv>;
let sites: SiteRegistry;
let deps: SnoozeDeps;
let clock: number;
beforeEach(async () => {
  env = makeEnv();
  clock = 50_000_000;
  const now = () => clock;
  sites = createSiteRegistry({ api: env.api, db: env.db, locks: env.locks, now });
  await sites.ready();
  deps = { api: env.api, db: env.db, locks: env.locks, now, sites };
});
afterEach(() => env.close());

const url = (n: string) => `https://example.com/${n}`;
const add = (n: string, props: { pinned?: boolean; active?: boolean } = {}) =>
  env.api.fake.addTab({ url: url(n), title: n, active: props.active ?? false, ...props });
const pageOf = (t: { url?: string; pendingUrl?: string }) => t.url || t.pendingUrl || '';
const openUrls = async () => (await env.api.tabs.query({})).map(pageOf).sort();
const taggedChildren = async () => {
  const other = await env.api.bookmarks.getChildren(OTHER_BOOKMARKS);
  const tagged = other.find((n) => n.title === 'Tagged');
  return tagged ? env.api.bookmarks.getChildren(tagged.id) : [];
};

describe('creating a snooze', () => {
  it('refuses a private tab, and saves nothing', async () => {
    const t = add('a');
    env.api.fake.setIncognito(t.id, true);
    const r = await createSnooze(deps, { tabIds: [t.id], wakeAt: clock + HOUR_MS });
    expect(r).toMatchObject({ status: 'refused' });
    expect(await taggedChildren()).toEqual([]);
    expect(await env.db.snoozes.count()).toBe(0);
  });

  it('a tab found to be private before the first close stops the close', async () => {
    const t = add('a');
    env.api.fake.beforeCall('bookmarks.get', () => env.api.fake.setIncognito(t.id, true));
    const r = await createSnooze(deps, { tabIds: [t.id], wakeAt: clock + HOUR_MS });
    expect(r).toMatchObject({ status: 'refused' });
    expect(await tabExists(env.api, t.id)).toBe(true);
    expect(await env.db.snoozes.count()).toBe(0);
  });

  it('journals, bookmarks and verifies BEFORE the snooze row and the close, in that order', async () => {
    const t = add('a');
    env.api.fake.clearLog();
    const wakeAt = clock + HOUR_MS;
    const r = await createSnooze(deps, { tabIds: [t.id], wakeAt });
    expect(r).toMatchObject({ status: 'snoozed', tabs: 1, wakeAt });
    const ops = env.api.fake.log.filter((l) => l.outcome === 'ok').map((l) => l.op);
    const create = ops.indexOf('bookmarks.create');
    const verify = ops.indexOf('bookmarks.get', create);
    const alarm = ops.indexOf('alarms.create');
    const remove = ops.indexOf('tabs.remove');
    expect(create).toBeGreaterThan(-1);
    expect(verify).toBeGreaterThan(create);
    expect(alarm).toBeGreaterThan(remove); // the alarm follows the close: the row is sleeping by then
    expect(remove).toBeGreaterThan(verify);
    expect(await tabExists(env.api, t.id)).toBe(false);
    expect((await taggedChildren()).map((n) => n.url)).toEqual([url('a')]);
    const [row] = await env.db.snoozes.toArray();
    expect(row).toMatchObject({ status: 'sleeping', wakeAt, items: [{ url: url('a') }] });
    expect(await env.db.pendingClose.count()).toBe(0);
  });

  it('the journal row carries the reason snooze while the tab is still open', async () => {
    const t = add('a');
    let reason: string | undefined;
    env.api.fake.beforeCall('tabs.remove', async () => {
      reason = (await env.db.pendingClose.toArray())[0]?.reason;
    });
    await createSnooze(deps, { tabIds: [t.id], wakeAt: clock + HOUR_MS });
    expect(reason).toBe('snooze');
  });

  it('sets the alarm to the earliest wake time', async () => {
    const a = add('a');
    const b = add('b');
    await createSnooze(deps, { tabIds: [a.id], wakeAt: clock + 5 * HOUR_MS });
    expect((await env.api.alarms.get(SNOOZE_ALARM))?.scheduledTime).toBe(clock + 5 * HOUR_MS);
    await createSnooze(deps, { tabIds: [b.id], wakeAt: clock + 2 * HOUR_MS });
    expect((await env.api.alarms.get(SNOOZE_ALARM))?.scheduledTime).toBe(clock + 2 * HOUR_MS);
  });

  it('refuses a tab on a private site, closing nothing, with a message', async () => {
    await sites.create({ pattern: 'secret.test', private: true });
    const p = env.api.fake.addTab({ url: 'https://secret.test/x', active: false });
    const ok = add('ok');
    const r = await createSnooze(deps, { tabIds: [ok.id, p.id], wakeAt: clock + HOUR_MS });
    expect(r).toMatchObject({ status: 'refused' });
    expect((r as { error: string }).error).toMatch(/private/i);
    expect(await tabExists(env.api, p.id)).toBe(true);
    expect(await tabExists(env.api, ok.id)).toBe(true);
    expect(await env.db.snoozes.count()).toBe(0);
    expect(await taggedChildren()).toEqual([]);
  });

  it('refuses a tab in a shared group, and a shared group as a whole', async () => {
    const a = add('a');
    const b = add('b');
    const g = env.api.fake.addGroup([a.id, b.id], { title: 'team', shared: true });
    const one = await createSnooze(deps, { tabIds: [a.id], wakeAt: clock + HOUR_MS });
    expect(one).toMatchObject({ status: 'refused' });
    expect((one as { error: string }).error).toMatch(/shared/i);
    const whole = await createSnooze(deps, { groupId: g.id, wakeAt: clock + HOUR_MS });
    expect(whole).toMatchObject({ status: 'refused' });
    expect(await tabExists(env.api, a.id)).toBe(true);
    expect(await env.db.snoozes.count()).toBe(0);
  });

  it('refuses when the group list cannot be read (fails toward leaving tabs alone)', async () => {
    const a = add('a');
    env.api.fake.failNext('tabGroups.query');
    expect(await createSnooze(deps, { tabIds: [a.id], wakeAt: clock + HOUR_MS })).toMatchObject({
      status: 'refused',
    });
    expect(await tabExists(env.api, a.id)).toBe(true);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, 1e18, -5])('refuses wakeAt %s', async (wakeAt) => {
    const a = add('a');
    expect(await createSnooze(deps, { tabIds: [a.id], wakeAt })).toMatchObject({
      status: 'refused',
    });
    expect(await tabExists(env.api, a.id)).toBe(true);
  });

  it('refuses non-web pages and private windows', async () => {
    const c = env.api.fake.addTab({ url: 'chrome://settings', active: false });
    expect(await createSnooze(deps, { tabIds: [c.id], wakeAt: clock + HOUR_MS })).toMatchObject({
      status: 'refused',
    });
    const i = env.api.fake.addTab({ url: url('i'), active: false });
    env.api.fake.setIncognito(i.id, true);
    expect(await createSnooze(deps, { tabIds: [i.id], wakeAt: clock + HOUR_MS })).toMatchObject({
      status: 'refused',
    });
  });

  it('a tab that navigates between the bookmark and the close stays open and nothing is saved as asleep', async () => {
    const t = add('a');
    // The first bookmarks.get is the verify read: after the bookmark exists, before the close.
    env.api.fake.beforeCall('bookmarks.get', async () => {
      await env.api.tabs.update(t.id, { url: url('moved') });
      env.api.fake.completeLoad(t.id);
    });
    const r = await createSnooze(deps, { tabIds: [t.id], wakeAt: clock + HOUR_MS });
    expect(r.status).toBe('failed');
    expect(await tabExists(env.api, t.id)).toBe(true);
    expect(await env.db.snoozes.count()).toBe(0);
    expect(await env.api.alarms.get(SNOOZE_ALARM)).toBeUndefined();
  });

  it('when the first close fails and nothing is closed, the prepared journal rows are abandoned', async () => {
    const a = add('a');
    const b = add('b');
    env.api.fake.failNext('tabs.remove', 'close refused');
    const r = await createSnooze(deps, { tabIds: [a.id, b.id], wakeAt: clock + HOUR_MS });
    expect(r).toMatchObject({ status: 'failed' });
    expect(await tabExists(env.api, a.id)).toBe(true);
    expect(await tabExists(env.api, b.id)).toBe(true);
    expect(await env.db.snoozes.count()).toBe(0);
    // Both tabs stay open and bookmarked, so their journal rows must go: a leftover
    // `bookmarked` row would make replay raise "no snooze refers to this tab" attention
    // for tabs that are simply still open.
    expect(await env.db.pendingClose.count()).toBe(0);
    expect((await taggedChildren()).map((n) => n.url).sort()).toEqual([url('a'), url('b')]);
    const replay = await replayJournal(env.api, env.db, { now: () => clock, locks: env.locks });
    expect(replay.needsAttention).toEqual([]);
  });

  it('a group becoming shared after the first check stops the close (everything re-read before any close)', async () => {
    const a = add('a');
    const b = add('b');
    const g = env.api.fake.addGroup([a.id, b.id], { title: 'mine' });
    env.api.fake.beforeCall('bookmarks.get', () => env.api.fake.setGroupShared(g.id, true), {
      skip: 1,
    });
    const r = await createSnooze(deps, { groupId: g.id, wakeAt: clock + HOUR_MS });
    expect(r.status).toBe('refused');
    expect(await tabExists(env.api, a.id)).toBe(true);
    expect(await tabExists(env.api, b.id)).toBe(true);
    expect(await env.db.snoozes.count()).toBe(0);
  });
});

describe('waking', () => {
  async function snoozed(...names: string[]) {
    const tabs = names.map((n) => add(n));
    await createSnooze(deps, { tabIds: tabs.map((t) => t.id), wakeAt: clock + HOUR_MS });
    return tabs;
  }

  it('does nothing before the time and brings the tabs back, inactive, at it', async () => {
    await snoozed('a');
    expect(await wakeDueSnoozes(deps)).toMatchObject({ woken: 0, reopened: 0 });
    expect(await openUrls()).not.toContain(url('a'));
    clock += HOUR_MS;
    const r = await wakeDueSnoozes(deps);
    expect(r).toMatchObject({ woken: 1, reopened: 1 });
    const back = (await env.api.tabs.query({})).find((t) => pageOf(t) === url('a'));
    expect(back?.active).toBe(false);
    const [row] = await env.db.snoozes.toArray();
    expect(row).toMatchObject({ status: 'woken', reopened: 1 });
    expect((await taggedChildren()).map((n) => n.url)).toEqual([url('a')]); // the bookmark stays
  });

  it('due on worker start: a snooze whose time passed while the browser was closed wakes at once', async () => {
    await snoozed('a');
    clock += 30 * 24 * HOUR_MS;
    expect(await wakeDueSnoozes(deps)).toMatchObject({ woken: 1 });
  });

  it('waking twice is a no-op: nothing opens a second time', async () => {
    await snoozed('a', 'b');
    clock += HOUR_MS;
    await wakeDueSnoozes(deps);
    const count = (await env.api.tabs.query({})).length;
    // Even if the pages were closed again, a woken snooze never reopens them.
    for (const t of await env.api.tabs.query({})) {
      if (pageOf(t) === url('a')) await env.api.tabs.remove(t.id);
    }
    expect(await wakeDueSnoozes(deps)).toMatchObject({ woken: 0, reopened: 0 });
    expect((await env.api.tabs.query({})).length).toBe(count - 1);
  });

  it('two wakes at the same moment (alarm and worker start) open each page once', async () => {
    await snoozed('a', 'b');
    clock += HOUR_MS;
    await Promise.all([wakeDueSnoozes(deps), wakeDueSnoozes(deps)]);
    const urls = await openUrls();
    expect(urls.filter((u) => u === url('a'))).toHaveLength(1);
    expect(urls.filter((u) => u === url('b'))).toHaveLength(1);
  });

  it('a cancel that lands between the due list and the wake is honoured (status re-check)', async () => {
    await snoozed('a');
    clock += HOUR_MS;
    // The due list is already built when the person cancels; the wake re-reads the status
    // and must leave the row (and its closed tab) exactly as cancel left it.
    const rawGet = env.db.snoozes.get.bind(env.db.snoozes) as (
      key: string
    ) => Promise<{ status: string } | undefined>;
    vi.spyOn(env.db.snoozes, 'get').mockImplementationOnce((async (id: unknown) => {
      await env.db.snoozes.update(id as string, { status: 'cancelled' });
      return rawGet(id as string);
    }) as typeof env.db.snoozes.get);
    const r = await wakeDueSnoozes(deps);
    expect(r).toMatchObject({ woken: 0, reopened: 0 });
    expect(await openUrls()).not.toContain(url('a'));
    const [row] = await env.db.snoozes.toArray();
    expect(row).toMatchObject({ status: 'cancelled' });
    // Cancel always leaves the bookmark; a race must not change that.
    expect((await taggedChildren()).map((n) => n.url)).toEqual([url('a')]);
  });

  it('a crash in the middle of a wake does not reopen twice', async () => {
    await snoozed('a', 'b', 'c');
    clock += HOUR_MS;
    // The worker dies after the second page opened: the row stays `waking`.
    env.api.fake.failNext('tabs.create', 'worker killed', { skip: 2 });
    env.api.fake.failNext('tabs.create', 'worker killed', { skip: 0 });
    const first = await wakeDueSnoozes(deps);
    expect(first.woken).toBe(0);
    expect((await env.db.snoozes.toArray())[0]?.status).toBe('waking');
    expect((await openUrls()).filter((u) => u.startsWith('https://example.com/'))).toHaveLength(2);
    // The next run (the backed-off alarm, or a worker start) finishes the job and opens only the missing page.
    clock += 2 * 60_000;
    const second = await wakeDueSnoozes(deps);
    expect(second).toMatchObject({ woken: 1 });
    const urls = await openUrls();
    for (const n of ['a', 'b', 'c']) expect(urls.filter((u) => u === url(n))).toHaveLength(1);
    expect((await env.db.snoozes.toArray())[0]).toMatchObject({ status: 'woken' });
  });

  it('skips a page that is already open (strict key) and still finishes the snooze', async () => {
    await snoozed('a', 'b');
    add('a'); // the person opened it again meanwhile
    clock += HOUR_MS;
    const r = await wakeDueSnoozes(deps);
    expect(r).toMatchObject({ woken: 1, reopened: 1 });
    expect((await openUrls()).filter((u) => u === url('a'))).toHaveLength(1);
  });

  it('a page differing only by query is NOT the same page: strict key', async () => {
    await snoozed('a');
    env.api.fake.addTab({ url: `${url('a')}?x=1`, active: false });
    clock += HOUR_MS;
    expect(await wakeDueSnoozes(deps)).toMatchObject({ reopened: 1 });
  });

  it('reopens in the original window while it exists, else wherever the browser puts it', async () => {
    const keep = env.api.fake.addWindow({ focused: false });
    const t = env.api.fake.addTab({ windowId: keep.id, url: url('w'), active: false });
    await createSnooze(deps, { tabIds: [t.id], wakeAt: clock + HOUR_MS });
    clock += HOUR_MS;
    await wakeDueSnoozes(deps);
    expect((await env.api.tabs.query({})).find((x) => pageOf(x) === url('w'))?.windowId).toBe(
      keep.id
    );

    const gone = env.api.fake.addWindow({ focused: false });
    const t2 = env.api.fake.addTab({ windowId: gone.id, url: url('x'), active: false });
    await createSnooze(deps, { tabIds: [t2.id], wakeAt: clock + HOUR_MS });
    await env.api.windows.remove(gone.id);
    clock += HOUR_MS;
    await wakeDueSnoozes(deps);
    const back = (await env.api.tabs.query({})).find((x) => pageOf(x) === url('x'));
    expect(back).toBeDefined();
    expect(back?.windowId).not.toBe(gone.id);
  });

  it('recreates a snoozed group with its title and colour', async () => {
    const a = add('a');
    const b = add('b');
    const g = env.api.fake.addGroup([a.id, b.id], { title: 'Research', color: 'red' });
    const r = await createSnooze(deps, { groupId: g.id, wakeAt: clock + HOUR_MS });
    expect(r).toMatchObject({ status: 'snoozed', tabs: 2, group: 'Research' });
    clock += HOUR_MS;
    await wakeDueSnoozes(deps);
    const back = (await env.api.tabs.query({})).filter((t) => pageOf(t).includes('example.com/'));
    const gid = back[0]?.groupId as number;
    expect(back.every((t) => t.groupId === gid)).toBe(true);
    expect(await env.api.tabGroups.get(gid)).toMatchObject({ title: 'Research', color: 'red' });
  });

  it('pages come back lazily: discarded once their URL committed', async () => {
    await snoozed('a');
    clock += HOUR_MS;
    await wakeDueSnoozes(deps);
    const back = (await env.api.tabs.query({})).find((t) => pageOf(t) === url('a'));
    expect(back?.discarded === true || back?.status === 'unloaded').toBe(true);
    expect(env.api.fake.ops()).toContain('tabs.discard');
  });

  it('syncs the alarm after a wake: cleared when nothing is left, else the next one', async () => {
    const a = add('a');
    const b = add('b');
    await createSnooze(deps, { tabIds: [a.id], wakeAt: clock + HOUR_MS });
    await createSnooze(deps, { tabIds: [b.id], wakeAt: clock + 3 * HOUR_MS });
    clock += HOUR_MS;
    await wakeDueSnoozes(deps);
    expect((await env.api.alarms.get(SNOOZE_ALARM))?.scheduledTime).toBe(clock + 2 * HOUR_MS);
    clock += 2 * HOUR_MS;
    await wakeDueSnoozes(deps);
    expect(await env.api.alarms.get(SNOOZE_ALARM)).toBeUndefined();
  });

  it('"Wake now" wakes a snooze before its time', async () => {
    await snoozed('a');
    const [row] = await env.db.snoozes.toArray();
    expect(await wakeDueSnoozes(deps, { ids: [row?.id as string] })).toMatchObject({ woken: 1 });
    expect(await openUrls()).toContain(url('a'));
  });

  it('a failed "Wake now" on a not-yet-due row retries at the backoff, not at its wake time', async () => {
    await snoozed('a'); // wakeAt is an hour away
    const [row] = await env.db.snoozes.toArray();
    const broken = {
      ...deps,
      api: {
        ...env.api,
        tabs: {
          ...env.api.tabs,
          create: async () => {
            throw new Error('no window');
          },
        },
      },
    } as SnoozeDeps;
    expect(await wakeDueSnoozes(broken, { ids: [row?.id as string] })).toMatchObject({ woken: 0 });
    const failed = (await env.db.snoozes.toArray())[0];
    expect(failed).toMatchObject({ status: 'waking', attempts: 1 });
    expect(failed?.nextAttemptAt).toBe(clock + 60_000); // the 1-min backoff, long before wakeAt
    // The alarm points at the backoff: a waking row is due on nextAttemptAt alone.
    expect((await env.api.alarms.get(SNOOZE_ALARM))?.scheduledTime).toBe(clock + 60_000);
    clock += 60_000; // still ~59 min before wakeAt
    expect(await wakeDueSnoozes(deps)).toMatchObject({ woken: 1, reopened: 1 });
    expect((await env.db.snoozes.toArray())[0]).toMatchObject({ status: 'woken' });
  });
});

describe('notifications', () => {
  async function sleepAndWake(n: number) {
    const tabs = Array.from({ length: n }, (_, i) => add(`n${i}`));
    await createSnooze(deps, { tabIds: tabs.map((t) => t.id), wakeAt: clock + HOUR_MS });
    clock += HOUR_MS;
    return wakeDueSnoozes(deps);
  }

  it('with the permission: one notification, "3 tabs are back", and no badge', async () => {
    env.api.fake.setPermission('notifications', true);
    const r = await sleepAndWake(3);
    expect(r.notified).toBe(true);
    expect(env.api.fake.notifications.shown()).toHaveLength(1);
    expect(env.api.fake.notifications.shown()[0]?.message).toBe('3 tabs are back');
    expect(await takeBackBadge(env.db)).toBe(0);
  });

  it('a single tab reads "1 tab is back"', async () => {
    env.api.fake.setPermission('notifications', true);
    await sleepAndWake(1);
    expect(env.api.fake.notifications.shown()[0]?.message).toBe('1 tab is back');
  });

  it('without the permission: no notification, tabs reopen quietly, the badge counts once', async () => {
    env.api.fake.setPermission('notifications', false);
    const r = await sleepAndWake(2);
    expect(r.notified).toBe(false);
    expect(env.api.fake.notifications.shown()).toHaveLength(0);
    expect(await openUrls()).toEqual(expect.arrayContaining([url('n0'), url('n1')]));
    expect(await takeBackBadge(env.db)).toBe(2);
    expect(await takeBackBadge(env.db)).toBe(0); // shown once, then gone
  });

  it('without the permission Tagged does not even try to notify', async () => {
    env.api.fake.setPermission('notifications', false);
    let tried = 0;
    const spy = {
      ...env.api,
      notifications: {
        ...env.api.notifications,
        create: async (...a: Parameters<typeof env.api.notifications.create>) => {
          tried += 1;
          return env.api.notifications.create(...a);
        },
      },
    } as typeof env.api;
    deps = { ...deps, api: spy };
    await sleepAndWake(1);
    expect(tried).toBe(0);
  });

  it('a notification that fails falls back to the badge', async () => {
    env.api.fake.setPermission('notifications', true);
    const broken = {
      ...env.api,
      notifications: {
        ...env.api.notifications,
        create: async () => {
          throw new Error('no');
        },
      },
    } as typeof env.api;
    deps = { ...deps, api: broken };
    await sleepAndWake(1);
    expect(await takeBackBadge(env.db)).toBe(1);
  });

  it('clicking the notification focuses the window the tabs came back to', async () => {
    env.api.fake.setPermission('notifications', true);
    const w = env.api.fake.addWindow({ focused: false });
    const t = env.api.fake.addTab({ windowId: w.id, url: url('c'), active: false });
    await createSnooze(deps, { tabIds: [t.id], wakeAt: clock + HOUR_MS });
    clock += HOUR_MS;
    const stop = registerSnoozeNotifications(env.api);
    await wakeDueSnoozes(deps);
    const shown = env.api.fake.notifications.shown()[0];
    env.api.fake.notifications.click(shown?.id as string);
    await new Promise((r) => setTimeout(r, 10));
    expect((await env.api.windows.get(w.id)).focused).toBe(true);
    stop();
  });
});

describe('cancelling and listing', () => {
  it('cancel keeps the bookmark, never wakes, and clears the alarm', async () => {
    const a = add('a');
    await createSnooze(deps, { tabIds: [a.id], wakeAt: clock + HOUR_MS });
    const [row] = await listSnoozes(env.db);
    expect(await cancelSnooze(deps, row?.id as string)).toBe('cancelled');
    clock += 2 * HOUR_MS;
    expect(await wakeDueSnoozes(deps)).toMatchObject({ woken: 0 });
    expect(await openUrls()).not.toContain(url('a'));
    expect((await taggedChildren()).map((n) => n.url)).toEqual([url('a')]);
    expect(await env.api.alarms.get(SNOOZE_ALARM)).toBeUndefined();
    expect(await listSnoozes(env.db)).toEqual([]);
    expect(await cancelSnooze(deps, row?.id as string)).toBe('not-found');
  });

  it('lists sleeping snoozes soonest first', async () => {
    const a = add('a');
    const b = add('b');
    await createSnooze(deps, { tabIds: [a.id], wakeAt: clock + 5 * HOUR_MS });
    await createSnooze(deps, { tabIds: [b.id], wakeAt: clock + HOUR_MS });
    expect((await listSnoozes(env.db)).map((r) => r.items[0]?.url)).toEqual([url('b'), url('a')]);
  });

  it('syncSnoozeAlarm is idempotent and recomputes from stored rows', async () => {
    const a = add('a');
    await createSnooze(deps, { tabIds: [a.id], wakeAt: clock + HOUR_MS });
    await env.api.alarms.clear(SNOOZE_ALARM);
    await syncSnoozeAlarm(deps);
    await syncSnoozeAlarm(deps);
    expect((await env.api.alarms.get(SNOOZE_ALARM))?.scheduledTime).toBe(clock + HOUR_MS);
  });
});

describe('a reopened tab never joins a group (Chrome puts a tab created inside one into it)', () => {
  it('wake: a shared group made over the old index meanwhile is left exactly as it was', async () => {
    const p = add('p');
    const a = add('a');
    const q = add('q');
    await createSnooze(deps, { tabIds: [a.id], wakeAt: clock + HOUR_MS });
    const g = env.api.fake.addGroup([p.id, q.id], { title: 'team', shared: true });
    clock += HOUR_MS;
    await wakeDueSnoozes(deps);
    const back = (await env.api.tabs.query({})).find((t) => pageOf(t) === url('a'));
    expect(back).toBeDefined();
    expect(back?.groupId).toBe(TAB_GROUP_ID_NONE);
    expect((await env.api.tabs.query({ groupId: g.id })).map((t) => t.id)).toEqual([p.id, q.id]);
    expect(
      env.api.fake.log.some((e) => e.op === 'tabs.create' && 'index' in (e.detail as object))
    ).toBe(false);
  });
});

describe('creating a snooze survives a crash at every step (item: row first, pending)', () => {
  it('writes the snooze row as pending before the first bookmark, and sleeping only after the close', async () => {
    const t = add('a');
    const seen: Record<string, string | undefined> = {};
    env.api.fake.beforeCall('bookmarks.create', async () => {
      seen.beforeBookmark = (await env.db.snoozes.toArray())[0]?.status;
    });
    env.api.fake.beforeCall('tabs.remove', async () => {
      seen.beforeClose = (await env.db.snoozes.toArray())[0]?.status;
    });
    await createSnooze(deps, { tabIds: [t.id], wakeAt: clock + HOUR_MS });
    expect(seen).toEqual({ beforeBookmark: 'pending', beforeClose: 'pending' });
    expect((await env.db.snoozes.toArray())[0]?.status).toBe('sleeping');
  });

  /** A snooze interrupted after the journal rows and bookmarks, before the close. */
  async function interrupted(names: string[]) {
    const tabs = names.map((n) => add(n));
    const sessionId = await getOrCreateSessionId(env.api);
    const folder = await env.api.bookmarks.create({ parentId: OTHER_BOOKMARKS, title: 'Tagged' });
    await env.db.meta.put({ key: 'taggedFolderId', value: folder.id });
    return { tabs, sessionId, folder };
  }

  it('a journal row with reason snooze but no snooze row never closes its tab', async () => {
    const t = add('orphan');
    const sessionId = await getOrCreateSessionId(env.api);
    const bm = await env.api.bookmarks.create({ title: 'orphan', url: url('orphan') });
    await env.db.pendingClose.put({
      key: `${sessionId}|${t.id}`,
      sessionId,
      tabId: t.id,
      normalisedUrl: url('orphan'),
      url: url('orphan'),
      title: 'orphan',
      reason: 'snooze',
      status: 'bookmarked',
      bookmarkId: bm.id,
      createdAt: clock,
      updatedAt: clock,
    });
    await replayJournal(env.api, env.db, { now: () => clock, locks: env.locks });
    expect(await tabExists(env.api, t.id)).toBe(true);
    expect((await env.db.pendingClose.toArray())[0]).toMatchObject({ status: 'failed' });
  });

  it('a pending snooze row finishes the close in replay, then recovery makes it sleeping', async () => {
    const { tabs, sessionId } = await interrupted(['a', 'b']);
    await env.db.snoozes.put({
      id: 's1',
      wakeAt: clock + HOUR_MS,
      createdAt: clock,
      sessionId,
      status: 'pending',
      items: tabs.map((t, i) => ({
        url: t.url as string,
        title: `t${i}`,
        pinned: false,
        index: t.index,
        tabId: t.id,
      })),
    });
    for (const t of tabs) {
      const bm = await env.api.bookmarks.create({ title: 'x', url: t.url as string });
      await env.db.pendingClose.put({
        key: `${sessionId}|${t.id}`,
        sessionId,
        tabId: t.id,
        normalisedUrl: t.url as string,
        url: t.url as string,
        title: 'x',
        reason: 'snooze',
        status: 'bookmarked',
        bookmarkId: bm.id,
        createdAt: clock,
        updatedAt: clock,
      });
    }
    await replayJournal(env.api, env.db, { now: () => clock, locks: env.locks });
    expect(await openUrls()).not.toContain(url('a'));
    await recoverPendingSnoozes(deps);
    expect((await env.db.snoozes.get('s1'))?.status).toBe('sleeping');
    expect((await env.api.alarms.get(SNOOZE_ALARM))?.scheduledTime).toBe(clock + HOUR_MS);
    clock += HOUR_MS;
    expect(await wakeDueSnoozes(deps)).toMatchObject({ woken: 1, reopened: 2 });
  });

  it('a pending row whose tabs are all still open is deleted: nothing was closed, nothing sleeps', async () => {
    const { tabs, sessionId } = await interrupted(['a']);
    await env.db.snoozes.put({
      id: 's1',
      wakeAt: clock + HOUR_MS,
      createdAt: clock,
      sessionId,
      status: 'pending',
      items: [
        { url: tabs[0]?.url as string, title: 'a', pinned: false, index: 1, tabId: tabs[0]?.id },
      ],
    });
    await recoverPendingSnoozes(deps);
    expect(await env.db.snoozes.count()).toBe(0);
    expect(await tabExists(env.api, tabs[0]?.id as number)).toBe(true);
  });

  it('a pending row where only one tab closed keeps just that one, sleeping', async () => {
    const { tabs, sessionId } = await interrupted(['a', 'b']);
    await env.db.snoozes.put({
      id: 's1',
      wakeAt: clock + HOUR_MS,
      createdAt: clock,
      sessionId,
      status: 'pending',
      items: tabs.map((t) => ({
        url: t.url as string,
        title: 't',
        pinned: false,
        index: t.index,
        tabId: t.id,
      })),
    });
    await env.api.tabs.remove(tabs[0]?.id as number);
    await recoverPendingSnoozes(deps);
    const row = await env.db.snoozes.get('s1');
    expect(row?.status).toBe('sleeping');
    expect(row?.items.map((i) => i.url)).toEqual([url('a')]);
  });

  it('recovery matches the tab by id, not by URL: a copy of the page open elsewhere does not drop the row', async () => {
    const { tabs, sessionId } = await interrupted(['a']);
    await env.db.snoozes.put({
      id: 's1',
      wakeAt: clock + HOUR_MS,
      createdAt: clock,
      sessionId,
      status: 'pending',
      items: [{ url: url('a'), title: 'a', pinned: false, index: 1, tabId: tabs[0]?.id as number }],
    });
    await env.api.tabs.remove(tabs[0]?.id as number);
    env.api.fake.addTab({ url: url('a'), active: false }); // the same page, another tab
    await recoverPendingSnoozes(deps);
    // The snoozed tab really closed, so the row must sleep even though its URL is open:
    // dropping it would silently lose the wake.
    expect((await env.db.snoozes.get('s1'))?.status).toBe('sleeping');
    clock += HOUR_MS;
    // The wake skips the copy that is already open (strict key) instead of opening a second one.
    expect(await wakeDueSnoozes(deps)).toMatchObject({ woken: 1, reopened: 0 });
    expect((await openUrls()).filter((u) => u === url('a'))).toHaveLength(1);
  });

  it('recovery drops the row when its tab is still open, even though the tab has navigated', async () => {
    const { tabs, sessionId } = await interrupted(['a']);
    await env.db.snoozes.put({
      id: 's1',
      wakeAt: clock + HOUR_MS,
      createdAt: clock,
      sessionId,
      status: 'pending',
      items: [{ url: url('a'), title: 'a', pinned: false, index: 1, tabId: tabs[0]?.id as number }],
    });
    await env.api.tabs.update(tabs[0]?.id as number, { url: url('moved') });
    env.api.fake.completeLoad(tabs[0]?.id as number);
    await recoverPendingSnoozes(deps);
    // The tab never closed: nothing to sleep, and waking later must not reopen url('a')
    // alongside the navigated tab.
    expect(await env.db.snoozes.count()).toBe(0);
    expect(await tabExists(env.api, tabs[0]?.id as number)).toBe(true);
  });

  it('a pending row from an earlier browser session still sleeps: tab ids mean nothing across sessions', async () => {
    await env.db.snoozes.put({
      id: 's1',
      wakeAt: clock + HOUR_MS,
      createdAt: clock,
      sessionId: 'an-earlier-session',
      status: 'pending',
      items: [{ url: url('a'), title: 'a', pinned: false, index: 1, tabId: 999_999 }],
    });
    env.api.fake.addTab({ url: url('a'), active: false });
    await recoverPendingSnoozes(deps);
    // URL presence proves nothing when the tab ids come from another session; fail toward
    // keeping the wake (a strict-key wake will skip the page that is already open).
    expect((await env.db.snoozes.get('s1'))?.status).toBe('sleeping');
  });

  it('a worker kill before the snooze row is promoted still wakes the tabs (crash after the close)', async () => {
    const t = add('a');
    // The close succeeds, then the "worker dies": the row update to sleeping fails.
    const realUpdate = env.db.snoozes.update.bind(env.db.snoozes);
    let died = false;
    env.db.snoozes.update = ((...a: Parameters<typeof realUpdate>) => {
      if (!died && (a[1] as { status?: string })?.status === 'sleeping') {
        died = true;
        return Promise.reject(new Error('worker killed'));
      }
      return realUpdate(...a);
    }) as typeof realUpdate;
    await createSnooze(deps, { tabIds: [t.id], wakeAt: clock + HOUR_MS });
    expect(await tabExists(env.api, t.id)).toBe(false);
    expect((await env.db.snoozes.toArray())[0]?.status).toBe('pending');
    env.db.snoozes.update = realUpdate;
    await recoverPendingSnoozes(deps);
    expect((await env.db.snoozes.toArray())[0]?.status).toBe('sleeping');
    clock += HOUR_MS;
    expect(await wakeDueSnoozes(deps)).toMatchObject({ woken: 1 });
  });
});

describe('a wake retried after a crash only fills the gaps (per-item progress)', () => {
  async function groupSnooze() {
    const tabs = ['a', 'b', 'c'].map((n) => add(n));
    const g = env.api.fake.addGroup(
      tabs.map((t) => t.id),
      { title: 'R', color: 'red' }
    );
    await createSnooze(deps, { groupId: g.id, wakeAt: clock + HOUR_MS });
    clock += HOUR_MS;
  }

  it('does not reopen a tab the person closed in between, regroups, discards and notifies once', async () => {
    env.api.fake.setPermission('notifications', true);
    await groupSnooze();
    // The worker dies while opening the third tab (the 3rd tabs.create fails).
    env.api.fake.failNext('tabs.create', 'worker killed', { skip: 2 });
    env.api.fake.failNext('tabs.create', 'worker killed', { skip: 0 });
    const first = await wakeDueSnoozes(deps);
    expect(first.woken).toBe(0);
    expect(env.api.fake.notifications.shown()).toHaveLength(0);
    const [row] = await env.db.snoozes.toArray();
    expect(row?.items.filter((i) => i.openedAt !== undefined)).toHaveLength(2);
    // The person closes b before the retry.
    const b = (await env.api.tabs.query({})).find((t) => pageOf(t) === url('b'));
    await env.api.tabs.remove(b?.id as number);
    clock += 10 * 60_000;
    const second = await wakeDueSnoozes(deps);
    expect(second.woken).toBe(1);
    const urls = await openUrls();
    expect(urls.filter((u) => u === url('b'))).toHaveLength(0);
    expect(urls.filter((u) => u === url('a'))).toHaveLength(1);
    expect(urls.filter((u) => u === url('c'))).toHaveLength(1);
    const back = (await env.api.tabs.query({})).filter((t) =>
      [url('a'), url('c')].includes(pageOf(t))
    );
    expect(new Set(back.map((t) => t.groupId)).size).toBe(1);
    expect(back[0]?.groupId).not.toBe(TAB_GROUP_ID_NONE);
    expect(back.every((t) => t.discarded === true || t.status === 'unloaded')).toBe(true);
    expect(env.api.fake.notifications.shown()).toHaveLength(1);
  });
});

describe('the regroup step never yanks a tab the person closed or grouped meanwhile', () => {
  // The wake reopens the snoozed tabs under NEW ids, so both the hook and the assertions
  // find them by URL — the original ids died with createSnooze.
  const openTab = async (n: string) =>
    (await env.api.tabs.query({})).find((t) => pageOf(t) === url(n));

  it('a tab the person closed while the wake was opening the rest does not skip the regroup', async () => {
    const a = add('a');
    const b = add('b');
    const g = env.api.fake.addGroup([a.id, b.id], { title: 'R', color: 'red' });
    await createSnooze(deps, { groupId: g.id, wakeAt: clock + HOUR_MS });
    clock += HOUR_MS;
    // While the wake reopens b (2nd tabs.create), the person closes the tab it reopened for a.
    // `live` holds a's stale entry: without the re-read before `tabs.group`, the stale id makes
    // the whole group call throw and b is left ungrouped while the wake still reports finished.
    env.api.fake.beforeCall(
      'tabs.create',
      async () => {
        const aNow = await openTab('a');
        if (aNow) await env.api.tabs.remove(aNow.id);
      },
      { skip: 1 }
    );
    expect(await wakeDueSnoozes(deps)).toMatchObject({ woken: 1 });
    expect(await openTab('a')).toBeUndefined();
    const bNow = await openTab('b');
    expect(bNow?.groupId).not.toBe(TAB_GROUP_ID_NONE);
  });

  it('the regroup never pulls a tab the person grouped meanwhile out of their group', async () => {
    const a = add('a');
    const b = add('b');
    const g = env.api.fake.addGroup([a.id, b.id], { title: 'R', color: 'red' });
    await createSnooze(deps, { groupId: g.id, wakeAt: clock + HOUR_MS });
    clock += HOUR_MS;
    // While the wake reopens b (2nd tabs.create), the person groups the reopened a into a
    // group of their own. The filter before the regroup must leave it there.
    let mine: number | undefined;
    env.api.fake.beforeCall(
      'tabs.create',
      async () => {
        const aNow = await openTab('a');
        if (aNow && mine === undefined)
          mine = env.api.fake.addGroup([aNow.id], { title: 'mine' }).id;
      },
      { skip: 1 }
    );
    expect(await wakeDueSnoozes(deps)).toMatchObject({ woken: 1 });
    const aNow = await openTab('a');
    expect(aNow?.groupId).toBe(mine); // the person's group wins over the wake's regroup
    const bNow = await openTab('b');
    expect(bNow?.groupId).not.toBe(mine);
    expect(bNow?.groupId).not.toBe(TAB_GROUP_ID_NONE);
  });

  it('a tab the person pins while the wake is opening the rest stays pinned and out of the group', async () => {
    const a = add('a');
    const b = add('b');
    const g = env.api.fake.addGroup([a.id, b.id], { title: 'R', color: 'red' });
    await createSnooze(deps, { groupId: g.id, wakeAt: clock + HOUR_MS });
    clock += HOUR_MS;
    // While the wake reopens b (2nd tabs.create), the person pins the reopened a. `tabs.group`
    // would unpin it (Chrome behaviour, contract-pinned), so the fresh read must skip it.
    env.api.fake.beforeCall(
      'tabs.create',
      async () => {
        const aNow = await openTab('a');
        if (aNow) await env.api.tabs.update(aNow.id, { pinned: true });
      },
      { skip: 1 }
    );
    expect(await wakeDueSnoozes(deps)).toMatchObject({ woken: 1 });
    const aNow = await openTab('a');
    expect(aNow?.pinned).toBe(true);
    expect(aNow?.groupId).toBe(TAB_GROUP_ID_NONE);
    const bNow = await openTab('b');
    expect(bNow?.groupId).not.toBe(TAB_GROUP_ID_NONE);
  });

  it('a retry rejoins the wake group the first attempt made instead of building a second one', async () => {
    const a = add('a');
    const b = add('b');
    const g = env.api.fake.addGroup([a.id, b.id], { title: 'R', color: 'red' });
    await createSnooze(deps, { groupId: g.id, wakeAt: clock + HOUR_MS });
    // The first attempt got as far as creating its wake group, then died before the row was
    // marked woken: the row keeps `waking` and `wakeGroupId` for the retry to rejoin.
    const spare = add('spare');
    const wakeGroup = env.api.fake.addGroup([spare.id], { title: 'W', color: 'blue' });
    const [row] = await env.db.snoozes.toArray();
    await env.db.snoozes.update(row.id, { wakeGroupId: wakeGroup.id });
    clock += HOUR_MS;
    expect(await wakeDueSnoozes(deps)).toMatchObject({ woken: 1 });
    const ids = new Set(
      (await env.api.tabs.query({}))
        .filter((t) => [url('a'), url('b'), url('spare')].includes(pageOf(t)))
        .map((t) => t.groupId)
    );
    expect([...ids]).toEqual([wakeGroup.id]); // one group: the retry joined, never rebuilt
  });
});

describe('a wake that keeps failing gives up (attempt cap, backoff)', () => {
  it('the backoff table has exactly one entry per retry before the cap (no unreachable waits)', () => {
    // The nth failure waits WAKE_BACKOFF_MIN[n-1] for n < MAX_WAKE_ATTEMPTS; the cap then fires.
    // A table longer than the cap would leave its last entries dead (the 240-min wait that
    // item 6 asked for could never be set), a shorter one would silently reuse the last wait.
    expect(WAKE_BACKOFF_MIN).toEqual([1, 5, 15, 60]);
    expect(WAKE_BACKOFF_MIN.length).toBe(MAX_WAKE_ATTEMPTS - 1);
  });

  const failing = () =>
    ({
      ...env.api,
      tabs: {
        ...env.api.tabs,
        create: async () => {
          throw new Error('no window');
        },
      },
    }) as typeof env.api;

  it('backs off 1, 5, 15, 60 minutes, then marks the row failed; the alarm ignores it', async () => {
    const a = add('a');
    await createSnooze(deps, { tabIds: [a.id], wakeAt: clock + HOUR_MS });
    clock += HOUR_MS;
    const broken: SnoozeDeps = { ...deps, api: failing() };
    const gaps = [1, 5, 15, 60];
    for (const gap of gaps) {
      await wakeDueSnoozes(broken);
      const row = (await env.db.snoozes.toArray())[0];
      expect(row?.status).not.toBe('failed');
      // Not due again until the backoff has passed.
      const tries = (await env.db.snoozes.toArray())[0]?.attempts;
      await wakeDueSnoozes(broken);
      expect((await env.db.snoozes.toArray())[0]?.attempts).toBe(tries);
      expect((await env.api.alarms.get(SNOOZE_ALARM))?.scheduledTime).toBe(row?.nextAttemptAt);
      clock += gap * 60_000;
    }
    await wakeDueSnoozes(broken);
    const row = (await env.db.snoozes.toArray())[0];
    expect(row).toMatchObject({ status: 'failed', attempts: 5 });
    expect(await env.api.alarms.get(SNOOZE_ALARM)).toBeUndefined();
    clock += 24 * HOUR_MS;
    await wakeDueSnoozes(deps);
    expect(await openUrls()).not.toContain(url('a')); // a failed row is not touched by the alarm
    expect((await env.db.snoozes.toArray())[0]?.status).toBe('failed');
    // It is still listed, with its bookmark, and "Wake now" opens it.
    expect((await listSnoozes(env.db)).map((r) => r.status)).toEqual(['failed']);
    expect((await taggedChildren()).map((n) => n.url)).toEqual([url('a')]);
    expect(await wakeDueSnoozes(deps, { ids: [row?.id as string] })).toMatchObject({ woken: 1 });
    expect(await openUrls()).toContain(url('a'));
  });

  it('a snooze cancelled while another is waking is not woken (status re-check under the lock)', async () => {
    const a = add('a');
    const b = add('b');
    await createSnooze(deps, { tabIds: [a.id], wakeAt: clock + HOUR_MS });
    await createSnooze(deps, { tabIds: [b.id], wakeAt: clock + HOUR_MS + 1 });
    clock += 2 * HOUR_MS;
    const [first, second] = (await listSnoozes(env.db)) as unknown as [
      { id: string },
      { id: string },
    ];
    // While the first is opening, the second is cancelled straight in the store.
    env.api.fake.beforeCall('tabs.create', () =>
      env.db.snoozes.update(second.id, { status: 'cancelled' }).then(() => undefined)
    );
    const r = await wakeDueSnoozes(deps);
    expect(r.woken).toBe(1);
    expect(first.id).not.toBe(second.id);
    expect(await openUrls()).not.toContain(url('b'));
  });
});
