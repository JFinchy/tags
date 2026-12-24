import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeChromeApi, type FakeChromeApi } from '../../platform/chrome-api.fake';
import { createInMemoryLockManager } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import { TaggedDb } from '../db';
import { updateDeveloperSettings, updateDuplicateSettings } from '../settings';
import { createSiteRegistry, type SiteRegistry } from '../sites';
import { CLOSE_WAIT } from '../stash/remove';
import {
  DUPLICATE_CLOSED_KEY,
  type DuplicateEngine,
  registerDuplicates,
  routedHashDiffers,
  STARTUP_GRACE_MS,
} from './engine';
import { flaggedDuplicateIds } from './flags';
import { NO_TWINS_STATE_KEY, refreshNoTwins } from './no-twins';
import { createOpenMarkers, type OpenMarkers } from './opened';

const URL_A = 'https://docs.test/page';

let raw: FakeChromeApi;
let api: FakeChromeApi; // Tagged's own api: wrapped, so what it opens is marked
let db: TaggedDb;
let sites: SiteRegistry;
let markers: OpenMarkers;
let engine: DuplicateEngine;
let stop: () => void;
let clock: number;

beforeEach(async () => {
  clock = 1_000_000;
  raw = createFakeChromeApi({ autoLoad: false, now: () => clock });
  const now = () => clock;
  db = new TaggedDb(`d${Math.random()}`, { indexedDB: new IDBFactory(), IDBKeyRange });
  const locks = createInMemoryLockManager();
  sites = createSiteRegistry({ api: raw, db, locks, now });
  await sites.ready();
  markers = createOpenMarkers({ api: raw, now });
  api = markers.wrap(raw);
  const reg = registerDuplicates({ api: raw, db, locks, now, sites, markers });
  engine = reg.engine;
  stop = reg.stop;
});
afterEach(() => {
  stop();
  db.close();
});

/** A tab as the user opens it (not through Tagged): created, then its URL commits. */
async function userOpens(url: string, props: { active?: boolean } = {}) {
  const tab = await raw.tabs.create({ url, active: props.active ?? true });
  raw.fake.completeLoad(tab.id);
  await engine.idle();
  return tab;
}
const exists = (id: number) =>
  raw.tabs.get(id).then(
    () => true,
    () => false
  );
const flagged = async () => flaggedDuplicateIds(raw, await raw.tabs.query({}));
const setAction = (action: 'allow' | 'jump' | 'close-old' | 'flag') =>
  updateDuplicateSettings(raw, { action });

describe('flag (the default): mark both tabs, close nothing', () => {
  it('flags the pair and leaves both open', async () => {
    const first = await userOpens(URL_A, { active: false });
    const second = await userOpens(URL_A);
    expect(await flagged()).toEqual(new Set([first.id, second.id]));
    expect(await exists(first.id)).toBe(true);
    expect(await exists(second.id)).toBe(true);
    expect(raw.fake.ops()).not.toContain('tabs.remove');
  });

  it('ignores the #fragment by default and honours an exact-match site rule', async () => {
    await userOpens(`${URL_A}#one`, { active: false });
    const same = await userOpens(`${URL_A}#two`);
    expect((await flagged()).has(same.id)).toBe(true);

    await sites.create({ pattern: 'strict.test', duplicates: { match: 'exact' } });
    await userOpens('https://strict.test/p#one', { active: false });
    const other = await userOpens('https://strict.test/p#two');
    expect((await flagged()).has(other.id)).toBe(false);
  });

  it('does not flag different pages, other ports, or non-web pages', async () => {
    await userOpens('http://localhost:3000/app', { active: false });
    const t = await userOpens('http://localhost:3001/app');
    await userOpens('https://docs.test/other', { active: false });
    expect((await flagged()).has(t.id)).toBe(false);
    expect((await flagged()).size).toBe(0);
  });

  it('closing one of the pair un-flags the other, and navigating away does too', async () => {
    const a = await userOpens(URL_A, { active: false });
    const b = await userOpens(URL_A);
    await raw.tabs.remove(b.id);
    await engine.idle();
    expect(await flagged()).toEqual(new Set());
    const c = await userOpens(URL_A);
    expect((await flagged()).has(a.id)).toBe(true);
    raw.fake.pushStateUrl(c.id, 'https://docs.test/elsewhere');
    await engine.idle();
    expect(await flagged()).toEqual(new Set());
  });
});

