import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Tab, WINDOW_ID_NONE } from '../../platform/chrome-api';
import { createFakeChromeApi, type FakeChromeApi } from '../../platform/chrome-api.fake';
import { noSites } from '../../test-support/no-sites';
import {
  createMruTracker,
  focusTab,
  MRU_CAP,
  MRU_LOCAL_KEY,
  MRU_SESSION_KEY,
  type MruTracker,
  rebuildOrder,
} from './index';

let clock = 1_000_000;
const now = () => {
  clock += 10;
  return clock;
};

let api: FakeChromeApi;
let mru: MruTracker;
beforeEach(() => {
  clock = 1_000_000;
  api = createFakeChromeApi({ now });
  mru = createMruTracker(api, { sites: noSites, now, persistThrottleMs: 0 });
});
afterEach(() => mru.stop());

const open = async (path: string, windowId?: number) =>
  api.fake.addTab({ url: `https://example.com/${path}`, title: path, windowId });
const activate = (id: number) => api.tabs.update(id, { active: true });

describe('previousTab', () => {
  it('returns the tab activated before the current one', async () => {
    const a = await open('a');
    const b = await open('b');
    await activate(a.id);
    await activate(b.id);
    expect((await mru.previousTab(b.id))?.id).toBe(a.id);
  });

  it('toggles A, B, A, B', async () => {
    const a = await open('a');
    const b = await open('b');
    let current = b.id;
    await activate(a.id);
    await activate(b.id);
    const seen: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const prev = await mru.previousTab(current);
      seen.push(prev?.id ?? -1);
      await activate(prev?.id ?? -1);
      current = prev?.id ?? -1;
    }
    expect(seen).toEqual([a.id, b.id, a.id, b.id, a.id]);
    expect((await mru.order()).slice(0, 2)).toEqual([a.id, b.id]);
  });

  it('skips a tab that was closed, and uses the next most recent', async () => {
    const a = await open('a');
    const b = await open('b');
    const c = await open('c');
    await activate(a.id);
    await activate(b.id);
    await activate(c.id);
    await api.tabs.remove(b.id);
    expect(await mru.order()).not.toContain(b.id);
    expect((await mru.previousTab(c.id))?.id).toBe(a.id);
  });

  it('skips a closed tab even when the removal event was missed', async () => {
    const a = await open('a');
    const b = await open('b');
    const c = await open('c');
    await activate(a.id);
    await activate(b.id);
    await activate(c.id);
    await mru.order();
    // The worker was asleep: no listener saw the removal.
    mru.stop();
    const stale = createMruTracker(api, { sites: noSites, now, persistThrottleMs: 0 });
    await stale.ready;
    stale.stop();
    await api.tabs.remove(b.id);
    expect((await stale.previousTab(c.id))?.id).toBe(a.id);
  });

  it('works across windows, and a window focus change alone counts', async () => {
    const a = await open('a');
    const w2 = await api.windows.create({ url: 'https://example.com/w2', focused: false });
    await api.fake.completeLoad((await api.tabs.query({ windowId: w2.id }))[0]?.id as number);
    const [t2] = await api.tabs.query({ windowId: w2.id });
    await activate(a.id);
    // No tab change, only the window gets focus.
    await api.windows.update(w2.id, { focused: true });
    expect((await mru.order())[0]).toBe(t2?.id);
    expect((await mru.previousTab(t2?.id as number))?.id).toBe(a.id);
    await api.windows.update(a.windowId, { focused: true });
    expect((await mru.order())[0]).toBe(a.id);
    expect((await mru.previousTab(a.id))?.id).toBe(t2?.id);
  });

  it('ignores WINDOW_ID_NONE focus events (devtools, popups, other apps)', async () => {
    mru.stop(); // the shared beforeEach tracker also queries tabs
    const control = controllableFocus(api);
    const tracker = createMruTracker(control.api, { sites: noSites, now, persistThrottleMs: 1e9 });
    const a = await open('a');
    const b = await open('b');
    await activate(a.id);
    await activate(b.id);
    const before = await tracker.order();
    await api.fake.completeLoad(a.id);
    const queries = vi.spyOn(control.api.tabs, 'query');
    control.fire(WINDOW_ID_NONE);
    expect(await tracker.order()).toEqual(before);
    expect(queries).not.toHaveBeenCalled();
    // And focus returning to a real window re-asserts that window's active tab.
    await activate(a.id);
    control.fire(b.windowId);
    expect((await tracker.order())[0]).toBe(a.id);
    tracker.stop();
  });

  it('follows a tab moved to another window: same id, live window', async () => {
    const a = await open('a');
    const w2 = await api.windows.create({ url: 'https://example.com/w2', focused: false });
    const b = await open('b');
    await activate(a.id);
    await activate(b.id);
    await api.tabs.move(a.id, { windowId: w2.id, index: 0 });
    const prev = await mru.previousTab(b.id);
    expect(prev?.id).toBe(a.id);
    expect(prev?.windowId).toBe(w2.id);
  });

  it('falls back to lastAccessed when the order is empty', async () => {
    const a = await open('a');
    const b = await open('b');
    await activate(a.id);
    await activate(b.id);
    mru.stop();
    // A fresh worker whose session and local state are gone.
    await api.storage.session.remove(MRU_SESSION_KEY);
    await api.storage.local.remove(MRU_LOCAL_KEY);
    const fresh = createMruTracker(api, { sites: noSites, now });
    await fresh.ready;
    expect((await fresh.previousTab(b.id))?.id).toBe(a.id);
    fresh.stop();
  });

  it('is undefined when there is no other tab', async () => {
    const [only] = await api.tabs.query({});
    expect(await mru.previousTab(only?.id as number)).toBeUndefined();
  });
});

