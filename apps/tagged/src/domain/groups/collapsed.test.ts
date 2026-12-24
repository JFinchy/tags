import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TabGroup } from '../../platform/chrome-api';
import { makeEnv } from '../../test-support/env';
import { MINUTE_MS, updateGroupSettings } from '../settings';
import { createSiteRegistry, type SiteRegistry } from '../sites';
import { ACTIVITY_KEY } from '../suspend';
import {
  COLLAPSED_ALARM,
  COLLAPSED_KEY,
  type CollapsedKeeper,
  createCollapsedKeeper,
  registerCollapsedGroups,
} from './index';

let env: ReturnType<typeof makeEnv>;
let sites: SiteRegistry;
let clock: number;
let keeper: CollapsedKeeper;
const now = () => clock;

beforeEach(async () => {
  env = makeEnv();
  clock = 10_000_000;
  sites = createSiteRegistry({ api: env.api, db: env.db, locks: env.locks, now });
  await sites.ready();
  keeper = createCollapsedKeeper({ api: env.api, sites, now });
  await env.api.alarms.clear(COLLAPSED_ALARM);
});
afterEach(() => env.close());

const tab = (path: string, props: { active?: boolean } = {}) =>
  env.api.fake.addTab({ url: `https://example.com/${path}`, active: false, ...props });
const isDiscarded = async (id: number) => {
  // A discard swaps the tab for a new id (Chrome); find the page by URL instead.
  const all = await env.api.tabs.query({});
  return all.some((t) => t.status === 'unloaded' || t.discarded === true) && !(await live(id));
};
const live = (id: number) =>
  env.api.tabs.get(id).then(
    (t) => t.discarded !== true && t.status !== 'unloaded',
    () => false
  );
const discardedUrls = async () =>
  (await env.api.tabs.query({}))
    .filter((t) => t.discarded === true || t.status === 'unloaded')
    .map((t) => t.url || t.pendingUrl)
    .sort();
const collapse = async (g: number, collapsed = true) => {
  env.api.fake.collapseGroup(g, collapsed);
  // The event carries the new state: an expand must be seen even if a later query already
  // shows the group collapsed again.
  await keeper.onGroupUpdated({ id: g, collapsed, windowId: 1 } as TabGroup);
};
const enable = (v: '10m' | '1h' | 'off' = '10m') =>
  updateGroupSettings(env.api, { suspendCollapsed: v });

async function group(...paths: string[]) {
  const tabs = paths.map((p) => tab(p));
  return {
    tabs,
    group: env.api.fake.addGroup(
      tabs.map((t) => t.id),
      { title: 'G' }
    ),
  };
}