describe('allow', () => {
  it('does nothing, globally and per site', async () => {
    await setAction('allow');
    await userOpens(URL_A, { active: false });
    await userOpens(URL_A);
    expect(await flagged()).toEqual(new Set());

    await setAction('flag');
    await sites.create({ pattern: 'docs.test', duplicates: { action: 'allow' } });
    const t = await userOpens(URL_A);
    expect((await flagged()).has(t.id)).toBe(false);
  });
});

describe('jump', () => {
  beforeEach(() => setAction('jump'));

  it('activates the existing tab, focuses its window, and closes the new one', async () => {
    const existing = await userOpens(URL_A, { active: false });
    const win2 = raw.fake.addWindow({ focused: true });
    const [home] = await raw.tabs.query({ windowId: win2.id });
    const fresh = await raw.tabs.create({ url: URL_A, windowId: win2.id, active: true });
    raw.fake.completeLoad(fresh.id);
    await engine.idle();
    expect(await exists(fresh.id)).toBe(false);
    expect((await raw.tabs.get(existing.id)).active).toBe(true);
    const win1 = (await raw.tabs.get(existing.id)).windowId;
    expect((await raw.windows.get(win1)).focused).toBe(true);
    expect(await exists((home as { id: number }).id)).toBe(true);
  });

  it('a tab opened in the background is only flagged (no focus stolen)', async () => {
    const existing = await userOpens(URL_A, { active: false });
    const bg = await userOpens(URL_A, { active: false });
    expect(await exists(bg.id)).toBe(true);
    expect(await flagged()).toEqual(new Set([existing.id, bg.id]));
    expect((await raw.tabs.get(existing.id)).active).not.toBe(true);
  });

  it('re-reads the new tab before closing: one that started playing sound is kept and flagged', async () => {
    const existing = await userOpens(URL_A, { active: false });
    const fresh = await raw.tabs.create({ url: URL_A, active: true });
    // The 2nd tabs.get is the re-read after focusing the existing tab.
    raw.fake.beforeCall('tabs.get', () => raw.fake.setAudible(fresh.id, true), { skip: 1 });
    raw.fake.completeLoad(fresh.id);
    await engine.idle();
    expect(await exists(fresh.id)).toBe(true);
    expect(await flagged()).toEqual(new Set([existing.id, fresh.id]));
  });

  it('re-reads the URL: a tab that navigated on in the meantime is not closed', async () => {
    await userOpens(URL_A, { active: false });
    const fresh = await raw.tabs.create({ url: URL_A, active: true });
    raw.fake.beforeCall(
      'tabs.get',
      () => raw.fake.pushStateUrl(fresh.id, 'https://docs.test/moved'),
      {
        skip: 1,
      }
    );
    raw.fake.completeLoad(fresh.id);
    await engine.idle();
    expect(await exists(fresh.id)).toBe(true);
  });

  it('re-reads pinned: a tab pinned while we focused the existing one is kept and flagged', async () => {
    const existing = await userOpens(URL_A, { active: false });
    const fresh = await raw.tabs.create({ url: URL_A, active: true });
    raw.fake.beforeCall(
      'tabs.get',
      () => raw.tabs.update(fresh.id, { pinned: true }).then(() => undefined),
      {
        skip: 1,
      }
    );
    raw.fake.completeLoad(fresh.id);
    await engine.idle();
    expect(await exists(fresh.id)).toBe(true);
    expect(await flagged()).toEqual(new Set([existing.id, fresh.id]));
  });

  it('only closes a tab younger than a few seconds', async () => {
    await userOpens(URL_A, { active: false });
    const fresh = await raw.tabs.create({ url: URL_A, active: true });
    clock += 6000; // the load took long, and the user has been looking at it
    raw.fake.completeLoad(fresh.id);
    await engine.idle();
    expect(await exists(fresh.id)).toBe(true);
    expect((await flagged()).has(fresh.id)).toBe(true);
  });

  it('the age is checked again after focusing: a tab that outlived the window meanwhile is kept', async () => {
    await userOpens(URL_A, { active: false });
    const fresh = await raw.tabs.create({ url: URL_A, active: true });
    raw.fake.beforeCall(
      'tabs.get',
      () => {
        clock += 6000;
      },
      { skip: 1 }
    );
    raw.fake.completeLoad(fresh.id);
    await engine.idle();
    expect(await exists(fresh.id)).toBe(true);
  });

  it('a tab that merely navigated onto an open page is flagged, not closed', async () => {
    await userOpens(URL_A, { active: false });
    const other = await userOpens('https://docs.test/other');
    clock += 60_000;
    raw.fake.pushStateUrl(other.id, URL_A);
    await engine.idle();
    expect(await exists(other.id)).toBe(true);
    expect((await flagged()).has(other.id)).toBe(true);
  });

  it('never closes a pinned tab', async () => {
    await userOpens(URL_A, { active: false });
    const fresh = await raw.tabs.create({ url: URL_A, active: true, pinned: true });
    raw.fake.completeLoad(fresh.id);
    await engine.idle();
    expect(await exists(fresh.id)).toBe(true);
  });
});

