import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readGroupSettings } from '../domain/settings';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { setCommitPolls } from '../domain/snapshots';
import { SNOOZE_ALARM } from '../domain/snooze';
import { tabExists } from '../test-support/env';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

setCommitPolls(0);

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 5, url: 'https://news.example/' },
};
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
const HOUR = 3_600_000;

let e: ShelfEnv;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(() => {
  e = makeShelfEnv();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.deps.now },
    { extensionId: ID, origin: ORIGIN }
  );
});
// Written for the old interface, where the full page alone may do more.
beforeEach(() => e.api.storage.local.set({ [UI_NEXT_KEY]: false }));
afterEach(() => e.close());

const call = (op: string, args: unknown, sender: unknown = fullTab) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;
const value = async (op: string, args: unknown, sender: unknown = fullTab) => {
  const r = await call(op, args, sender);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as Record<string, any>;
};
const bad = { ok: false, error: 'bad-request' };

describe('snooze.* messages: who may call what', () => {
  it('create and presets work from the toolbar popup; list, cancel, wakeNow are full tab only', async () => {
    const tab = e.api.fake.addTab({ url: 'https://example.com/a', active: false });
    expect((await call('snooze.presets', {}, popup)).ok).toBe(true);
    const created = await call(
      'snooze.create',
      { tabIds: [tab.id], wakeAt: e.deps.now() + HOUR },
      popup
    );
    expect(created.ok).toBe(true);
    for (const [op, args] of [
      ['snooze.list', {}],
      ['snooze.cancel', { id: 'x' }],
      ['snooze.wakeNow', { id: 'x' }],
      ['groups.settings.get', {}],
      ['groups.settings.set', { patch: { suspendCollapsed: '10m' } }],
    ] as const) {
      expect(await call(op, args, popup), op).toEqual(bad);
    }
    expect((await call('snooze.list', {})).ok).toBe(true);
    expect((await readGroupSettings(e.api)).settings.suspendCollapsed).toBe('off');
  });
});

describe('snooze.create validation', () => {
  const wakeAt = () => e.deps.now() + HOUR;
  it.each([
    ['no args', {}],
    ['neither tabs nor scope', { wakeAt: 1 }],
    ['both tabs and scope', { tabIds: [1], scope: 'tab' }],
    ['unknown key', { tabIds: [1], extra: true }],
    ['scope not tab or group', { scope: 'window' }],
    ['empty tabIds', { tabIds: [] }],
    ['non-integer tab id', { tabIds: [1.5] }],
    ['zero tab id', { tabIds: [0] }],
    ['string tab id', { tabIds: ['1'] }],
    ['too many tabs', { tabIds: Array.from({ length: 201 }, (_, i) => i + 1) }],
  ])('rejects %s', async (_n, extra) => {
    expect(await call('snooze.create', { wakeAt: wakeAt(), ...(extra as object) })).toEqual(bad);
  });
  it('rejects a request without a time', async () => {
    expect(await call('snooze.create', { tabIds: [1] })).toEqual(bad);
  });
  it.each([
    Number.NaN,
    Number.POSITIVE_INFINITY,
    '5',
    null,
    -1,
    1e18,
    undefined,
  ])('rejects wakeAt %s', async (w) => {
    expect(await call('snooze.create', { tabIds: [1], wakeAt: w })).toEqual(bad);
  });
  it('accepts a past time, which wakes on the next run', async () => {
    const tab = e.api.fake.addTab({ url: 'https://example.com/past', active: false });
    const r = await value('snooze.create', { tabIds: [tab.id], wakeAt: 1_000 });
    expect(r.result.status).toBe('snoozed');
  });
  it('presets rejects a long or non-string locale and tolerates an unknown tag', async () => {
    expect(await call('snooze.presets', { locale: 'x'.repeat(40) })).toEqual(bad);
    expect(await call('snooze.presets', { locale: 5 })).toEqual(bad);
    expect(await call('snooze.presets', { locale: '' })).toEqual(bad);
    expect(await call('snooze.presets', { other: 1 })).toEqual(bad);
    expect((await call('snooze.presets', { locale: 'not a locale!!' })).ok).toBe(true);
  });
});

