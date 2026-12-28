import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DAY_MS, grandfatherShelfGroups, HOUR_MS, readShelfSettings } from '../domain/settings';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { SHELF_ALARM } from '../domain/shelf';
import { tagPage } from '../domain/tags';
import { tabExists } from '../test-support/env';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';
import { mintPopoverUrl } from './popover';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const TAB = { id: 5, url: 'https://news.example/' };
const fullTab = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: TAB };
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
const URL_A = 'https://example.com/a';
const URL_B = 'https://example.com/b';

let e: ShelfEnv;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(async () => {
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

describe('shelf.* messages', () => {
  it('are refused from the toolbar popup and the popover frame, accepted from the full tab', async () => {
    expect(await call('shelf.state', {}, popup)).toEqual({ ok: false, error: 'bad-request' });
    expect(await call('shelf.sweep', {}, popup)).toEqual({ ok: false, error: 'bad-request' });
    expect(await call('shelf.undo', {}, popup)).toEqual({ ok: false, error: 'bad-request' });
    expect(await call('shelf.settings.set', { patch: { enabled: true } }, popup)).toEqual({
      ok: false,
      error: 'bad-request',
    });
    expect((await readShelfSettings(e.api)).settings.enabled).toBe(false);
    expect((await call('shelf.state', {})).ok).toBe(true);
  });

  it('every shelf.* op is refused from a granted popover, the popup, and a page not on shelfPages', async () => {
    const host = await e.api.tabs.create({ url: 'https://host.example/', active: true });
    const url = await mintPopoverUrl(e.api, host.id, 'palette', (p) => `${ORIGIN}${p}`);
    const popover = { id: ID, url, frameId: 2, tab: host };
    const ops: Array<[string, unknown]> = [
      ['shelf.state', {}],
      ['shelf.shelve', { tabId: host.id }],
      ['shelf.sweep', {}],
      ['shelf.undo', { last: true }],
      ['shelf.settings.set', { patch: { enabled: true } }],
    ];
    // The popover's capability is real: a non-shelf op from it succeeds.
    expect((await call('tags.suggest', { prefix: '' }, popover)).ok).toBe(true);
    for (const [op, args] of ops) {
      expect(await call(op, args, popover), `${op} from popover`).toEqual({
        ok: false,
        error: 'bad-request',
      });
      expect(await call(op, args, popup), `${op} from popup`).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
    // An allowed page that is not on the shelfPages allowlist is refused too.
    const narrow = createMessageRouter(
      { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.deps.now },
      {
        extensionId: ID,
        origin: ORIGIN,
        shelfPages: ['/harness.html'],
        allowedPages: ['/tagged.html', '/harness.html'],
      }
    );
    for (const [op, args] of ops) {
      expect(await narrow.handle({ type: MESSAGE_TYPE, op, args }, fullTab as never)).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
    expect((await readShelfSettings(e.api)).settings.enabled).toBe(false);
  });

  it('shelf.shelve closes one named tab through the safe path; bad arguments are refused', async () => {
    await e.enable();
    await e.pastGrace();
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    for (const args of [{}, { tabId: 'x' }, { tabId: -1 }, { tabId: t.id, extra: 1 }]) {
      expect(await call('shelf.shelve', args)).toEqual({ ok: false, error: 'bad-request' });
    }
    expect(await tabExists(e.api, t.id)).toBe(true);
    const r = await value('shelf.shelve', { tabId: t.id });
    expect(r.result.status).toBe('shelved');
    expect(r.summary).toContain('Shelved');
    expect(await tabExists(e.api, t.id)).toBe(false);
    expect((await value('shelf.state', {})).recent).toMatchObject([{ url: URL_A }]);
  });

  it('settings.set validates, writes, and schedules or clears the alarm', async () => {
    expect(await call('shelf.settings.set', { patch: { untaggedIdleMs: 5 } })).toEqual({
      ok: false,
      error: 'bad-request',
    });
    expect(await call('shelf.settings.set', { patch: { evil: 1 } })).toEqual({
      ok: false,
      error: 'bad-request',
    });
    expect(await call('shelf.settings.set', {})).toEqual({ ok: false, error: 'bad-request' });
    expect(await e.api.alarms.get(SHELF_ALARM)).toBeUndefined();

    const on = await value('shelf.settings.set', {
      patch: { enabled: true, sweepIntervalMin: 60 },
    });
    expect(on.settings).toMatchObject({ enabled: true, sweepIntervalMin: 60 });
    expect((await e.api.alarms.get(SHELF_ALARM))?.periodInMinutes).toBe(60);

    await value('shelf.settings.set', { patch: { enabled: false } });
    expect(await e.api.alarms.get(SHELF_ALARM)).toBeUndefined();
  });

  it('settings.set reports a storage.sync failure as failed and keeps the old value', async () => {
    await value('shelf.settings.set', { patch: { enabled: true } });
    e.api.fake.failNext('storage.sync.set', 'Resource::kQuotaBytesPerItem quota exceeded');
    expect(await call('shelf.settings.set', { patch: { enabled: false } })).toEqual({
      ok: false,
      error: 'failed',
    });
    expect((await readShelfSettings(e.api)).settings.enabled).toBe(true);
  });

  it('state lists upcoming tabs inside the warning window and the undo list', async () => {
    await e.enable();
    await e.pastGrace();
    e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 23 * HOUR_MS;
    const st = await value('shelf.state', {});
    expect(st.settings.enabled).toBe(true);
    expect(st.upcoming).toMatchObject([
      { url: URL_A, shelvesAt: e.clock.t - 23 * HOUR_MS + 24 * HOUR_MS, tagged: false },
    ]);
    expect(st.recent).toEqual([]);

    e.clock.t += 2 * HOUR_MS;
    await e.keepAlive();
    const swept = await value('shelf.sweep', {});
    expect(swept.summary).toBe('Shelved 1');
    const after = await value('shelf.state', {});
    expect(after.upcoming).toEqual([]);
    expect(after.recent).toMatchObject([{ url: URL_A }]);
  });

  it('undo restores by id and by default the latest; unknown id is reported', async () => {
    await e.enable();
    await e.pastGrace();
    e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    await e.sweep();
    const [entry] = (await value('shelf.state', {})).recent;
    expect((await value('shelf.undo', { id: 'nope' })).result).toEqual({ status: 'not-found' });
    const r = await value('shelf.undo', { id: entry.id });
    expect(r.result.status).toBe('undone');
    expect(r.summary).toContain('Restored');
    expect((await value('shelf.undo', {})).result.status).toBe('not-found');
    expect(await call('shelf.undo', { id: 5 })).toEqual({ ok: false, error: 'bad-request' });
  });

  it('Undo by the names a close gave back leaves what closed later alone', async () => {
    await e.enable();
    await e.pastGrace();
    const a = e.idleTab(URL_A, 0);
    const b = e.idleTab(URL_B, 0);
    await e.seen();
    const { undoIds } = (await value('shelf.shelve', { tabId: a.id })).result;
    e.clock.t += 1000;
    await value('shelf.shelve', { tabId: b.id }); // the newest is now another
    const r = await value('shelf.undo', { ids: undoIds });
    expect(r.result).toMatchObject({ status: 'undone', url: URL_A });
    expect((await e.api.tabs.query({})).map((t) => t.url)).not.toContain(URL_B);
    for (const args of [
      { ids: [] },
      { ids: ['a', 'b', 'c'] },
      { ids: ['a'], id: 'a' },
      { ids: [5] },
    ])
      expect(await call('shelf.undo', args)).toEqual({ ok: false, error: 'bad-request' });
  });
});

describe('palette.query carries shelvesAt for tabs inside the warning window', () => {
  const query = async () =>
    (await value('palette.query', { input: '' })).results.filter(
      (r: { kind: string }) => r.kind === 'tab'
    ) as Array<{ tab: { url: string; shelvesAt?: number } }>;

  beforeEach(async () => {
    await e.enable();
    await e.pastGrace();
  });

  it('appears at T minus the warning lead, not before', async () => {
    e.idleTab(URL_A, 0);
    await e.seen();
    const start = e.clock.t;
    e.clock.t = start + 22 * HOUR_MS - 1;
    expect((await query()).find((r) => r.tab.url === URL_A)?.tab.shelvesAt).toBeUndefined();
    e.clock.t = start + 22 * HOUR_MS;
    expect((await query()).find((r) => r.tab.url === URL_A)?.tab.shelvesAt).toBe(
      start + 24 * HOUR_MS
    );
  });

  it('is absent when Shelf is off, for pinned tabs and for tagged tabs not yet due', async () => {
    const pinned = e.idleTab('https://example.com/p', 0);
    await e.api.tabs.update(pinned.id, { pinned: true });
    e.idleTab(URL_A, 0);
    await tagPage(e.db, { url: URL_A }, ['t'], { now: e.deps.now });
    await e.seen();
    e.clock.t += 23 * HOUR_MS;
    expect((await query()).filter((r) => r.tab.shelvesAt !== undefined)).toEqual([]);
    await e.enable({ enabled: false });
    expect((await query()).filter((r) => r.tab.shelvesAt !== undefined)).toEqual([]);
  });

  it('a failure computing warnings never breaks the query', async () => {
    e.idleTab(URL_A, 0);
    e.api.fake.failNext('storage.sync.get', 'down');
    expect((await query()).length).toBeGreaterThan(0);
  });
});

describe('palette commands', () => {
  it('Run Shelf now, Undo last Shelf and Open Shelf are listed and run', async () => {
    const list = await value('commands.list', { filter: 'shelf' });
    expect(list.commands.map((c: { title: string }) => c.title)).toEqual([
      'Run Shelf now',
      'Undo last Shelf',
      'Open Shelf',
    ]);
    expect((await value('commands.run', { id: 'shelf-now' })).summary).toMatch(/off/);

    await e.enable();
    await e.pastGrace();
    const t = e.idleTab(URL_A, 0);
    await e.seen();
    e.clock.t += 2 * DAY_MS;
    await e.keepAlive();
    expect((await value('commands.run', { id: 'shelf-now' }, popup)).summary).toBe('Shelved 1');
    expect(await tabExists(e.api, t.id)).toBe(false);

    const undone = await value('commands.run', { id: 'undo-shelf' });
    expect(undone.summary).toContain('Restored');
    const reopened = (await e.api.tabs.query({})).find((x) => (x.pendingUrl ?? x.url) === URL_A);
    expect(reopened?.active).toBe(true);
    expect((await value('commands.run', { id: 'undo-shelf' })).summary).toMatch(/Nothing to undo/);

    await value('commands.run', { id: 'open-shelf' });
    expect(
      (await e.api.tabs.query({})).some(
        (x) => (x.pendingUrl ?? x.url) === `${ORIGIN}/tagged.html#shelf`
      )
    ).toBe(true);
    // A second time focuses the existing tab and points it at the Shelf view.
    await e.api.tabs.update(
      (await e.api.tabs.query({})).find((x) => (x.pendingUrl ?? x.url)?.endsWith('#shelf'))
        ?.id as number,
      { url: `${ORIGIN}/tagged.html` }
    );
    await value('commands.run', { id: 'open-shelf' });
    expect(
      (await e.api.tabs.query({})).filter((x) => (x.pendingUrl ?? x.url)?.includes('tagged.html'))
    ).toHaveLength(1);
  });
});

describe('the one-time tab-groups notice (grandfathered Shelf users)', () => {
  it('is owed to a user whose Shelf was on before `groups` existed, until dismissed; never to a new install', async () => {
    expect((await value('shelf.state', {})).groupsNotice).toBeUndefined();
    await e.api.storage.sync.set({ 'tagged.settings': { shelf: { enabled: true } } });
    await grandfatherShelfGroups(e.api);
    expect((await value('shelf.state', {})).groupsNotice).toBe(true);
    expect((await value('shelf.state', {})).settings.groups).toBe('never');
    expect(await value('shelf.groupsNotice.dismiss', {})).toEqual({ dismissed: true });
    expect((await value('shelf.state', {})).groupsNotice).toBeUndefined();
  });

  it('is a full-tab-only op with no arguments', async () => {
    expect((await call('shelf.groupsNotice.dismiss', {}, popup)).ok).toBe(false);
    expect((await call('shelf.groupsNotice.dismiss', { x: 1 })).ok).toBe(false);
  });
});