describe('close-old', () => {
  beforeEach(() => setAction('close-old'));

  it('takes a safety snapshot FIRST, closes the old tab, keeps the new one, records Undo info', async () => {
    const old = await userOpens(URL_A, { active: false });
    raw.fake.clearLog();
    const fresh = await userOpens(URL_A);
    expect(await exists(old.id)).toBe(false);
    expect(await exists(fresh.id)).toBe(true);
    const ops = raw.fake.ops();
    expect(ops.indexOf('windows.getAll')).toBeGreaterThanOrEqual(0);
    expect(ops.indexOf('windows.getAll')).toBeLessThan(ops.indexOf('tabs.remove'));
    const snap = (await db.snapshots.toArray()).find((s) => s.reason === 'before-bulk-close');
    expect(snap?.windows.some((w) => w.tabs.some((t) => t.url === URL_A))).toBe(true);
    const rec = (await raw.storage.session.get(DUPLICATE_CLOSED_KEY))[DUPLICATE_CLOSED_KEY];
    expect(rec).toMatchObject({ url: URL_A, snapshotId: snap?.id });
  });

  it('keeps an older copy that may be in a call: it is flagged instead', async () => {
    const meet = 'https://meet.google.com/abc-defg-hij';
    const old = await userOpens(meet, { active: false });
    const fresh = await userOpens(meet);
    expect(await exists(old.id)).toBe(true);
    expect(await flagged()).toEqual(new Set([old.id, fresh.id]));
  });

  it('does not close when the safety snapshot cannot be written', async () => {
    const old = await userOpens(URL_A, { active: false });
    vi.spyOn(db.snapshots, 'put').mockRejectedValue(new Error('QuotaExceededError'));
    const fresh = await userOpens(URL_A);
    expect(await exists(old.id)).toBe(true);
    expect(await flagged()).toEqual(new Set([old.id, fresh.id]));
  });

  it.each([
    ['pinned', async (id: number) => void (await raw.tabs.update(id, { pinned: true }))],
    ['audible', async (id: number) => raw.fake.setAudible(id, true)],
    [
      'the active tab of its window',
      async (id: number) => void (await raw.tabs.update(id, { active: true })),
    ],
  ])('never closes an old tab that is %s', async (_name, prepare) => {
    const old = await userOpens(URL_A, { active: false });
    await prepare(old.id);
    // The new tab opens in the background so the old one can stay the active one.
    const fresh = await userOpens(URL_A, { active: false });
    expect(await exists(old.id)).toBe(true);
    expect(await exists(fresh.id)).toBe(true);
    expect((await flagged()).has(old.id)).toBe(true);
    expect(await db.snapshots.count()).toBe(0); // decided before any snapshot was taken
  });

  it.each([
    ['pinned', (id: number) => void raw.tabs.update(id, { pinned: true })],
    ['audible', (id: number) => raw.fake.setAudible(id, true)],
    ['active', (id: number) => void raw.tabs.update(id, { active: true })],
  ])('re-reads the old tab and keeps it if it became %s in the meantime', async (_n, change) => {
    const old = await userOpens(URL_A, { active: false });
    raw.fake.beforeCall('tabs.get', () => change(old.id), { skip: 1 });
    await userOpens(URL_A, { active: false });
    await Promise.resolve();
    expect(await exists(old.id)).toBe(true);
  });

  it('never closes an old tab with a pending close-journal row', async () => {
    const old = await userOpens(URL_A, { active: false });
    const sessionId = await getOrCreateSessionId(raw);
    await db.pendingClose.put({
      key: `${sessionId}|${old.id}`,
      sessionId,
      tabId: old.id,
      normalisedUrl: URL_A,
      url: URL_A,
      title: 't',
      reason: 'stash',
      status: 'pending',
      createdAt: 1,
      updatedAt: 1,
    });
    await userOpens(URL_A);
    expect(await exists(old.id)).toBe(true);
  });

  it('an old tab that asks "Leave site?" is flagged, and not asked again', async () => {
    const wait = CLOSE_WAIT.ms;
    CLOSE_WAIT.ms = 20;
    try {
      const old = await userOpens(URL_A, { active: false });
      raw.fake.askBeforeClose(old.id);
      const second = await userOpens(URL_A);
      expect((await flagged()).has(second.id)).toBe(true);
      await userOpens(URL_A);
      const asked = raw.fake.log.filter(
        (e) => e.op === 'tabs.remove' && (e.detail as { ids: number[] }).ids.includes(old.id)
      );
      expect(asked).toHaveLength(1);
      expect(await exists(old.id)).toBe(true);
      // Should the person pick Leave later, what closed is on record.
      const rec = (await raw.storage.session.get(DUPLICATE_CLOSED_KEY))[DUPLICATE_CLOSED_KEY];
      expect(rec).toMatchObject({ url: URL_A, asking: true });
    } finally {
      CLOSE_WAIT.ms = wait;
    }
  });

  it('re-reads the old tab right before closing it', async () => {
    const old = await userOpens(URL_A, { active: false });
    // evaluate: tabs.get(new) = 0; closeOld re-read = 1.
    raw.fake.beforeCall('tabs.get', () => raw.fake.setAudible(old.id, true), { skip: 1 });
    await userOpens(URL_A);
    expect(await exists(old.id)).toBe(true);
  });
});