describe('snooze.* flow', () => {
  it('creates, lists, wakes now and cancels; refuses private and shared with a message', async () => {
    const a = e.api.fake.addTab({ url: 'https://example.com/a', title: 'A', active: false });
    const r = await value('snooze.create', { tabIds: [a.id], wakeAt: e.deps.now() + HOUR });
    expect(r.summary).toMatch(/^Snoozed 1 tab until /);
    expect(await tabExists(e.api, a.id)).toBe(false);
    expect((await e.api.alarms.get(SNOOZE_ALARM))?.scheduledTime).toBeDefined();
    const listed = await value('snooze.list', {});
    expect(listed.snoozes).toHaveLength(1);
    expect(listed.snoozes[0].items).toEqual([{ url: 'https://example.com/a', title: 'A' }]);
    const woke = await value('snooze.wakeNow', { id: listed.snoozes[0].id });
    expect(woke.reopened).toBe(1);
    expect((await value('snooze.list', {})).snoozes).toHaveLength(0);
    expect(await call('snooze.wakeNow', { id: listed.snoozes[0].id })).toEqual({
      ok: false,
      error: 'not-found',
    });

    const b = e.api.fake.addTab({ url: 'https://example.com/b', active: false });
    await value('snooze.create', { tabIds: [b.id], wakeAt: e.deps.now() + HOUR });
    const [row] = (await value('snooze.list', {})).snoozes;
    expect((await value('snooze.cancel', { id: row.id })).summary).toMatch(/stays saved/);
    expect(await call('snooze.cancel', { id: row.id })).toEqual({ ok: false, error: 'not-found' });
    expect(await call('snooze.cancel', { id: '' })).toEqual(bad);
    expect(await call('snooze.cancel', { id: 'x'.repeat(101) })).toEqual(bad);
    expect(await call('snooze.cancel', { id: 'x', extra: 1 })).toEqual(bad);

    const shared = e.api.fake.addTab({ url: 'https://example.com/s', active: false });
    e.api.fake.addGroup([shared.id], { title: 'team', shared: true });
    const refused = await value('snooze.create', {
      tabIds: [shared.id],
      wakeAt: e.deps.now() + HOUR,
    });
    expect(refused.result.status).toBe('refused');
    expect(refused.summary).toMatch(/shared/);
    expect(await tabExists(e.api, shared.id)).toBe(true);
  });

  it('presets also reports (and clears) the back-from-snooze badge once', async () => {
    await e.db.meta.put({ key: 'snoozeBackBadge', value: 3 });
    expect((await value('snooze.presets', {}, popup)).badge).toBe(3);
    expect((await value('snooze.presets', {}, popup)).badge).toBe(0);
  });

  it('a failed wake is listed with failed:true and Wake now still accepts it', async () => {
    const a = e.api.fake.addTab({ url: 'https://example.com/a', title: 'A', active: false });
    await value('snooze.create', { tabIds: [a.id], wakeAt: e.deps.now() + HOUR });
    const [row] = (await value('snooze.list', {})).snoozes;
    await e.db.snoozes.update(row.id, { status: 'failed' });
    const listed = await value('snooze.list', {});
    expect(listed.snoozes[0].failed).toBe(true);
    // The wakeNow gate accepts `failed`: a manual retry is allowed, not not-found.
    const woke = await value('snooze.wakeNow', { id: row.id });
    expect(woke.reopened).toBe(1);
    expect((await value('snooze.list', {})).snoozes).toHaveLength(0);
  });
});

describe('group commands and Undo through the router', () => {
  it('group-by-site groups, replies with an Undo that ungroups exactly those tabs', async () => {
    const a = e.api.fake.addTab({ url: 'https://one.test/1', active: false });
    const b = e.api.fake.addTab({ url: 'https://one.test/2', active: false });
    const r = await value('commands.run', { id: 'group-by-site' }, popup);
    expect(r.summary).toMatch(/^Grouped 2 tabs/);
    expect(r.undo.id).toMatch(/^group:/);
    expect((await e.api.tabs.get(a.id)).groupId).toBeGreaterThan(-1);
    const undone = await value('tabs.bulkUndo', { id: r.undo.id }, popup);
    expect(undone.summary).toMatch(/^Ungrouped 2 tabs/);
    expect((await e.api.tabs.get(b.id)).groupId).toBe(-1);
    expect((await value('tabs.bulkUndo', { id: r.undo.id }, popup)).restored).toBe(0);
  });

  it('group-by-site that stops partway counts its groups and still offers the Undo', async () => {
    const a = e.api.fake.addTab({ url: 'https://one.test/1', active: false });
    const b = e.api.fake.addTab({ url: 'https://one.test/2', active: false });
    e.api.tabGroups.update = async () => {
      throw new Error('no such group');
    };
    const r = await value('commands.run', { id: 'group-by-site' }, popup);
    expect(r.summary).toBe('Grouped 2 tabs into 1 new group, then stopped: no such group');
    await value('tabs.bulkUndo', { id: r.undo.id }, popup);
    for (const t of [a, b]) expect((await e.api.tabs.get(t.id)).groupId).toBe(-1);
  });

  it('snooze-tab through commands.run only asks for a time and closes nothing', async () => {
    const a = e.api.fake.addTab({ url: 'https://one.test/1', active: true });
    const r = await value('commands.run', { id: 'snooze-tab' }, popup);
    expect(r.summary).toMatch(/Choose when/);
    expect(await tabExists(e.api, a.id)).toBe(true);
  });
});

describe('groups.settings', () => {
  it('round-trips and validates per field', async () => {
    expect((await value('groups.settings.get', {})).settings).toMatchObject({
      suspendCollapsed: 'off',
    });
    expect(
      (await value('groups.settings.set', { patch: { suspendCollapsed: '1h' } })).settings
    ).toMatchObject({ suspendCollapsed: '1h' });
    for (const patch of [
      { suspendCollapsed: '5m' },
      { other: 1 },
      null,
      'x',
      { suspendCollapsed: null },
    ]) {
      expect(await call('groups.settings.set', { patch })).toEqual(bad);
    }
    expect(await call('groups.settings.set', { patch: {}, extra: 1 })).toEqual(bad);
    expect((await readGroupSettings(e.api)).settings.suspendCollapsed).toBe('1h');
  });
});

describe('is:snoozed scope', () => {
  it('finds the saved page of a sleeping snooze, and nothing once it woke', async () => {
    const a = e.api.fake.addTab({
      url: 'https://example.com/asleep',
      title: 'Asleep',
      active: false,
    });
    await value('snooze.create', { tabIds: [a.id], wakeAt: e.deps.now() + HOUR });
    const found = await value('palette.query', { input: 'is:snoozed ', chips: [] });
    expect(found.results.map((r: { key: string }) => r.key)).toEqual([
      'page:https://example.com/asleep',
    ]);
    const [row] = (await value('snooze.list', {})).snoozes;
    await value('snooze.wakeNow', { id: row.id });
    const after = await value('palette.query', { input: 'is:snoozed ', chips: [] });
    expect(after.results).toEqual([]);
  });
});