describe('Suspend collapsed groups', () => {
  it('is off by default: collapsing a group schedules nothing and discards nothing', async () => {
    const { group: g } = await group('a', 'b');
    await collapse(g.id);
    clock += 5 * 60 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ groups: 0 });
    expect(await env.api.alarms.get(COLLAPSED_ALARM)).toBeUndefined();
    expect(await discardedUrls()).toEqual([]);
  });

  it('suspends a collapsed group in a private window too: suspending keeps nothing', async () => {
    await enable('10m');
    const { tabs, group: g } = await group('a', 'b');
    for (const t of tabs) env.api.fake.setIncognito(t.id, true);
    await collapse(g.id);
    clock += 11 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ suspended: 2 });
  });

  it('records the collapse time and schedules the alarm for collapsedAt + delay', async () => {
    await enable('10m');
    const { group: g } = await group('a', 'b');
    await collapse(g.id);
    const alarm = await env.api.alarms.get(COLLAPSED_ALARM);
    expect(alarm?.scheduledTime).toBe(clock + 10 * MINUTE_MS);
    const raw = (await env.api.storage.session.get(COLLAPSED_KEY))[COLLAPSED_KEY] as {
      groups: Record<string, { at: number }>;
    };
    expect(raw.groups[String(g.id)]?.at).toBe(clock);
  });

  it('discards the group tabs once the delay has passed, and not a minute before', async () => {
    await enable('10m');
    const { group: g } = await group('a', 'b');
    await collapse(g.id);
    clock += 9 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ groups: 0, suspended: 0 });
    expect(await discardedUrls()).toEqual([]);
    // The recompute moves the alarm to the due time rather than forgetting it.
    expect((await env.api.alarms.get(COLLAPSED_ALARM))?.scheduledTime).toBe(
      clock - 9 * MINUTE_MS + 10 * MINUTE_MS
    );
    clock += 1 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ groups: 1, suspended: 2 });
    expect(await discardedUrls()).toEqual(['https://example.com/a', 'https://example.com/b']);
  });

  it('1 hour means 60 minutes', async () => {
    await enable('1h');
    const { group: g } = await group('a');
    await collapse(g.id);
    clock += 59 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ suspended: 0 });
    clock += 1 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ suspended: 1 });
  });

  it('expanding the group cancels it, even when the alarm still fires later', async () => {
    await enable('10m');
    const { group: g } = await group('a', 'b');
    await collapse(g.id);
    await collapse(g.id, false);
    expect(await env.api.alarms.get(COLLAPSED_ALARM)).toBeUndefined();
    clock += 60 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ suspended: 0 });
    expect(await discardedUrls()).toEqual([]);
  });

  it('collapse, expand, collapse again restarts the clock', async () => {
    await enable('10m');
    const { group: g } = await group('a');
    await collapse(g.id);
    clock += 8 * MINUTE_MS;
    await collapse(g.id, false);
    await collapse(g.id, true);
    clock += 5 * MINUTE_MS; // 13 minutes after the first collapse, 5 after the second
    expect(await keeper.run()).toMatchObject({ suspended: 0 });
    clock += 5 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ suspended: 1 });
  });

  it('a rename while collapsed does not restart the clock', async () => {
    await enable('10m');
    const { group: g } = await group('a');
    await collapse(g.id);
    clock += 8 * MINUTE_MS;
    await env.api.tabGroups.update(g.id, { title: 'renamed' });
    await keeper.onGroupUpdated({} as never);
    clock += 3 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ suspended: 1 });
  });

  it('firing twice, or after the browser missed the alarm, discards once and never counts firings', async () => {
    await enable('10m');
    const { group: g } = await group('a', 'b');
    await collapse(g.id);
    clock += 30 * MINUTE_MS;
    const first = await keeper.run();
    const second = await keeper.run();
    expect(first.suspended).toBe(2);
    expect(second).toMatchObject({ groups: 0, suspended: 0 });
    expect(await env.api.alarms.get(COLLAPSED_ALARM)).toBeUndefined();
  });

  it('skips the active tab, audible tabs and pages that are not web pages', async () => {
    await enable('10m');
    const a = tab('a');
    const playing = tab('playing');
    env.api.fake.setAudible(playing.id, true);
    const chrome = env.api.fake.addTab({ url: 'chrome://settings', active: false });
    const focused = env.api.fake.addTab({ url: 'https://example.com/focused', active: true });
    const g = env.api.fake.addGroup([a.id, playing.id, chrome.id, focused.id], { title: 'G' });
    await collapse(g.id);
    clock += 11 * MINUTE_MS;
    await keeper.run();
    expect(await discardedUrls()).toEqual(['https://example.com/a']);
  });

  it('skips tabs on a keep-loaded site, but suspends the rest of the group', async () => {
    await enable('10m');
    await sites.create({ pattern: 'keep.example', memory: 'keep-loaded' });
    const kept = env.api.fake.addTab({ url: 'https://keep.example/x', active: false });
    const other = tab('other');
    const g = env.api.fake.addGroup([kept.id, other.id], { title: 'G' });
    await collapse(g.id);
    clock += 11 * MINUTE_MS;
    await keeper.run();
    expect(await discardedUrls()).toEqual(['https://example.com/other']);
  });

  it('skips a tab that is on its way to a keep-loaded site', async () => {
    await enable('10m');
    await sites.create({ pattern: 'keep.example', memory: 'keep-loaded' });
    const moving = tab('moving');
    await env.api.tabs.update(moving.id, { url: 'https://keep.example/x' });
    const g = env.api.fake.addGroup([moving.id, tab('other').id], { title: 'G' });
    await collapse(g.id);
    clock += 11 * MINUTE_MS;
    await keeper.run();
    expect(await discardedUrls()).toEqual(['https://example.com/other']);
  });

  it('does suspend private-site tabs: unloading stores and loses nothing Tagged keeps', async () => {
    await enable('10m');
    await sites.create({ pattern: 'secret.test', private: true });
    const p = env.api.fake.addTab({ url: 'https://secret.test/x', active: false });
    const g = env.api.fake.addGroup([p.id, tab('o').id], { title: 'G' });
    await collapse(g.id);
    clock += 11 * MINUTE_MS;
    await keeper.run();
    expect(await discardedUrls()).toEqual(['https://example.com/o', 'https://secret.test/x']);
  });

  it('never touches a shared group, and picks it up once it is not shared', async () => {
    await enable('10m');
    const { group: g } = await group('a', 'b');
    env.api.fake.setGroupShared(g.id, true);
    await collapse(g.id);
    clock += 11 * MINUTE_MS;
    await keeper.run();
    expect(await discardedUrls()).toEqual([]);
    env.api.fake.setGroupShared(g.id, false);
    await keeper.run();
    expect(await discardedUrls()).toEqual(['https://example.com/a', 'https://example.com/b']);
  });

  it('a group shared between the due time and the discard is left alone (re-read before acting)', async () => {
    await enable('10m');
    const { group: g } = await group('a');
    await collapse(g.id);
    clock += 11 * MINUTE_MS;
    // The first tabGroups.get is the re-read inside the discard step.
    env.api.fake.beforeCall('tabGroups.get', () => env.api.fake.setGroupShared(g.id, true));
    await keeper.run();
    expect(await discardedUrls()).toEqual([]);
  });

  it('a group expanded between the check and the discard is left alone, and not marked done', async () => {
    await enable('10m');
    const { group: g } = await group('a', 'b');
    await collapse(g.id);
    clock += 11 * MINUTE_MS;
    env.api.fake.beforeCall('tabGroups.get', () => env.api.fake.collapseGroup(g.id, false));
    await keeper.run();
    expect(await discardedUrls()).toEqual([]);
    // Not "done": a later collapse of the same group still gets its own clock and suspends.
    await collapse(g.id, true);
    clock += 11 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ groups: 1, suspended: 2 });
  });

  it('expand then re-collapse before anything queries: the new collapse is its own clock', async () => {
    await enable('10m');
    const { group: g } = await group('a', 'b');
    await collapse(g.id); // T0
    clock += 11 * MINUTE_MS;
    // The person expands and collapses again instantly. Both events land before anyone queries,
    // so a query never sees the expanded state — only the event payload does.
    env.api.fake.collapseGroup(g.id, false);
    env.api.fake.collapseGroup(g.id, true);
    await keeper.onGroupUpdated({ id: g.id, collapsed: false, windowId: 1 } as TabGroup);
    await keeper.onGroupUpdated({ id: g.id, collapsed: true, windowId: 1 } as TabGroup);
    // 5 minutes after the re-collapse: the old entry must not make it due already.
    clock += 5 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ groups: 0, suspended: 0 });
    expect(await discardedUrls()).toEqual([]);
    // 10 minutes after the re-collapse it is due.
    clock += 5 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ groups: 1, suspended: 2 });
  });

  it('a collapse recorded while the discard is reading is left for its own clock', async () => {
    await enable('10m');
    const { group: g } = await group('a', 'b');
    await collapse(g.id); // gen 1
    clock += 11 * MINUTE_MS;
    // Mid-act a newer generation is recorded (the person collapsed the group again).
    env.api.fake.beforeCall('tabGroups.get', async () => {
      const raw = (await env.api.storage.session.get(COLLAPSED_KEY))[COLLAPSED_KEY] as {
        seq: number;
        groups: Record<string, { at: number; gen: number }>;
      };
      raw.seq += 1;
      raw.groups[String(g.id)] = { at: clock, gen: raw.seq };
      await env.api.storage.session.set({ [COLLAPSED_KEY]: raw });
    });
    await keeper.run();
    expect(await discardedUrls()).toEqual([]); // backed off: that collapse has its own clock
    clock += 5 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ groups: 0 });
    clock += 6 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ groups: 1, suspended: 2 });
  });

  it('a collapse recorded after the generation check still keeps its own clock', async () => {
    await enable('10m');
    const { group: g } = await group('a', 'b');
    await collapse(g.id); // gen 1
    clock += 11 * MINUTE_MS;
    // The generation check has already passed; a newer collapse lands while the tabs are read.
    // That run may finish what it started, but it must not mark the NEW collapse done.
    env.api.fake.beforeCall('tabs.query', async () => {
      const raw = (await env.api.storage.session.get(COLLAPSED_KEY))[COLLAPSED_KEY] as {
        seq: number;
        groups: Record<string, { at: number; gen: number; done?: true }>;
      };
      raw.seq += 1;
      raw.groups[String(g.id)] = { at: clock, gen: raw.seq };
      await env.api.storage.session.set({ [COLLAPSED_KEY]: raw });
    });
    await keeper.run();
    const raw = (await env.api.storage.session.get(COLLAPSED_KEY))[COLLAPSED_KEY] as {
      groups: Record<string, { at: number; gen: number; done?: true }>;
    };
    expect(raw.groups[String(g.id)]).toMatchObject({ at: clock, gen: 2 });
    expect(raw.groups[String(g.id)]?.done).toBeUndefined();
    // The new collapse is still on the clock: due 10 minutes after it, not earlier.
    clock += 5 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ groups: 0 });
    clock += 6 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ groups: 1 });
  });

  it('turning the setting off clears the alarm and discards nothing', async () => {
    await enable('10m');
    const { group: g } = await group('a');
    await collapse(g.id);
    await enable('off');
    clock += 60 * MINUTE_MS;
    await keeper.run();
    expect(await env.api.alarms.get(COLLAPSED_ALARM)).toBeUndefined();
    expect(await discardedUrls()).toEqual([]);
  });

  it('a worker restart in the same browser session keeps the collapse time (it does not postpone)', async () => {
    await enable('10m');
    const { group: g } = await group('a');
    await collapse(g.id);
    clock += 9 * MINUTE_MS;
    const restarted = createCollapsedKeeper({ api: env.api, sites, now });
    await restarted.run();
    clock += 2 * MINUTE_MS;
    expect(await restarted.run()).toMatchObject({ suspended: 1 });
  });

  it('a browser restart rebuilds from the groups collapsed now, counted from now, never from stale ids', async () => {
    await enable('10m');
    const { group: g } = await group('a');
    await collapse(g.id);
    clock += 60 * MINUTE_MS; // it WOULD be long overdue
    // Session storage dies with the browser; the groups come back (with new ids in real Chrome).
    const all = await env.api.storage.session.get();
    await env.api.storage.session.remove(Object.keys(all));
    const after = createCollapsedKeeper({ api: env.api, sites, now });
    expect(await after.run()).toMatchObject({ suspended: 0 });
    expect(await discardedUrls()).toEqual([]);
    clock += 10 * MINUTE_MS;
    expect(await after.run()).toMatchObject({ suspended: 1 });
  });

  it('entries written by another browser session are ignored even if an id matches', async () => {
    await enable('10m');
    const { group: g } = await group('a');
    await env.api.storage.session.set({
      [COLLAPSED_KEY]: { v: 1, sessionId: 'someone-else', groups: { [String(g.id)]: { at: 1 } } },
    });
    env.api.fake.collapseGroup(g.id, true);
    expect(await keeper.run()).toMatchObject({ suspended: 0 });
    expect(await discardedUrls()).toEqual([]);
  });

  it('corrupt stored state reads as empty rather than throwing', async () => {
    await enable('10m');
    const { group: g } = await group('a');
    await env.api.storage.session.set({ [COLLAPSED_KEY]: 'garbage' });
    env.api.fake.collapseGroup(g.id, true);
    await expect(keeper.run()).resolves.toMatchObject({ suspended: 0 });
  });
});