describe('shared tab groups (§7.11): never closed by jump or close-old', () => {
  it('close-old: an old twin in a shared group is kept and flagged', async () => {
    await setAction('close-old');
    const old = await userOpens(URL_A, { active: false });
    raw.fake.addGroup([old.id], { title: 'team', shared: true });
    const fresh = await userOpens(URL_A, { active: false });
    expect(await exists(old.id)).toBe(true);
    expect(await flagged()).toEqual(new Set([old.id, fresh.id]));
    expect(await db.snapshots.count()).toBe(0); // decided before any snapshot
  });

  it('close-old: the same twin in a group that is NOT shared still closes', async () => {
    await setAction('close-old');
    const old = await userOpens(URL_A, { active: false });
    raw.fake.addGroup([old.id], { title: 'mine' });
    await userOpens(URL_A, { active: false });
    expect(await exists(old.id)).toBe(false);
  });

  it('close-old: when the groups cannot be listed nothing is closed', async () => {
    await setAction('close-old');
    const old = await userOpens(URL_A, { active: false });
    raw.fake.failNext('tabGroups.query');
    const fresh = await userOpens(URL_A, { active: false });
    expect(await exists(old.id)).toBe(true);
    expect(await flagged()).toEqual(new Set([old.id, fresh.id]));
  });

  it('close-old: a group that became shared after the first read keeps its tab', async () => {
    await setAction('close-old');
    const old = await userOpens(URL_A, { active: false });
    const group = raw.fake.addGroup([old.id], { title: 'later' });
    // The first tabGroups.query is the decision; the second is the re-check right before closing.
    raw.fake.beforeCall('tabGroups.query', () => raw.fake.setGroupShared(group.id, true), {
      skip: 1,
    });
    const fresh = await userOpens(URL_A, { active: false });
    expect(await exists(old.id)).toBe(true);
    expect(await flagged()).toEqual(new Set([old.id, fresh.id]));
  });

  it('close-old: the re-check also fails toward keeping the tab when the groups cannot be listed', async () => {
    await setAction('close-old');
    const old = await userOpens(URL_A, { active: false });
    raw.fake.failNext('tabGroups.query', undefined, { skip: 2 });
    const fresh = await userOpens(URL_A, { active: false });
    expect(await exists(old.id)).toBe(true);
    expect(await flagged()).toEqual(new Set([old.id, fresh.id])); // decided, not crashed
  });

  it('jump: a new tab that sits in a shared group is flagged, not closed', async () => {
    await setAction('jump');
    const existing = await userOpens(URL_A, { active: false });
    const fresh = await raw.tabs.create({ url: URL_A, active: true });
    raw.fake.addGroup([fresh.id], { title: 'team', shared: true });
    raw.fake.completeLoad(fresh.id);
    await engine.idle();
    expect(await exists(fresh.id)).toBe(true);
    expect(await flagged()).toEqual(new Set([existing.id, fresh.id]));
  });

  it('jump: the same new tab in a group that is not shared is closed', async () => {
    await setAction('jump');
    await userOpens(URL_A, { active: false });
    const fresh = await raw.tabs.create({ url: URL_A, active: true });
    raw.fake.addGroup([fresh.id], { title: 'mine' });
    raw.fake.completeLoad(fresh.id);
    await engine.idle();
    expect(await exists(fresh.id)).toBe(false);
  });

  it('jump: when the groups cannot be listed the new tab is flagged, not closed', async () => {
    await setAction('jump');
    await userOpens(URL_A, { active: false });
    const fresh = await raw.tabs.create({ url: URL_A, active: true });
    raw.fake.failNext('tabGroups.query');
    raw.fake.completeLoad(fresh.id);
    await engine.idle();
    expect(await exists(fresh.id)).toBe(true);
  });
});