describe('persistence and rebuild', () => {
  it('keeps the order in storage.session on every change', async () => {
    const a = await open('a');
    await activate(a.id);
    await mru.order();
    const stored = (await api.storage.session.get(MRU_SESSION_KEY))[MRU_SESSION_KEY] as Array<{
      tabId: number;
    }>;
    expect(stored[0]?.tabId).toBe(a.id);
  });

  it('a restarted worker in the same browser session reads the session order back', async () => {
    const a = await open('a');
    const b = await open('b');
    await activate(a.id);
    await activate(b.id);
    const before = await mru.order();
    mru.stop();
    const next = createMruTracker(api, { sites: noSites, now });
    await next.ready;
    expect(await next.order()).toEqual(before);
    next.stop();
  });

  it('throttles storage.local writes but always makes a trailing one', async () => {
    vi.useFakeTimers();
    try {
      let t = 0;
      const clockNow = () => t;
      const local = createFakeChromeApi({ now: clockNow });
      const tracker = createMruTracker(local, {
        sites: noSites,
        now: clockNow,
        persistThrottleMs: 5000,
      });
      await vi.advanceTimersByTimeAsync(0);
      const tabs = [];
      for (let i = 0; i < 4; i += 1) tabs.push(local.fake.addTab({ url: `https://e.com/${i}` }));
      local.fake.clearLog();
      for (const tab of tabs) {
        t += 100;
        await local.tabs.update(tab.id, { active: true });
      }
      await vi.advanceTimersByTimeAsync(0);
      const writes = () => local.fake.ops().filter((o) => o === 'storage.local.set').length;
      expect(writes()).toBe(1);
      t += 5000;
      await vi.advanceTimersByTimeAsync(5000);
      expect(writes()).toBe(2);
      const saved = (await local.storage.local.get(MRU_LOCAL_KEY))[MRU_LOCAL_KEY] as {
        entries: unknown[];
      };
      // The four activated tabs plus the browser's first tab (seeded from lastAccessed at load).
      expect(saved.entries).toHaveLength(5);
      tracker.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  async function restart(
    seed: (a: FakeChromeApi) => Promise<void>,
    layout: (b: FakeChromeApi) => Promise<void>
  ) {
    const before = createFakeChromeApi({ now });
    const t1 = createMruTracker(before, { sites: noSites, now, persistThrottleMs: 0 });
    await seed(before);
    await t1.flush();
    const saved = await before.storage.local.get(MRU_LOCAL_KEY);
    t1.stop();
    // New browser: new fake (new tab ids, empty session storage), same local storage.
    const after = createFakeChromeApi({ now });
    await after.storage.local.set(saved);
    await layout(after);
    const t2 = createMruTracker(after, { sites: noSites, now });
    await t2.ready;
    return { after, t2 };
  }

  it('rebuilds the order by normalised URL after a browser restart', async () => {
    const { after, t2 } = await restart(
      async (a) => {
        const tabs = ['a', 'b', 'c'].map((p) => a.fake.addTab({ url: `https://e.com/${p}` }));
        for (const i of [0, 2, 1]) await a.tabs.update(tabs[i]?.id as number, { active: true });
      },
      async (b) => {
        // Reopened in a different order, so ids do not line up with the old ones.
        for (const p of ['c', 'a', 'b'])
          b.fake.addTab({ url: `https://e.com/${p}`, active: false });
      }
    );
    const urls = await Promise.all(
      (await t2.order()).map(async (id) => (await after.tabs.get(id)).url)
    );
    // Last activated was b, then c, then a.
    expect(urls.slice(0, 3)).toEqual(['https://e.com/b', 'https://e.com/c', 'https://e.com/a']);
    t2.stop();
  });

  it('duplicate URLs: each saved entry claims a distinct live tab, by window then position', () => {
    const tab = (id: number, windowId: number, index: number, lastAccessed?: number) => ({
      id,
      windowId,
      index,
      url: 'https://e.com/dup',
      active: false,
      pinned: false,
      lastAccessed,
    });
    const saved = [
      { key: 'https://e.com/dup', at: 300, windowOrdinal: 1, index: 0 },
      { key: 'https://e.com/dup', at: 200, windowOrdinal: 0, index: 2 },
      { key: 'https://e.com/dup', at: 100, windowOrdinal: 0, index: 0 },
    ];
    const live = [tab(11, 5, 0), tab(12, 5, 2), tab(13, 9, 0)];
    const out = rebuildOrder(saved, live);
    expect(out.map((e) => e.tabId)).toEqual([13, 12, 11]);
    expect(new Set(out.map((e) => e.tabId)).size).toBe(3);
  });

  it('duplicate URLs with fewer live tabs than saved entries: no tab is claimed twice', () => {
    const live = [
      { id: 1, windowId: 1, index: 0, url: 'https://e.com/dup', active: false, pinned: false },
    ];
    const saved = [
      { key: 'https://e.com/dup', at: 2, windowOrdinal: 0, index: 0 },
      { key: 'https://e.com/dup', at: 1, windowOrdinal: 0, index: 1 },
    ];
    expect(rebuildOrder(saved, live).map((e) => e.tabId)).toEqual([1]);
  });

  it('unmatched tabs fall back to lastAccessed, interleaved with matched ones by time', () => {
    const t = (id: number, path: string, lastAccessed?: number) => ({
      id,
      windowId: 1,
      index: id,
      url: `https://e.com/${path}`,
      active: false,
      pinned: false,
      lastAccessed,
    });
    const saved = [{ key: 'https://e.com/known', at: 500, windowOrdinal: 0, index: 0 }];
    const live = [t(1, 'known'), t(2, 'new-newer', 900), t(3, 'new-older', 100), t(4, 'never')];
    expect(rebuildOrder(saved, live).map((e) => e.tabId)).toEqual([2, 1, 3]);
  });

  it('ignores corrupt stored state', async () => {
    const broken = createFakeChromeApi({ now });
    await broken.storage.local.set({ [MRU_LOCAL_KEY]: { v: 1, entries: [1, null, 'x'] } });
    const t = createMruTracker(broken, { sites: noSites, now });
    await expect(t.ready).resolves.toBeUndefined();
    t.stop();
    const broken2 = createFakeChromeApi({ now });
    await broken2.storage.session.set({ [MRU_SESSION_KEY]: [{ nope: true }, 7] });
    const t2 = createMruTracker(broken2, { sites: noSites, now });
    await t2.ready;
    expect(await t2.order()).toEqual([]);
    t2.stop();
  });
});

describe('previousTab internals', () => {
  it('uses one tabs.query, not a tabs.get per candidate', async () => {
    const tabs = [] as number[];
    for (const p of 'abcde') tabs.push((await open(p)).id);
    for (const id of tabs) await activate(id);
    await mru.order();
    api.fake.clearLog();
    await mru.previousTab(tabs[4] as number);
    const ops = api.fake.ops();
    expect(ops.filter((o) => o === 'tabs.query')).toHaveLength(1);
    expect(ops).not.toContain('tabs.get');
  });

  it('drops closed tabs it finds and saves the trimmed order', async () => {
    const a = await open('a');
    const b = await open('b');
    const c = await open('c');
    for (const t of [a, b, c]) await activate(t.id);
    await mru.order();
    mru.stop(); // a worker that slept through the removal
    await api.tabs.remove(b.id);
    const waking = createMruTracker(api, { sites: noSites, now, persistThrottleMs: 0 });
    await waking.ready;
    expect((await waking.previousTab(c.id))?.id).toBe(a.id);
    const stored = (await api.storage.session.get(MRU_SESSION_KEY))[MRU_SESSION_KEY] as Array<{
      tabId: number;
    }>;
    expect(stored.map((e) => e.tabId)).not.toContain(b.id);
    waking.stop();
  });

  it('falls back to lastAccessed, newest first, when the order holds nothing else', async () => {
    const a = await open('a');
    const b = await open('b');
    const c = await open('c');
    // Activation order (and so lastAccessed): a, c, b.
    await activate(a.id);
    await activate(c.id);
    await activate(b.id);
    mru.stop();
    // The worker's saved order knows only `b` (as if every other entry had been trimmed).
    await api.storage.session.set({
      [MRU_SESSION_KEY]: [{ tabId: b.id, windowId: b.windowId, at: 1 }],
    });
    const lone = createMruTracker(api, { sites: noSites, now });
    await lone.ready;
    expect((await lone.previousTab(b.id))?.id).toBe(c.id);
    expect((await lone.previousTab(c.id))?.id).toBe(b.id);
    lone.stop();
  });
});

describe('tabs.onReplaced', () => {
  it('moves the old entry to the new id, keeping its place in the order', async () => {
    const a = await open('a');
    const b = await open('b');
    const c = await open('c');
    for (const t of [a, b, c]) await activate(t.id);
    const swapped = api.fake.replaceTab(b.id);
    expect((await mru.order()).slice(0, 3)).toEqual([c.id, swapped.id, a.id]);
    expect((await mru.previousTab(a.id))?.id).toBe(c.id);
    await api.tabs.remove(c.id);
    expect((await mru.previousTab(a.id))?.id).toBe(swapped.id);
  });

  it('persists the new id and restores it in a fresh tracker', async () => {
    const a = await open('a');
    const b = await open('b');
    const c = await open('c');
    for (const t of [a, b, c]) await activate(t.id);
    const swapped = api.fake.replaceTab(b.id);
    const expected = await mru.order();
    expect(expected.slice(0, 3)).toEqual([c.id, swapped.id, a.id]);

    const stored = (await api.storage.session.get(MRU_SESSION_KEY))[MRU_SESSION_KEY] as Array<{
      tabId: number;
    }>;
    expect(stored.map((e) => e.tabId)).toEqual(expected);
    expect(stored.map((e) => e.tabId)).not.toContain(b.id);

    mru.stop();
    const restarted = createMruTracker(api, { sites: noSites, now });
    await restarted.ready;
    expect(await restarted.order()).toEqual(expected);
    restarted.stop();
  });

  it('ignores a replacement of a tab it never tracked', async () => {
    const a = await open('a');
    await activate(a.id);
    const stranger = api.fake.addTab({ url: 'https://example.com/s', active: false });
    await api.tabs.update(a.id, { active: true });
    const before = await mru.order();
    api.fake.replaceTab(stranger.id);
    expect(await mru.order()).toEqual(before);
  });
});

describe('restart rebuild through the real throttled write', () => {
  it('saves window ordinals on its own and uses them to split duplicate URLs', async () => {
    const before = createFakeChromeApi({ now });
    const t1 = createMruTracker(before, { sites: noSites, now, persistThrottleMs: 0 });
    const w2 = await before.windows.create({ url: 'https://e.com/dup', focused: false });
    const dup1 = before.fake.addTab({ url: 'https://e.com/dup', windowId: 1 });
    const dup2 = (await before.tabs.query({ windowId: w2.id }))[0];
    before.fake.completeLoad(dup2?.id as number);
    await before.tabs.update(dup2?.id as number, { active: true });
    await before.tabs.update(dup1.id, { active: true });
    await t1.order(); // settle; no flush(): the write must come from the tracker itself
    const saved = (await before.storage.local.get(MRU_LOCAL_KEY))[MRU_LOCAL_KEY] as {
      entries: Array<{ key: string; windowOrdinal: number }>;
    };
    expect(
      saved.entries.filter((e) => e.key.includes('e.com/dup')).map((e) => e.windowOrdinal)
    ).toEqual([0, 1]);
    t1.stop();

    // New browser: the same page in two windows, ids unrelated to the old ones.
    const after = createFakeChromeApi({ now });
    await after.storage.local.set({ [MRU_LOCAL_KEY]: saved });
    const x = after.fake.addTab({ url: 'https://e.com/dup', windowId: 1 });
    const w = await after.windows.create({ url: 'https://e.com/dup', focused: false });
    const y = (await after.tabs.query({ windowId: w.id }))[0];
    after.fake.completeLoad(y?.id as number);
    const t2 = createMruTracker(after, { sites: noSites, now });
    await t2.ready;
    // Most recent was the window-0 copy, then the window-1 copy.
    expect((await t2.order()).slice(0, 2)).toEqual([x.id, y?.id]);
    t2.stop();
  });
});

describe('cap', () => {
  it(`keeps at most ${MRU_CAP} entries, dropping the oldest`, async () => {
    const small = createFakeChromeApi({ now });
    const capped = createMruTracker(small, { sites: noSites, now, cap: 5, persistThrottleMs: 0 });
    const ids: number[] = [];
    for (let i = 0; i < 9; i += 1) ids.push(small.fake.addTab({ url: `https://e.com/${i}` }).id);
    for (const id of ids) await small.tabs.update(id, { active: true });
    expect(await capped.order()).toEqual(ids.slice(-5).reverse());
    capped.stop();
  });

  it('the default cap is 500', () => {
    expect(MRU_CAP).toBe(500);
  });
});

describe('focusTab', () => {
  it('activates the tab and focuses its window', async () => {
    const w2 = await api.windows.create({ url: 'https://example.com/w2', focused: false });
    const [t2] = await api.tabs.query({ windowId: w2.id });
    await focusTab(api, t2?.id as number);
    expect((await api.windows.get(w2.id)).focused).toBe(true);
    expect((await api.tabs.get(t2?.id as number)).active).toBe(true);
  });
});

/** An api wrapper whose `windows.onFocusChanged` events the test fires by hand. */
function controllableFocus(base: FakeChromeApi) {
  const listeners = new Set<(id: number) => void>();
  const wrapped: FakeChromeApi = {
    ...base,
    windows: {
      ...base.windows,
      onFocusChanged: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    },
  };
  return { api: wrapped, fire: (id: number) => for_(listeners, id) };
}
function for_(listeners: Set<(id: number) => void>, id: number) {
  for (const l of listeners) l(id);
}

describe('keep open', () => {
  it('survives use, a worker restart and a browser restart, and goes when the tab closes', async () => {
    const a = await open('a');
    const b = await open('b');
    await mru.keep(a, true); // never activated
    await activate(a.id);
    await activate(b.id);
    expect(await mru.kept()).toEqual(new Set([a.id]));
    await mru.flush();
    mru.stop();
    mru = createMruTracker(api, { sites: noSites, now, persistThrottleMs: 0 });
    expect(await mru.kept()).toEqual(new Set([a.id]));
    mru.stop();
    await api.storage.session.remove(MRU_SESSION_KEY); // the browser restarted
    mru = createMruTracker(api, { sites: noSites, now, persistThrottleMs: 0 });
    expect(await mru.kept()).toEqual(new Set([a.id]));
    await api.tabs.remove(a.id);
    expect(await mru.kept()).toEqual(new Set());
  });

  it('outlasts the cap, and can be taken back', async () => {
    mru.stop();
    mru = createMruTracker(api, { sites: noSites, now, persistThrottleMs: 0, cap: 2 });
    const [a, b, c, d] = [await open('a'), await open('b'), await open('c'), await open('d')];
    await activate(a.id);
    await mru.keep(a, true);
    for (const t of [b, c, d]) await activate(t.id);
    expect(await mru.kept()).toEqual(new Set([a.id]));
    await mru.keep(a, false);
    expect(await mru.kept()).toEqual(new Set());
  });

  it('outlasts the cap over a browser restart too', () => {
    const tabs = [1, 2, 3].map((id) => ({
      id,
      windowId: 1,
      index: id,
      url: `https://example.com/${id}`,
      lastAccessed: id * 10,
    })) as Tab[];
    const saved = [{ key: 'https://example.com/1', at: 0, windowOrdinal: 0, index: 1, keep: true }];
    const kept = rebuildOrder(saved as never, tabs, 1);
    expect(kept.map((e) => [e.tabId, e.keep])).toEqual([
      [3, undefined],
      [1, true],
    ]);
  });

  it('is remembered past the cap when the worker starts again', async () => {
    const entry = (tabId: number, keep?: true) => ({ tabId, windowId: 1, at: 9 - tabId, keep });
    await api.storage.session.set({ [MRU_SESSION_KEY]: [entry(1), entry(2), entry(3, true)] });
    mru.stop();
    mru = createMruTracker(api, { sites: noSites, now, cap: 1 });
    expect(await mru.order()).toEqual([1, 3]);
    expect([...(await mru.kept())]).toEqual([3]);
  });

  it('never writes a private tab to disk', async () => {
    mru.stop();
    const sites = { ready: async () => undefined, isPrivateUrl: () => true };
    mru = createMruTracker(api, { sites, now, persistThrottleMs: 0 });
    const a = await open('a');
    await mru.keep(a, true);
    await mru.flush();
    const local = (await api.storage.local.get(MRU_LOCAL_KEY))[MRU_LOCAL_KEY];
    expect(JSON.stringify(local)).not.toContain('example.com');
  });
});
