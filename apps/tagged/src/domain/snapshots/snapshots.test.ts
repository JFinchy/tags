import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TAB_GROUP_ID_NONE } from '../../platform/chrome-api';
import { type Env, makeEnv } from '../../test-support/env';
import type { SnapshotWindow } from '../db';
import { HOUR_MS } from '../settings';
import { captureSnapshot, hashWindows, MAX_SNAPSHOT_URL, utf8Length } from './capture';
import { discardWhenCommitted } from './lazy';
import {
  notOpenCount,
  openKeys,
  RESTORE_TAB_CAP,
  restoreSnapshotRow,
  restoreSnapshotTab,
  setCommitPolls,
  urlVerdict,
} from './restore';
import {
  registerSnapshots,
  SNAPSHOT_ALARM,
  SNAPSHOT_STARTUP_ALARM,
  scheduleStartupSnapshot,
} from './schedule';
import {
  ensureSafetySnapshot,
  listSnapshots,
  pruneStored,
  type SnapshotDeps,
  snapshotUsage,
  takeSnapshot,
} from './store';

const ORIGIN = 'chrome-extension://tagged.test';
let e: Env;
let clock: number;
let deps: SnapshotDeps;
beforeEach(() => {
  e = makeEnv();
  clock = Date.UTC(2026, 11, 17, 20, 0, 0);
  deps = {
    api: e.api,
    db: e.db,
    locks: e.locks,
    now: () => clock,
    extensionOrigin: ORIGIN,
    isPrivate: () => false,
  };
});
afterEach(() => e.close());

const A = 'https://example.com/a';
const B = 'https://example.org/b';
const C = 'https://github.io/c';

/** The browser starts with one new-tab window; make it hold `urls`. */
function openPages(...urls: string[]) {
  return urls.map((url) => e.api.fake.addTab({ url, title: `T ${url}`, active: false }));
}

describe('captureSnapshot', () => {
  it('records normal windows only: no private windows, no Tagged pages, no oversized URLs, no favicons', async () => {
    const [a] = openPages(A);
    e.api.fake.addTab({ url: `${ORIGIN}/tagged.html`, title: 'Tagged' });
    e.api.fake.addTab({ url: `https://x.test/${'p'.repeat(MAX_SNAPSHOT_URL)}` });
    e.api.fake.addTab({ url: 'chrome://settings/', title: 'Settings' });
    e.api.fake.addTab({
      url: 'https://icon.test/',
      favIconUrl: `data:image/png;base64,${'A'.repeat(2000)}`,
    });
    const secret = e.api.fake.addWindow({ focused: false });
    const [secretTab] = await e.api.tabs.query({ windowId: secret.id });
    e.api.fake.setIncognito((secretTab as { id: number }).id, true);
    e.api.fake.addTab({ windowId: secret.id, url: 'https://private.example/', active: false });
    for (const t of await e.api.tabs.query({ windowId: secret.id }))
      e.api.fake.setIncognito(t.id, true);

    const snap = await captureSnapshot(e.api, 5, 'manual', {
      extensionOrigin: ORIGIN,
      isPrivate: () => false,
    });
    const urls = snap.windows.flatMap((w) => w.tabs.map((t) => t.url));
    expect(urls).toContain(A);
    expect(urls).toContain('chrome://settings/');
    expect(urls).toContain('https://icon.test/');
    expect(urls.some((u) => u.includes('tagged.html'))).toBe(false);
    expect(urls.some((u) => u.startsWith('https://x.test/'))).toBe(false);
    expect(urls.some((u) => u.includes('private.example'))).toBe(false);
    expect(snap.windows).toHaveLength(1);
    expect(JSON.stringify(snap)).not.toContain('base64');
    expect(snap.tabCount).toBe(urls.length);
    expect(a).toBeDefined();
  });

  it('records pinned state and group title, colour, collapsed state and membership', async () => {
    const [p, g1, g2, plain] = openPages(A, B, C, 'https://plain.test/');
    await e.api.tabs.update((p as { id: number }).id, { pinned: true });
    e.api.fake.addGroup([(g1 as { id: number }).id, (g2 as { id: number }).id], {
      title: 'Work',
      color: 'red',
      collapsed: true,
    });
    const snap = await captureSnapshot(e.api, 5, 'manual', {
      extensionOrigin: ORIGIN,
      isPrivate: () => false,
    });
    const win = snap.windows[0] as SnapshotWindow;
    const byUrl = Object.fromEntries(win.tabs.map((t) => [t.url, t]));
    expect(byUrl[A]?.pinned).toBe(true);
    expect(byUrl[A]?.groupId).toBeUndefined();
    expect(byUrl[B]?.groupId).toBe(byUrl[C]?.groupId);
    expect(byUrl['https://plain.test/']?.groupId).toBeUndefined();
    expect(win.groups).toEqual([
      { id: byUrl[B]?.groupId, title: 'Work', color: 'red', collapsed: true },
    ]);
    expect(plain).toBeDefined();
  });

  it('a tab that is still loading is recorded under the URL it is going to', async () => {
    e.api.fake.addTab({ url: A, loading: true, active: false });
    const snap = await captureSnapshot(e.api, 5, 'manual', { isPrivate: () => false });
    expect(snap.windows[0]?.tabs.map((t) => t.url)).toContain(A);
  });
});