describe('a split on screen is never closed (§7.15)', () => {
  /** A window with `old` and another page side by side, the other page the active one. */
  async function besideInAnotherWindow(active = true) {
    const win = raw.fake.addWindow({ focused: false });
    const old = raw.fake.addTab({ windowId: win.id, url: URL_A, active: false });
    const partner = raw.fake.addTab({ windowId: win.id, url: 'https://other.test/', active });
    raw.fake.setSplitView([old.id, partner.id]);
    return { old, partner };
  }

  it('close-old: a pane visible in any window is kept and flagged', async () => {
    await setAction('close-old');
    const { old } = await besideInAnotherWindow();
    const fresh = await userOpens(URL_A);
    expect(await exists(old.id)).toBe(true);
    expect(await flagged()).toEqual(new Set([old.id, fresh.id]));
    expect(await db.snapshots.count()).toBe(0);
  });

  it('close-old: a pane of a split nobody is looking at still closes', async () => {
    await setAction('close-old');
    const { old } = await besideInAnotherWindow(false);
    await userOpens(URL_A);
    expect(await exists(old.id)).toBe(false);
  });

  it('close-old: looks again right before closing', async () => {
    await setAction('close-old');
    const { old, partner } = await besideInAnotherWindow(false);
    // The split comes on screen while the safety snapshot is being written.
    const put = db.snapshots.put.bind(db.snapshots);
    vi.spyOn(db.snapshots, 'put').mockImplementation(((row: never) => {
      void raw.tabs.update(partner.id, { active: true });
      return put(row);
    }) as never);
    await userOpens(URL_A);
    expect(await db.snapshots.count()).toBe(1); // it got as far as the net
    expect(await exists(old.id)).toBe(true);
  });

  /** A new active tab, put beside another page before `after` more reads of a tab. */
  async function newTabInSplit(skip: number) {
    const existing = await userOpens(URL_A, { active: false });
    const partner = await userOpens('https://other.test/', { active: false });
    const fresh = await raw.tabs.create({ url: URL_A, active: true });
    const split = () => void raw.fake.setSplitView([partner.id, fresh.id]);
    if (skip === 0) split();
    else raw.fake.beforeCall('tabs.get', split, { skip });
    raw.fake.completeLoad(fresh.id);
    await engine.idle();
    return { existing, fresh };
  }

  it('jump: a new tab that is a pane of the split on screen is kept, with no jump', async () => {
    await setAction('jump');
    const { existing, fresh } = await newTabInSplit(0);
    expect(await exists(fresh.id)).toBe(true);
    expect((await raw.tabs.get(fresh.id)).active).toBe(true);
    expect(await flagged()).toEqual(new Set([existing.id, fresh.id]));
  });

  it('jump: a new tab put into a split while jumping is kept', async () => {
    await setAction('jump');
    const { fresh } = await newTabInSplit(1);
    expect(await exists(fresh.id)).toBe(true);
  });
});

describe('close-old re-read of the URL', () => {
  it('an old tab that navigated away while the snapshot was taken is not closed', async () => {
    await setAction('close-old');
    const old = await userOpens(URL_A, { active: false });
    raw.fake.beforeCall(
      'tabs.get',
      () => raw.fake.pushStateUrl(old.id, 'https://docs.test/moved'),
      {
        skip: 1,
      }
    );
    await userOpens(URL_A);
    expect(await exists(old.id)).toBe(true);
    expect(raw.fake.ops()).not.toContain('tabs.remove');
  });
});