describe('registerCollapsedGroups wires the browser events', () => {
  it('reacts to tabGroups.onUpdated and the collapsed-groups alarm', async () => {
    await enable('10m');
    const { group: g } = await group('a');
    const reg = registerCollapsedGroups({ api: env.api, sites, now });
    await reg.ready;
    env.api.fake.collapseGroup(g.id, true);
    await new Promise((r) => setTimeout(r, 30));
    expect((await env.api.alarms.get(COLLAPSED_ALARM))?.scheduledTime).toBe(clock + 10 * MINUTE_MS);
    clock += 11 * MINUTE_MS;
    env.api.fake.fireAlarm(COLLAPSED_ALARM);
    await new Promise((r) => setTimeout(r, 30));
    expect(await discardedUrls()).toEqual(['https://example.com/a']);
    reg.stop();
    void isDiscarded;
  });
});

describe('collapsed groups and busy tabs', () => {
  const lately = (id: number) =>
    env.api.storage.session.set({ [ACTIVITY_KEY]: { [String(id)]: { sound: clock - 1000 } } });

  it('leaves a tab that played sound lately, and suspends it once it is quiet', async () => {
    await enable('10m');
    const { tabs, group: g } = await group('a', 'b');
    await collapse(g.id);
    clock += 11 * MINUTE_MS;
    await lately(tabs[0]?.id as number);
    expect(await keeper.run()).toMatchObject({ suspended: 1, skipped: 1 });
    expect(await discardedUrls()).toEqual(['https://example.com/b']);
    // It is tried again a full delay later, not straight away.
    expect((await env.api.alarms.get(COLLAPSED_ALARM))?.scheduledTime).toBe(clock + 10 * MINUTE_MS);
    clock += 11 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ suspended: 1 });
    expect(await discardedUrls()).toEqual(['https://example.com/a', 'https://example.com/b']);
  });

  it('a meeting tab is tried again, and suspended once long unused', async () => {
    await enable('10m');
    const call = env.api.fake.addTab({ url: 'https://meet.google.com/abc', active: false });
    env.api.fake.setLastAccessed(call.id, clock);
    const g = env.api.fake.addGroup([call.id], { title: 'G' });
    await collapse(g.id);
    clock += 11 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ suspended: 0, skipped: 1 });
    expect((await env.api.alarms.get(COLLAPSED_ALARM))?.scheduledTime).toBe(clock + 10 * MINUTE_MS);
    clock += 13 * 60 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ suspended: 1 });
  });

  it('a PDF is left for good: no alarm keeps coming back for it', async () => {
    await enable('10m');
    const pdf = env.api.fake.addTab({ url: 'https://example.com/a.pdf', active: false });
    const g = env.api.fake.addGroup([pdf.id], { title: 'G' });
    await collapse(g.id);
    clock += 11 * MINUTE_MS;
    expect(await keeper.run()).toMatchObject({ suspended: 0, skipped: 1 });
    expect(await env.api.alarms.get(COLLAPSED_ALARM)).toBeUndefined();
  });
});