describe('hashWindows', () => {
  const win = (id: number, urls: string[], extra: Partial<SnapshotWindow['tabs'][number]>[] = []) =>
    ({
      windowId: id,
      focused: false,
      state: 'normal',
      groups: [],
      tabs: urls.map((url, i) => ({
        url,
        title: 't',
        pinned: false,
        index: i,
        active: false,
        ...extra[i],
      })),
    }) satisfies SnapshotWindow;

  it('is stable under window ids, window order, titles, active tab and focus', () => {
    const base = hashWindows([win(1, [A, B]), win(2, [C])]);
    expect(hashWindows([win(9, [C]), win(7, [A, B])])).toBe(base);
    const noisy = win(1, [A, B], [{ title: 'other', active: true }, {}]);
    expect(hashWindows([{ ...noisy, focused: true }, win(2, [C])])).toBe(base);
  });

  it.each([
    ['a URL changes', [win(1, [A, 'https://example.org/changed']), win(2, [C])]],
    ['the order of tabs changes', [win(1, [B, A]), win(2, [C])]],
    ['a tab moves to another window', [win(1, [A]), win(2, [C, B])]],
    ['a tab is pinned', [win(1, [A, B], [{ pinned: true }]), win(2, [C])]],
    [
      'a tab joins a group',
      [
        {
          ...win(1, [A, B], [{ groupId: 5 }]),
          groups: [{ id: 5, title: 'g', color: 'red' as const, collapsed: false }],
        },
        win(2, [C]),
      ],
    ],
    ['a tab is added', [win(1, [A, B, 'https://more.test/']), win(2, [C])]],
  ])('changes when %s', (_name, windows) => {
    expect(hashWindows(windows)).not.toBe(hashWindows([win(1, [A, B]), win(2, [C])]));
  });

  it('a renamed group changes it; a collapsed one does not', () => {
    const grouped = (title: string, collapsed: boolean): SnapshotWindow => ({
      ...win(1, [A, B], [{ groupId: 5 }, { groupId: 5 }]),
      groups: [{ id: 5, title, color: 'red', collapsed }],
    });
    expect(hashWindows([grouped('x', true)])).toBe(hashWindows([grouped('x', false)]));
    expect(hashWindows([grouped('y', false)])).not.toBe(hashWindows([grouped('x', false)]));
  });
});