describe('Tagged-opened tabs are exempt', () => {
  it('a tab Tagged opened is exempt for a while even when it ends up on an open URL it did not announce', async () => {
    await setAction('jump');
    const existing = await userOpens(URL_A, { active: false });
    const opened = await api.tabs.create({ url: 'https://docs.test/short-link', active: true });
    raw.fake.pushStateUrl(opened.id, URL_A); // a redirect to a URL Tagged never announced
    await engine.idle();
    expect(await exists(opened.id)).toBe(true);
    expect(await exists(existing.id)).toBe(true);
    expect(await flagged()).toEqual(new Set());
  });

  it.each([
    'jump',
    'close-old',
  ] as const)('a restore of an open URL under %s closes nothing', async (action) => {
    await setAction(action);
    const existing = await userOpens(URL_A, { active: false });
    const restored = await api.tabs.create({ url: URL_A, active: true }); // Tagged's own api
    raw.fake.completeLoad(restored.id);
    await engine.idle();
    expect(await exists(existing.id)).toBe(true);
    expect(await exists(restored.id)).toBe(true);
    expect(await flagged()).toEqual(new Set());
  });

  it('a window Tagged creates, and a tab it navigates, are exempt too', async () => {
    await setAction('jump');
    await userOpens(URL_A, { active: false });
    const win = await api.windows.create({ url: URL_A });
    const [t] = await raw.tabs.query({ windowId: win.id });
    raw.fake.completeLoad((t as { id: number }).id);
    await engine.idle();
    expect(await exists((t as { id: number }).id)).toBe(true);
    const other = await userOpens('https://docs.test/other');
    await api.tabs.update(other.id, { url: URL_A });
    raw.fake.completeLoad(other.id);
    await engine.idle();
    expect(await exists(other.id)).toBe(true);
  });

  it('the exemption is short-lived: later, the same URL opened by the user is handled', async () => {
    await userOpens(URL_A, { active: false });
    await api.tabs.create({ url: URL_A, active: false }); // marked, never consumed (nothing committed)
    clock += 60_000;
    const user = await userOpens(URL_A);
    expect((await flagged()).has(user.id)).toBe(true);
  });

  it('a mark also survives a worker restart through storage.session', async () => {
    await setAction('jump');
    const existing = await userOpens(URL_A, { active: false });
    const restored = await api.tabs.create({ url: URL_A, active: true });
    // A new worker: fresh in-memory state, same storage.session.
    const reborn = createOpenMarkers({ api: raw, now: () => clock });
    expect(await reborn.consume(restored.id + 999, URL_A)).toBe(true);
    expect(await reborn.consume(restored.id + 998, URL_A)).toBe(false); // one mark, one use
    expect(await exists(existing.id)).toBe(true);
  });
});

describe('startup grace: session restore never closes anything', () => {
  it.each([
    'jump',
    'close-old',
  ] as const)('%s only flags for 10 s after a browser start', async (action) => {
    await setAction(action);
    engine.noteBrowserStart();
    const first = await userOpens(URL_A, { active: false });
    const second = await userOpens(URL_A);
    expect(await exists(first.id)).toBe(true);
    expect(await exists(second.id)).toBe(true);
    expect(await flagged()).toEqual(new Set([first.id, second.id]));
  });

  it('after the 10 s, and once No Twins has answered, the action applies again', async () => {
    await setAction('jump');
    engine.noteBrowserStart();
    await userOpens(URL_A, { active: false });
    clock += STARTUP_GRACE_MS + 1;
    // Still waiting for the No Twins ping: grace goes on.
    const early = await userOpens(URL_A);
    expect(await exists(early.id)).toBe(true);
    await refreshNoTwins(raw, () => clock, { timeoutMs: 5 });
    const later = await raw.tabs.create({ url: URL_A, active: true });
    raw.fake.completeLoad(later.id);
    await engine.idle();
    expect(await exists(later.id)).toBe(false);
  });

  it('a tab created during the grace is never closed as the older twin, even after it', async () => {
    await setAction('close-old');
    engine.noteBrowserStart();
    const restored = await userOpens(URL_A, { active: false });
    clock += STARTUP_GRACE_MS + 1;
    await refreshNoTwins(raw, () => clock, { timeoutMs: 5 });
    const fresh = await userOpens(URL_A);
    expect(await exists(restored.id)).toBe(true);
    expect(await exists(fresh.id)).toBe(true);
    expect((await flagged()).has(fresh.id)).toBe(true);
  });

  it('detectBrowserStart treats the first worker of a session as a start, a second worker is not', async () => {
    stop(); // replace the engine the suite registered with ones that detect the start
    const now = () => clock;
    const locks = createInMemoryLockManager();
    await setAction('jump');
    const first = registerDuplicates({
      api: raw,
      db,
      locks,
      now,
      sites,
      markers,
      detectBrowserStart: true,
    });
    engine = first.engine;
    stop = first.stop;
    await userOpens(URL_A, { active: false });
    const kept = await userOpens(URL_A);
    expect(await exists(kept.id)).toBe(true); // grace: flagged, not closed
    first.stop();
    // The same browser session, the worker restarted: session storage already has the marker.
    const second = registerDuplicates({
      api: raw,
      db,
      locks,
      now,
      sites,
      markers,
      detectBrowserStart: true,
    });
    engine = second.engine;
    stop = second.stop;
    clock += 1; // no grace: the tab below is handled by `jump`
    const fresh = await raw.tabs.create({ url: URL_A, active: true });
    raw.fake.completeLoad(fresh.id);
    await engine.idle();
    expect(await exists(fresh.id)).toBe(false);
  });
});