describe('takeSnapshot', () => {
  it('never stores an empty snapshot', async () => {
    // Close the only tab's page by replacing the window with one that only holds Tagged.
    const tab = (await e.api.tabs.query({}))[0] as { id: number };
    await e.api.tabs.update(tab.id, { url: `${ORIGIN}/tagged.html` });
    e.api.fake.completeLoad(tab.id);
    expect(await takeSnapshot(deps, 'manual')).toEqual({ status: 'empty' });
    expect(await e.db.snapshots.count()).toBe(0);
  });

  it('stores a snapshot, then reuses the newest row when nothing changed (takenAt moves forward)', async () => {
    openPages(A, B);
    const first = await takeSnapshot(deps, 'alarm');
    expect(first.status).toBe('stored');
    clock += 30 * 60_000;
    const second = await takeSnapshot(deps, 'manual');
    expect(second.status).toBe('unchanged');
    const rows = await listSnapshots(e.db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reason: 'alarm', takenAt: clock });
  });

  it('stores a new row when the state changed, and again when it returns to an older state', async () => {
    const [t] = openPages(A);
    await takeSnapshot(deps, 'alarm');
    clock += 1000;
    const [u] = openPages(B);
    await takeSnapshot(deps, 'alarm');
    clock += 1000;
    await e.api.tabs.remove((u as { id: number }).id);
    expect((await takeSnapshot(deps, 'alarm')).status).toBe('stored');
    expect(await e.db.snapshots.count()).toBe(3);
    expect(t).toBeDefined();
  });

  it('a row stamped by a wrong clock comes back to real time, and never stays newest by its date', async () => {
    const real = clock;
    openPages(A);
    clock = Date.UTC(2030, 0, 1); // the clock jumps ahead
    const first = await takeSnapshot(deps, 'alarm');
    expect(first).toMatchObject({
      status: 'stored',
      snapshot: { takenAt: Date.UTC(2030, 0, 1), seq: 1 },
    });
    clock = real + 60_000; // and comes back
    const again = await takeSnapshot(deps, 'alarm');
    expect(again.status).toBe('unchanged');
    expect((await listSnapshots(e.db))[0]?.takenAt).toBe(real + 60_000);
    // A changed state afterwards is a normal new row, newest by write order.
    openPages(B);
    clock += 60_000;
    const next = await takeSnapshot(deps, 'alarm');
    expect(next).toMatchObject({ status: 'stored', snapshot: { seq: 2 } });
    expect((await listSnapshots(e.db)).map((r) => r.seq)).toEqual([2, 1]);
  });

  it('while the clock is wrong, the last written row is still the newest (unchanged check, listing)', async () => {
    openPages(A);
    clock = Date.UTC(2030, 0, 1);
    await takeSnapshot(deps, 'alarm'); // seq 1, dated 2030
    clock = Date.UTC(2026, 11, 18);
    openPages(B);
    const second = await takeSnapshot(deps, 'alarm'); // seq 2, dated 2026
    expect(second).toMatchObject({ status: 'stored' });
    // The same state again matches the LAST WRITTEN row (seq 2), not the 2030 one.
    clock += 1000;
    expect((await takeSnapshot(deps, 'alarm')).status).toBe('unchanged');
    expect((await listSnapshots(e.db)).map((r) => r.seq)).toEqual([2, 1]);
  });

  it('an unchanged state bumped by a safety snapshot says why it was taken last', async () => {
    openPages(A);
    await takeSnapshot(deps, 'alarm');
    clock += 1000;
    expect((await ensureSafetySnapshot(deps, 'before-bulk-close')).ok).toBe(true);
    expect((await listSnapshots(e.db))[0]?.reason).toBe('before-bulk-close');
    clock += 1000;
    await takeSnapshot(deps, 'alarm'); // an automatic bump keeps the reason
    expect((await listSnapshots(e.db))[0]?.reason).toBe('before-bulk-close');
  });

  describe('automatic snapshots of a browser with no web page open', () => {
    it.each([
      'alarm',
      'startup',
      'before-shelf',
    ] as const)('a %s snapshot is skipped, so a bare new-tab page cannot shadow the good one', async (reason) => {
      openPages(A, B);
      await takeSnapshot(deps, 'manual');
      for (const t of await e.api.tabs.query({}))
        await e.api.tabs.remove(t.id).catch(() => undefined);
      e.api.fake.addTab({}); // chrome://newtab
      clock += 60_000;
      expect(await takeSnapshot(deps, reason)).toEqual({
        status: 'skipped',
        reason: 'nothing-restored',
      });
      expect(await e.db.snapshots.count()).toBe(1);
    });

    it.each(['manual', 'before-bulk-close'] as const)('a %s snapshot is exempt', async (reason) => {
      openPages(A);
      await takeSnapshot(deps, 'manual');
      for (const t of await e.api.tabs.query({}))
        await e.api.tabs.remove(t.id).catch(() => undefined);
      e.api.fake.addTab({ url: 'chrome://settings/', active: true });
      clock += 60_000;
      expect((await takeSnapshot(deps, reason)).status).toBe('stored');
    });
  });

  describe('storage caps', () => {
    it('bytes are UTF-8: a title of 4-byte characters counts 4 bytes per character', async () => {
      openPages(A);
      const [tab] = await e.api.tabs.query({});
      e.api.fake.setTabTitle(tab?.id as number, '😀'.repeat(100));
      const snap = await captureSnapshot(e.api, clock, 'manual', {
        extensionOrigin: ORIGIN,
        isPrivate: () => false,
      });
      const json = JSON.stringify(snap.windows);
      expect(snap.bytes).toBe(new TextEncoder().encode(json).length);
    });

    it('over the per-row cap, a snapshot is stored without titles', async () => {
      openPages(A, B, C);
      const small = { ...deps, maxRowBytes: 600 };
      const tabs = await e.api.tabs.query({});
      for (const t of tabs) e.api.fake.setTabTitle(t.id, 'T'.repeat(400));
      const full = await captureSnapshot(e.api, clock, 'manual', {
        extensionOrigin: ORIGIN,
        isPrivate: () => false,
      });
      expect(full.bytes).toBeGreaterThan(600);
      const res = await takeSnapshot(small, 'manual');
      expect(res.status).toBe('stored');
      const row = (await listSnapshots(e.db))[0];
      expect(row?.windows.flatMap((w) => w.tabs).every((t) => t.title === '')).toBe(true);
      expect(row?.windows.flatMap((w) => w.tabs.map((t) => t.url))).toEqual(
        expect.arrayContaining([A, B, C])
      );
      expect(row?.bytes).toBeLessThanOrEqual(600);
    });

    it('still over without titles: not stored, and a safety snapshot reports it', async () => {
      openPages(A, B, C);
      const tiny = { ...deps, maxRowBytes: 100 };
      const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      expect(await takeSnapshot(tiny, 'manual')).toEqual({
        status: 'skipped',
        reason: 'too-large',
      });
      expect(await e.db.snapshots.count()).toBe(0);
      const safety = await ensureSafetySnapshot(tiny, 'before-bulk-close');
      expect(safety.ok).toBe(false);
      err.mockRestore();
    });
  });

  it('a startup snapshot of a browser that restored nothing does not displace the good ones', async () => {
    openPages(A, B, C);
    await takeSnapshot(deps, 'alarm');
    // Restart: every tab is gone and the browser shows a bare new-tab page.
    for (const t of await e.api.tabs.query({}))
      await e.api.tabs.remove(t.id).catch(() => undefined);
    e.api.fake.addTab({});
    clock += 5 * 60_000;
    expect(await takeSnapshot(deps, 'startup')).toEqual({
      status: 'skipped',
      reason: 'nothing-restored',
    });
    const rows = await listSnapshots(e.db);
    expect(rows).toHaveLength(1);
    // The three pages and the browser's own new-tab page.
    expect(rows[0]?.tabCount).toBe(4);
  });

  it('a startup snapshot of a session that did restore is stored', async () => {
    openPages(A);
    expect((await takeSnapshot(deps, 'startup')).status).toBe('stored');
  });

  it('prunes after every write', async () => {
    const old = clock - 30 * 24 * HOUR_MS;
    await e.db.snapshots.bulkPut(
      [1, 2, 3, 4].map((n) => ({
        id: `old${n}`,
        takenAt: old - n * HOUR_MS,
        reason: 'alarm' as const,
        windows: [],
        tabCount: 1,
        hash: `h${n}`,
        bytes: 10,
        seq: 10 - n,
        restorable: 1,
      }))
    );
    openPages(A);
    await takeSnapshot(deps, 'alarm');
    const ids = (await listSnapshots(e.db)).map((s) => s.id);
    // The newest 3 overall are kept: the new one and the two newest old ones.
    expect(ids).toHaveLength(3);
    expect(ids).toContain('old1');
    expect(ids).toContain('old2');
  });

  it('pruning pulls EVERY future-dated row back to now (a wrong clock must not leave rows with age 0 forever)', async () => {
    const row = (id: string, takenAt: number, seq: number) => ({
      id,
      takenAt,
      reason: 'alarm' as const,
      windows: [],
      tabCount: 1,
      hash: id,
      bytes: 10,
      seq,
      restorable: 1,
    });
    await e.db.snapshots.bulkPut([
      row('future-a', clock + 400 * 24 * HOUR_MS, 1),
      row('future-b', clock + 200 * 24 * HOUR_MS, 2),
      row('newest-1', clock - HOUR_MS, 10),
      row('newest-2', clock - 2 * HOUR_MS, 11),
      row('newest-3', clock - 3 * HOUR_MS, 12),
    ]);
    await pruneStored(e.db, clock);
    const times = Object.fromEntries((await listSnapshots(e.db)).map((s) => [s.id, s.takenAt]));
    expect(times['future-a']).toBe(clock);
    expect(times['future-b']).toBe(clock);
    // Rows from the past are untouched.
    expect(times['newest-1']).toBe(clock - HOUR_MS);
  });

  it('reports the storage used', async () => {
    openPages(A);
    await takeSnapshot(deps, 'alarm');
    const usage = await snapshotUsage(e.db);
    expect(usage.count).toBe(1);
    expect(usage.bytes).toBeGreaterThan(50);
  });
});