describe('hash-routed pages are different pages for closing actions', () => {
  it.each([
    ['https://a.test/app#/users/1', 'https://a.test/app#/users/2', true],
    ['https://a.test/app#/users/1', 'https://a.test/app#/users/1', false],
    ['https://a.test/app#!/x', 'https://a.test/app#!/y', true],
    ['https://a.test/app#/x', 'https://a.test/app', true],
    ['https://a.test/doc#intro', 'https://a.test/doc#outro', false],
    ['https://a.test/doc#intro', 'https://a.test/doc', false],
    ['https://a.test/doc', 'https://a.test/doc', false],
  ] as const)('%s vs %s differs: %s', (a, b, expected) => {
    expect(routedHashDiffers(a, b)).toBe(expected);
  });

  it.each([
    'jump',
    'close-old',
  ] as const)('%s never closes over a different route', async (action) => {
    await setAction(action);
    const a = await userOpens('https://spa.test/app#/users/1', { active: false });
    const b = await userOpens('https://spa.test/app#/users/2');
    expect(await exists(a.id)).toBe(true);
    expect(await exists(b.id)).toBe(true);
    expect(await flagged()).toEqual(new Set());
  });

  it('flag still treats them as duplicates; plain fragments are still ignored by jump', async () => {
    await setAction('flag');
    const a = await userOpens('https://spa.test/app#/users/1', { active: false });
    const b = await userOpens('https://spa.test/app#/users/2');
    expect(await flagged()).toEqual(new Set([a.id, b.id]));
    await setAction('jump');
    await userOpens('https://doc.test/p#intro', { active: false });
    const c = await raw.tabs.create({ url: 'https://doc.test/p#outro', active: true });
    raw.fake.completeLoad(c.id);
    await engine.idle();
    expect(await exists(c.id)).toBe(false);
  });
});

describe('what is never touched', () => {
  it('a private site is neither flagged nor closed, whatever the action', async () => {
    await setAction('close-old');
    await sites.create({ pattern: 'docs.test', private: true });
    const a = await userOpens(URL_A, { active: false });
    const b = await userOpens(URL_A);
    expect(await exists(a.id)).toBe(true);
    expect(await exists(b.id)).toBe(true);
    expect(await flagged()).toEqual(new Set());
    expect(await db.snapshots.count()).toBe(0);
  });

  it('incognito and non-web tabs are ignored', async () => {
    await setAction('jump');
    await userOpens(URL_A, { active: false });
    const inc = await raw.tabs.create({ url: URL_A, active: true });
    raw.fake.setIncognito(inc.id, true);
    raw.fake.completeLoad(inc.id);
    await engine.idle();
    expect(await exists(inc.id)).toBe(true);
  });
});