describe('ensureSafetySnapshot', () => {
  it('returns the id of the stored snapshot, and the same id while nothing changes', async () => {
    openPages(A);
    const first = await ensureSafetySnapshot(deps, 'before-bulk-close');
    const again = await ensureSafetySnapshot(deps, 'before-shelf');
    expect(first.ok && again.ok && first.snapshotId === again.snapshotId).toBe(true);
    expect(await e.db.snapshots.count()).toBe(1);
  });

  it('reports a failure as a value (the database refuses the write)', async () => {
    openPages(A);
    vi.spyOn(e.db.snapshots, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
    const r = await ensureSafetySnapshot(deps, 'before-bulk-close');
    expect(r).toEqual({ ok: false, error: 'QuotaExceededError' });
  });

  it('reports a failure as a value (the browser cannot be read)', async () => {
    e.api.fake.failNext('windows.getAll', 'boom');
    expect(await ensureSafetySnapshot(deps, 'before-shelf')).toEqual({ ok: false, error: 'boom' });
  });
});

describe('the alarms (§7.16 rules 2 and 4)', () => {
  it('registers the periodic alarm once, and an alarm firing takes a snapshot of the state now', async () => {
    openPages(A);
    const reg = registerSnapshots(deps);
    await reg.ready;
    const alarm = await e.api.alarms.get(SNAPSHOT_ALARM);
    expect(alarm?.periodInMinutes).toBe(30);
    e.api.fake.fireAlarm(SNAPSHOT_ALARM);
    await vi.waitFor(async () => expect(await e.db.snapshots.count()).toBe(1));
    // Two more firings in a row change nothing: no counting of firings.
    e.api.fake.fireAlarm(SNAPSHOT_ALARM);
    e.api.fake.fireAlarm(SNAPSHOT_ALARM);
    await new Promise((r) => setTimeout(r, 20));
    expect(await e.db.snapshots.count()).toBe(1);
    reg.stop();
  });

  it('re-registering does not push an existing alarm back', async () => {
    const reg = registerSnapshots(deps);
    await reg.ready;
    const before = await e.api.alarms.get(SNAPSHOT_ALARM);
    clock += 10 * 60_000;
    const again = registerSnapshots(deps);
    await again.ready;
    expect((await e.api.alarms.get(SNAPSHOT_ALARM))?.scheduledTime).toBe(before?.scheduledTime);
    reg.stop();
    again.stop();
  });

  it('a startup alarm takes a startup snapshot', async () => {
    openPages(A);
    const reg = registerSnapshots(deps);
    await scheduleStartupSnapshot(e.api);
    expect(await e.api.alarms.get(SNAPSHOT_STARTUP_ALARM)).toBeDefined();
    e.api.fake.fireAlarm(SNAPSHOT_STARTUP_ALARM);
    await vi.waitFor(async () => expect((await listSnapshots(e.db))[0]?.reason).toBe('startup'));
    reg.stop();
  });

  it('ignores other alarms', async () => {
    openPages(A);
    const reg = registerSnapshots(deps);
    await e.api.alarms.create('shelf-sweep', { delayInMinutes: 1 });
    e.api.fake.fireAlarm('shelf-sweep');
    await new Promise((r) => setTimeout(r, 20));
    expect(await e.db.snapshots.count()).toBe(0);
    reg.stop();
  });
});

describe('urlVerdict', () => {
  it.each([
    ['https://example.com/', 'ok'],
    ['http://localhost:3000/x', 'ok'],
    ['about:blank', 'ok'],
    ['about:srcdoc', 'internal'],
    ['about:config', 'internal'],
    ['chrome://settings/', 'internal'],
    ['edge://flags', 'internal'],
    ['chrome-untrusted://x/', 'internal'],
    ['view-source:https://example.com/', 'internal'],
    ['file:///etc/hosts', 'file'],
    ['javascript:alert(1)', 'script'],
    ['data:text/html,hi', 'script'],
    ['blob:https://example.com/uuid', 'script'],
    ['chrome-extension://abcdef/page.html', 'extension'],
    ['moz-extension://abcdef/page.html', 'extension'],
    ['ftp://example.com/', 'other'],
    ['not a url', 'other'],
    ['', 'other'],
  ])('%s is %s', (url, verdict) => {
    expect(urlVerdict(url)).toBe(verdict);
  });
});

describe('restoreSnapshotRow', () => {
  /** A stored snapshot with the given windows, then a browser holding only `open`. */
  async function scenario(
    windows: Array<{
      tabs: Array<Partial<SnapshotWindow['tabs'][number]> & { url: string }>;
      groups?: SnapshotWindow['groups'];
    }>,
    open: string[] = []
  ) {
    const snap = {
      id: 'snap',
      takenAt: 1,
      reason: 'manual' as const,
      windows: windows.map((w, i) => ({
        windowId: 100 + i,
        focused: i === 0,
        state: 'normal',
        groups: w.groups ?? [],
        tabs: w.tabs.map((t, j) => ({
          title: t.url,
          pinned: false,
          index: j,
          active: j === 0,
          ...t,
        })),
      })),
      tabCount: windows.reduce((n, w) => n + w.tabs.length, 0),
      hash: 'h',
      bytes: 1,
      seq: 1,
      restorable: 1,
    };
    await e.db.snapshots.put(snap);
    for (const t of await e.api.tabs.query({}))
      await e.api.tabs.remove(t.id).catch(() => undefined);
    if (open.length > 0) {
      for (const url of open) e.api.fake.addTab({ url, active: false });
    } else {
      e.api.fake.addTab({});
    }
    return snap;
  }
  const liveWindows = async () => {
    const all = await e.api.windows.getAll();
    const out: Array<{ id: number; tabs: Awaited<ReturnType<typeof e.api.tabs.query>> }> = [];
    for (const w of all) out.push({ id: w.id, tabs: await e.api.tabs.query({ windowId: w.id }) });
    return out;
  };

  it('opens each window as a NEW window, in order, and does not touch the existing one', async () => {
    const snap = await scenario(
      [{ tabs: [{ url: A }, { url: B }] }, { tabs: [{ url: C }] }],
      ['https://keep.test/']
    );
    const before = (await liveWindows()).map((w) => w.id);
    const res = await restoreSnapshotRow(e.api, snap, { locks: e.locks, confirmed: true });
    expect(res).toMatchObject({ status: 'restored', counts: { windows: 2, tabs: 3 } });
    const after = await liveWindows();
    expect(after).toHaveLength(3);
    expect(after.filter((w) => before.includes(w.id))[0]?.tabs.map((t) => t.url)).toEqual([
      'https://keep.test/',
    ]);
    const fresh = after.filter((w) => !before.includes(w.id));
    expect(fresh.map((w) => w.tabs.map((t) => t.url || t.pendingUrl))).toEqual([[A, B], [C]]);
  });

  it('skips URLs that are already open (strict key), and reports the count', async () => {
    const snap = await scenario([{ tabs: [{ url: A }, { url: B }, { url: `${A}?x=1` }] }], [A]);
    const res = await restoreSnapshotRow(e.api, snap, { locks: e.locks });
    expect(res).toMatchObject({ status: 'restored', counts: { tabs: 2, alreadyOpen: 1 } });
    const opened = (await e.api.tabs.query({})).map((t) => t.url || t.pendingUrl);
    expect(opened.filter((u) => u === A)).toHaveLength(1);
    expect(opened).toContain(`${A}?x=1`);
  });

  it('a page open only in a private window is not "already open"', async () => {
    const snap = await scenario([{ tabs: [{ url: A }] }]);
    const w = e.api.fake.addWindow({ focused: false });
    const t = e.api.fake.addTab({ windowId: w.id, url: A, active: false });
    e.api.fake.setIncognito(t.id, true);
    expect(await openKeys(e.api)).not.toContain(A);
    expect(notOpenCount(snap, await openKeys(e.api))).toBe(1);
  });

  it('skips pages a restore may not open, counted by reason', async () => {
    const snap = await scenario([
      {
        tabs: [
          { url: A },
          { url: 'chrome://settings/' },
          { url: 'edge://flags/' },
          { url: 'about:config' },
          { url: 'file:///tmp/x.html' },
          { url: 'javascript:alert(1)' },
          { url: 'data:text/html,hi' },
          { url: 'chrome-extension://abc/x.html' },
          { url: 'about:blank' },
        ],
      },
    ]);
    const res = await restoreSnapshotRow(e.api, snap, { locks: e.locks });
    expect(res).toMatchObject({
      status: 'restored',
      counts: { tabs: 2, skipped: { internal: 3, file: 1, script: 2, extension: 1, other: 0 } },
    });
    const urls = (await e.api.tabs.query({})).map((t) => t.url || t.pendingUrl);
    for (const bad of [
      'chrome://settings/',
      'edge://flags/',
      'file:///tmp/x.html',
      'javascript:alert(1)',
      'data:text/html,hi',
    ]) {
      expect(urls).not.toContain(bad);
    }
  });

  it('recreates pinned tabs, groups (title, colour, collapsed) and their order', async () => {
    const snap = await scenario([
      {
        tabs: [
          { url: A, pinned: true },
          { url: B, groupId: 7 },
          { url: C, groupId: 7 },
          { url: 'https://after.test/' },
          { url: 'https://g2.test/', groupId: 9 },
        ],
        groups: [
          { id: 7, title: 'Work', color: 'red', collapsed: true },
          { id: 9, title: 'Read', color: 'blue', collapsed: false },
        ],
      },
    ]);
    const before = new Set((await liveWindows()).map((w) => w.id));
    await restoreSnapshotRow(e.api, snap, { locks: e.locks, lazy: false });
    const win = (await liveWindows()).find((w) => !before.has(w.id));
    const tabs = win?.tabs ?? [];
    expect(tabs.map((t) => t.url || t.pendingUrl)).toEqual([
      A,
      B,
      C,
      'https://after.test/',
      'https://g2.test/',
    ]);
    expect(tabs.map((t) => t.pinned)).toEqual([true, false, false, false, false]);
    expect(tabs[1]?.groupId).toBe(tabs[2]?.groupId);
    expect(tabs[1]?.groupId).not.toBe(TAB_GROUP_ID_NONE);
    expect(tabs[3]?.groupId).toBe(TAB_GROUP_ID_NONE);
    const groups = await e.api.tabGroups.query({ windowId: win?.id });
    expect(groups.map((g) => [g.title, g.color, g.collapsed]).sort()).toEqual([
      ['Read', 'blue', false],
      ['Work', 'red', true],
    ]);
  });

  it('lazy restore: only the first tab of each window stays loaded', async () => {
    const snap = await scenario([
      { tabs: [{ url: A }, { url: B }, { url: C }] },
      { tabs: [{ url: 'https://w2a.test/' }, { url: 'https://w2b.test/' }] },
    ]);
    const before = new Set((await liveWindows()).map((w) => w.id));
    const res = await restoreSnapshotRow(e.api, snap, { locks: e.locks });
    expect(res).toMatchObject({ counts: { tabs: 5, discarded: 3, loadedEager: 0 } });
    const fresh = (await liveWindows()).filter((w) => !before.has(w.id));
    for (const w of fresh) {
      expect(w.tabs.map((t) => t.discarded === true)).toEqual(w.tabs.map((_, i) => i > 0));
    }
  });

  it('a tab that cannot be discarded is left loading and counted', async () => {
    const snap = await scenario([{ tabs: [{ url: A }, { url: B }] }]);
    e.api.fake.failNext('tabs.discard', 'Cannot discard');
    const res = await restoreSnapshotRow(e.api, snap, { locks: e.locks });
    expect(res).toMatchObject({ counts: { tabs: 2, discarded: 0, loadedEager: 1 } });
  });

  it('lazy: false keeps every tab loading', async () => {
    const snap = await scenario([{ tabs: [{ url: A }, { url: B }] }]);
    await restoreSnapshotRow(e.api, snap, { locks: e.locks, lazy: false });
    expect((await e.api.tabs.query({})).some((t) => t.discarded === true)).toBe(false);
  });

  it('two restores at once (palette plus Snapshots view) open every tab once', async () => {
    const snap = await scenario(
      [{ tabs: [{ url: A }, { url: B }, { url: C }] }],
      ['https://keep.test/']
    );
    const [r1, r2] = await Promise.all([
      restoreSnapshotRow(e.api, snap, { locks: e.locks }),
      restoreSnapshotRow(e.api, snap, { locks: e.locks }),
    ]);
    const tabs = (r1 as { counts: { tabs: number } }).counts.tabs;
    const dupes = (r2 as { counts: { tabs: number; alreadyOpen: number } }).counts;
    expect([tabs, dupes.tabs].sort()).toEqual([0, 3]);
    expect(dupes.alreadyOpen === 3 || tabs === 0).toBe(true);
    const urls = (await e.api.tabs.query({})).map((t) => t.url || t.pendingUrl);
    expect(urls.filter((u) => u === A)).toHaveLength(1);
    expect(urls.filter((u) => u === B)).toHaveLength(1);
    expect(urls.filter((u) => u === C)).toHaveLength(1);
  });

  it('collapses the groups it created, not a look-alike by title and colour', async () => {
    const snap = await scenario([
      {
        tabs: [{ url: A }, { url: B, groupId: 7 }, { url: C, groupId: 8 }],
        groups: [
          { id: 7, title: 'Same', color: 'red', collapsed: false },
          { id: 8, title: 'Same', color: 'red', collapsed: true },
        ],
      },
    ]);
    const before = new Set((await liveWindows()).map((w) => w.id));
    await restoreSnapshotRow(e.api, snap, { locks: e.locks });
    const win = (await liveWindows()).find((w) => !before.has(w.id));
    const tabs = [...(win?.tabs ?? [])].sort((x, y) => x.index - y.index);
    const collapsed = new Map(
      (await e.api.tabGroups.query({ windowId: win?.id })).map((g) => [g.id, g.collapsed])
    );
    expect(collapsed.get(tabs[1]?.groupId as number)).toBe(false);
    expect(collapsed.get(tabs[2]?.groupId as number)).toBe(true);
  });

  it('leaves a collapsed group expanded when it holds the active tab, without an error', async () => {
    const snap = await scenario([
      {
        tabs: [{ url: A, groupId: 7 }, { url: B }],
        groups: [{ id: 7, title: 'First', color: 'red', collapsed: true }],
      },
    ]);
    const before = new Set((await liveWindows()).map((w) => w.id));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await restoreSnapshotRow(e.api, snap, { locks: e.locks });
    const win = (await liveWindows()).find((w) => !before.has(w.id));
    expect((await e.api.tabGroups.query({ windowId: win?.id })).map((g) => g.collapsed)).toEqual([
      false,
    ]);
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it('a tab closed while the restore runs is counted as vanished, not as loaded eagerly', async () => {
    const snap = await scenario([{ tabs: [{ url: A }, { url: B }, { url: C }] }]);
    e.api.fake.beforeCall(
      'tabs.discard',
      async () => {
        const gone = (await e.api.tabs.query({})).find((t) => (t.url || t.pendingUrl) === C);
        if (gone) await e.api.tabs.remove(gone.id);
      },
      { skip: 1 }
    ); // the second discard is the last tab's: it is closed just before
    const res = await restoreSnapshotRow(e.api, snap, { locks: e.locks });
    expect(res).toMatchObject({ counts: { tabs: 2, vanished: 1, loadedEager: 0, discarded: 1 } });
  });

  it('restores only the chosen windows', async () => {
    const snap = await scenario([{ tabs: [{ url: A }] }, { tabs: [{ url: B }] }]);
    const res = await restoreSnapshotRow(e.api, snap, { locks: e.locks, windowIds: [101] });
    expect(res).toMatchObject({ counts: { windows: 1, tabs: 1 } });
    const urls = (await e.api.tabs.query({})).map((t) => t.url || t.pendingUrl);
    expect(urls).toContain(B);
    expect(urls).not.toContain(A);
  });

  it('asks for confirmation above 50 tabs and opens nothing until confirmed', async () => {
    const tabs = Array.from({ length: 51 }, (_, i) => ({ url: `https://many.test/${i}` }));
    const snap = await scenario([{ tabs }]);
    const opened = (await e.api.tabs.query({})).length;
    expect(await restoreSnapshotRow(e.api, snap, { locks: e.locks })).toEqual({
      status: 'confirm',
      wouldOpen: 51,
    });
    expect((await e.api.tabs.query({})).length).toBe(opened);
    const ok = await restoreSnapshotRow(e.api, snap, { locks: e.locks, confirmed: true });
    expect(ok).toMatchObject({ status: 'restored', counts: { tabs: 51 } });
  });

  it('50 tabs need no confirmation', async () => {
    const snap = await scenario([
      { tabs: Array.from({ length: 50 }, (_, i) => ({ url: `https://fifty.test/${i}` })) },
    ]);
    expect((await restoreSnapshotRow(e.api, snap, { locks: e.locks })).status).toBe('restored');
  });

  it('never opens more than 300 tabs', async () => {
    const snap = await scenario([
      { tabs: Array.from({ length: 200 }, (_, i) => ({ url: `https://cap.test/a${i}` })) },
      { tabs: Array.from({ length: 150 }, (_, i) => ({ url: `https://cap.test/b${i}` })) },
    ]);
    const res = await restoreSnapshotRow(e.api, snap, { locks: e.locks, confirmed: true });
    expect(res).toMatchObject({
      status: 'restored',
      counts: { tabs: RESTORE_TAB_CAP, overCap: 50 },
    });
  });

  it('restoring twice opens nothing the second time', async () => {
    const snap = await scenario([{ tabs: [{ url: A }, { url: B }] }]);
    await restoreSnapshotRow(e.api, snap, { locks: e.locks, lazy: false });
    // Discarded or not, their URLs are open now.
    const again = await restoreSnapshotRow(e.api, snap, { locks: e.locks, lazy: false });
    expect(again).toMatchObject({
      status: 'restored',
      counts: { tabs: 0, alreadyOpen: 2, windows: 0 },
    });
  });

  it('a window whose every tab is skipped opens no window', async () => {
    const snap = await scenario([{ tabs: [{ url: 'chrome://settings/' }] }]);
    const before = (await e.api.windows.getAll()).length;
    await restoreSnapshotRow(e.api, snap, { locks: e.locks });
    expect((await e.api.windows.getAll()).length).toBe(before);
  });
});

describe('restoreSnapshotTab', () => {
  const snap = {
    id: 's',
    takenAt: 1,
    reason: 'manual' as const,
    windows: [
      {
        windowId: 5,
        focused: true,
        state: 'normal',
        groups: [],
        tabs: [
          { url: A, title: 'a', pinned: false, index: 0, active: true },
          { url: 'chrome://settings/', title: 's', pinned: false, index: 1, active: false },
        ],
      },
    ],
    tabCount: 2,
    hash: 'h',
    bytes: 1,
    seq: 1,
    restorable: 1,
  };

  it('opens one tab in the named window; refuses an open page, a blocked page and a missing one', async () => {
    const win = await e.api.windows.create({ url: 'https://other.test/' });
    const opened = await restoreSnapshotTab(e.api, snap, { windowId: 5, tabIndex: 0 }, win.id);
    expect(opened.status).toBe('opened');
    expect(
      (await e.api.tabs.query({ windowId: win.id })).map((t) => t.url || t.pendingUrl)
    ).toContain(A);
    expect(await restoreSnapshotTab(e.api, snap, { windowId: 5, tabIndex: 0 }, win.id)).toEqual({
      status: 'already-open',
    });
    expect(await restoreSnapshotTab(e.api, snap, { windowId: 5, tabIndex: 1 })).toEqual({
      status: 'blocked',
      reason: 'internal',
    });
    expect(await restoreSnapshotTab(e.api, snap, { windowId: 5, tabIndex: 9 })).toEqual({
      status: 'not-found',
    });
    expect(await restoreSnapshotTab(e.api, snap, { windowId: 6, tabIndex: 0 })).toEqual({
      status: 'not-found',
    });
  });
});

describe('utf8Length', () => {
  it('property: equals the length of the TextEncoder bytes, whatever the characters', () => {
    const text = fc
      .array(fc.integer({ min: 0, max: 0x10ffff }).filter((c) => c < 0xd800 || c > 0xdfff))
      .map((cs) => String.fromCodePoint(...cs));
    fc.assert(
      fc.property(text, (t) => {
        expect(utf8Length(t)).toBe(new TextEncoder().encode(t).length);
      })
    );
  });

  it.each([
    ['', 0],
    ['abc', 3],
    ['é', 2],
    ['日本', 6],
    ['😀', 4],
  ])('%j is %i bytes', (t, n) => {
    expect(utf8Length(t)).toBe(n);
  });
});

describe('discardWhenCommitted', () => {
  afterEach(() => setCommitPolls(0));

  const loadingTabs = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      e.api.fake.addTab({ url: `https://lazy.test/${i}`, active: false, loading: true })
    );

  it('waits for the URL to commit before discarding, so no tab is discarded blank', async () => {
    setCommitPolls(40);
    const tabs = loadingTabs(3);
    expect(tabs.every((t) => !t.url)).toBe(true);
    const discardedWithUrl: boolean[] = [];
    e.api.fake.beforeCall('tabs.discard', () => undefined);
    const orig = e.api.tabs.discard.bind(e.api.tabs);
    vi.spyOn(e.api.tabs, 'discard').mockImplementation(async (id) => {
      discardedWithUrl.push(Boolean((await e.api.tabs.get(id)).url));
      return orig(id);
    });
    setTimeout(() => {
      for (const t of tabs) e.api.fake.completeLoad(t.id);
    }, 100);
    const out = await discardWhenCommitted(e.api, tabs, { deadlineAt: Date.now() + 5_000 });
    expect(out.map((o) => o.outcome)).toEqual(['discarded', 'discarded', 'discarded']);
    expect(discardedWithUrl).toEqual([true, true, true]);
  });

  it('a tab that never commits is left loading, and a past deadline does not wait at all', async () => {
    setCommitPolls(40);
    const tabs = loadingTabs(2);
    const started = Date.now();
    const out = await discardWhenCommitted(e.api, tabs, { deadlineAt: Date.now() - 1 });
    expect(out.map((o) => o.outcome)).toEqual(['loading', 'loading']);
    expect(Date.now() - started).toBeLessThan(500);
    expect((await e.api.tabs.get(tabs[0]?.id as number)).discarded).not.toBe(true);
  });

  it('runs the waits concurrently, at most 6 at a time', async () => {
    setCommitPolls(3);
    const tabs = loadingTabs(14);
    let inFlight = 0;
    let peak = 0;
    const orig = e.api.tabs.get.bind(e.api.tabs);
    vi.spyOn(e.api.tabs, 'get').mockImplementation(async (id) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return orig(id);
    });
    await discardWhenCommitted(e.api, tabs, { deadlineAt: Date.now() + 5_000 });
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(6);
  });

  it('a tab closed meanwhile is reported gone', async () => {
    setCommitPolls(5);
    const [tab] = loadingTabs(1);
    await e.api.tabs.remove((tab as { id: number }).id);
    const out = await discardWhenCommitted(e.api, [tab as never], {
      deadlineAt: Date.now() + 1000,
    });
    expect(out[0]?.outcome).toBe('gone');
  });
});

setCommitPolls(0);