describe('No Twins pause', () => {
  it('stands down while No Twins is installed and handling duplicates', async () => {
    await setAction('jump');
    await raw.storage.session.set({
      [NO_TWINS_STATE_KEY]: { at: clock, installed: true, dedupeEnabled: true, version: '0.2.0' },
    });
    await userOpens(URL_A, { active: false });
    const fresh = await userOpens(URL_A);
    expect(await exists(fresh.id)).toBe(true);
    expect(await flagged()).toEqual(new Set());
  });

  it('works as usual when No Twins is installed but switched off, or not there', async () => {
    await raw.storage.session.set({
      [NO_TWINS_STATE_KEY]: { at: clock, installed: true, dedupeEnabled: false },
    });
    await userOpens(URL_A, { active: false });
    const t = await userOpens(URL_A);
    expect((await flagged()).has(t.id)).toBe(true);
  });
});

describe('one PR = one page (§7.17 sub-pages-as-one)', () => {
  const PR = 'https://github.com/ledger/ledger/pull/482';

  it('flags a PR sub-page opened next to the PR itself', async () => {
    const base = await userOpens(PR, { active: false });
    const files = await userOpens(`${PR}/files`);
    const flaggedNow = await flagged();
    expect(flaggedNow.has(base.id)).toBe(true);
    expect(flaggedNow.has(files.id)).toBe(true);
  });

  it('a different PR, or another repo’s PR, is not a duplicate of it', async () => {
    const base = await userOpens(PR, { active: false });
    await userOpens(`${PR}/commits`);
    const otherNumber = await userOpens('https://github.com/ledger/ledger/pull/483');
    const otherRepo = await userOpens('https://github.com/other/repo/pull/482');
    const flaggedNow = await flagged();
    expect(flaggedNow.has(base.id)).toBe(true); // its own sub-page DID collapse onto it
    expect(flaggedNow.has(otherNumber.id)).toBe(false);
    expect(flaggedNow.has(otherRepo.id)).toBe(false);
  });

  it('the Developer “Treat PR sub-pages as one page” toggle turns the collapse off', async () => {
    await updateDeveloperSettings(raw, { subPagesAsOne: false });
    const base = await userOpens(PR, { active: false });
    const files = await userOpens(`${PR}/files`);
    expect(await flagged()).toEqual(new Set());
    expect(await exists(base.id)).toBe(true);
    expect(await exists(files.id)).toBe(true);
  });

  it('the Developer master switch turns it off too', async () => {
    await updateDeveloperSettings(raw, { enabled: false });
    await userOpens(PR, { active: false });
    await userOpens(`${PR}/files`);
    expect(await flagged()).toEqual(new Set());
  });

  it('non-PR URLs on the same host are untouched by the collapse', async () => {
    await userOpens('https://github.com/ledger/ledger', { active: false });
    await userOpens('https://github.com/ledger/ledger/pull/482');
    await userOpens('https://github.com/ledger/ledger/actions/runs/1');
    expect(await flagged()).toEqual(new Set());
  });

  it('the collapse still respects the match mode for non-work pages', async () => {
    await setAction('flag');
    await userOpens('https://docs.test/page?a=1', { active: false });
    await userOpens('https://docs.test/page?a=2');
    // default match mode is ignore-hash: the query still splits them
    expect(await flagged()).toEqual(new Set());
  });

  it('a switched-off provider does not collapse its sub-pages (§7.9, review #3)', async () => {
    await updateDeveloperSettings(raw, { providers: { github: false } });
    const base = await userOpens(PR, { active: false });
    const files = await userOpens(`${PR}/files`);
    expect(await flagged()).toEqual(new Set());
    expect(await exists(base.id)).toBe(true);
    expect(await exists(files.id)).toBe(true);
    // …while an enabled provider still collapses beside them.
    const mr = 'https://gitlab.com/g/p/-/merge_requests/1';
    await userOpens(mr, { active: false });
    await userOpens(`${mr}/diffs`);
    expect((await flagged()).size).toBe(2);
  });

  it('the routed-hash guard holds when the collapse key is on in exact mode (§7.16 rule 7, review #7)', async () => {
    await setAction('jump');
    await sites.create({ pattern: 'github.com', duplicates: { match: 'exact' } });
    const routed = await userOpens(`${PR}#/route-one`, { active: false });
    const fresh = await userOpens(`${PR}#/route-two`);
    // `jump` would have closed the new tab across the `#/route` boundary; the guard must keep it.
    expect(await exists(fresh.id)).toBe(true);
    expect(await exists(routed.id)).toBe(true);
    expect(await flagged()).toEqual(new Set());
  });
});
