import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getOrCreateSessionId } from '../../platform/session';
import { tabExists } from '../../test-support/env';
import { HOUR_MS, makeShelfEnv, type ShelfEnv } from '../../test-support/shelf-env';
import type { MemorySettings } from '../settings';
import { undoShelf } from '../shelf';
import { tagPage } from '../tags';
import { normalisedKey } from '../url-key';
import type { PerformanceDeps } from './candidates';
import { applyFlagAction } from './flag-actions';
import { readFlagState } from './flags';
import { applyMemoryPolicy, type MemoryOutcome, shelveUntagged } from './memory-actions';
import { MEMORY_STEP } from './memory-policy';

let e: ShelfEnv;
let replaced: Array<[number, number]>;
beforeEach(() => {
  e = makeShelfEnv();
  replaced = [];
});
afterEach(() => e.close());

const GB = 1024 ** 3;
const LOW = { capacity: 16 * GB, availableCapacity: 1 * GB };
const PLENTY = { capacity: 16 * GB, availableCapacity: 12 * GB };
const flagMemory: MemorySettings = { freeThreshold: 0.15, action: 'flag', tabBudget: 'off' };
const withAction = (action: MemorySettings['action']): MemorySettings => ({
  ...flagMemory,
  action,
});

const deps = (): PerformanceDeps => ({
  api: e.api,
  db: e.db,
  mru: e.mru,
  locks: e.locks,
  now: e.deps.now,
  sites: e.sites,
  onReplaced: (o, n) => {
    replaced.push([o, n]);
  },
});
const run = (
  settings: MemorySettings,
  memory = LOW,
  options: { step?: number } = {}
): Promise<MemoryOutcome> => applyMemoryPolicy(deps(), settings, memory, options);

/** The URLs of the tabs flagged now. */
async function flaggedUrls(): Promise<string[]> {
  const { flags } = await readFlagState(e.api);
  const tabs = await e.api.tabs.query({});
  return tabs
    .filter((t) => Object.hasOwn(flags, String(t.id)))
    .map((t) => t.url as string)
    .sort();
}
const url = (n: number) => `https://example.com/p${n}`;

/** `n` background tabs, tab i idle for (i+1) hours, so tab 0 is the NEWEST and tab n-1 the oldest. */
function plainTabs(n: number, start = 0) {
  return Array.from({ length: n }, (_v, i) => e.idleTab(url(start + i), (i + 1) * HOUR_MS));
}

describe('flag (the default): nothing changes in the tab strip', () => {
  it('flags the first step of candidates, longest idle first', async () => {
    plainTabs(8);
    const r = await run(flagMemory);
    expect(r).toMatchObject({ pressure: true, flagged: MEMORY_STEP, suspended: 0, shelved: 0 });
    // Tabs 7,6,5,4,3 are the five longest idle.
    expect(await flaggedUrls()).toEqual([3, 4, 5, 6, 7].map(url).sort());
  });

  it('never closes, discards or changes a tab, however heavy the pressure', async () => {
    plainTabs(12);
    e.api.fake.clearLog();
    for (let i = 0; i < 4; i += 1) await run(flagMemory, { capacity: GB, availableCapacity: 1 });
    const ops = e.api.fake.ops();
    expect(ops).not.toContain('tabs.remove');
    expect(ops).not.toContain('tabs.discard');
    expect(ops).not.toContain('tabs.update');
    expect(ops).not.toContain('bookmarks.create');
    expect((await e.api.tabs.query({})).length).toBe(13);
  });

  it('accumulates one step per check while the pressure lasts, and never past the candidates', async () => {
    plainTabs(12);
    expect((await run(flagMemory)).flagged).toBe(5);
    expect((await run(flagMemory)).flagged).toBe(10);
    expect((await run(flagMemory)).flagged).toBe(12);
    expect((await run(flagMemory)).flagged).toBe(12);
  });

  it('clears every flag when the pressure clears', async () => {
    plainTabs(8);
    await run(flagMemory);
    expect((await flaggedUrls()).length).toBe(5);
    const r = await run(flagMemory, PLENTY);
    expect(r).toMatchObject({ pressure: false, flagged: 0 });
    expect(await flaggedUrls()).toEqual([]);
  });

  it('a threshold of off never flags', async () => {
    plainTabs(8);
    expect((await run({ ...flagMemory, freeThreshold: 'off' })).flagged).toBe(0);
  });

  it('a step of 0 (a check that must not take a memory step) flags nothing new but keeps what is flagged', async () => {
    plainTabs(8);
    await run(flagMemory);
    const before = await flaggedUrls();
    expect((await run(flagMemory, LOW, { step: 0 })).flagged).toBe(5);
    expect(await flaggedUrls()).toEqual(before);
  });

  it('a flagged tab that became exempt (pinned) loses its flag', async () => {
    const tabs = plainTabs(8);
    await run(flagMemory);
    const oldest = tabs[7];
    await e.api.tabs.update(oldest?.id as number, { pinned: true });
    await run(flagMemory, LOW, { step: 0 });
    expect(await flaggedUrls()).not.toContain(url(7));
  });

  it('a tab that was suspended reads as unflagged', async () => {
    const tabs = plainTabs(8);
    await run(flagMemory);
    const flaggedTab = tabs[7] as { id: number };
    const discarded = await e.api.tabs.discard(flaggedTab.id);
    const state = await readFlagState(e.api);
    expect(Object.hasOwn(state.flags, String(discarded?.id))).toBe(false);
  });
});

describe('candidates: every exemption keeps a tab out, the oldest idle one included', () => {
  /** An exempt tab idle for 100 hours (the most attractive), plus three plain ones. */
  async function exemptCase(make: () => Promise<number> | number) {
    const exemptId = await make();
    plainTabs(3);
    await run(flagMemory);
    const { flags } = await readFlagState(e.api);
    expect(Object.hasOwn(flags, String(exemptId))).toBe(false);
    expect(Object.keys(flags)).toHaveLength(3); // the three plain tabs were all flagged
  }
  const old = (u: string) => e.idleTab(u, 100 * HOUR_MS);

  it('pinned', () =>
    exemptCase(async () => {
      const t = old('https://example.com/pinned');
      await e.api.tabs.update(t.id, { pinned: true });
      return t.id;
    }));
  it('audible', () =>
    exemptCase(() => {
      const t = old('https://example.com/audible');
      e.api.fake.setAudible(t.id, true);
      return t.id;
    }));
  it('active', () =>
    exemptCase(() => e.api.fake.addTab({ url: 'https://example.com/active', active: true }).id));
  it('a private site', () =>
    exemptCase(async () => {
      await e.sites.create({ pattern: 'secret.test', private: true });
      return old('https://secret.test/x').id;
    }));
  it('a keep-loaded site', () =>
    exemptCase(async () => {
      await e.sites.create({ pattern: 'keep.test', memory: 'keep-loaded' });
      return old('https://keep.test/x').id;
    }));
  it('already discarded', () =>
    exemptCase(async () => {
      const t = old('https://example.com/discarded');
      return (await e.api.tabs.discard(t.id))?.id as number;
    }));
  it('not http(s)', () => exemptCase(() => old('chrome://settings/').id));
  it('an extension page', () => exemptCase(() => old('chrome-extension://abc/tagged.html').id));
  it('a pending close-journal row', () =>
    exemptCase(async () => {
      const t = old('https://example.com/closing');
      const sessionId = await getOrCreateSessionId(e.api);
      await e.db.pendingClose.put({
        key: `${sessionId}|${t.id}`,
        sessionId,
        tabId: t.id,
        normalisedUrl: normalisedKey('https://example.com/closing'),
        url: 'https://example.com/closing',
        title: 'closing',
        reason: 'stash',
        status: 'pending',
        createdAt: 1,
        updatedAt: 1,
      });
      return t.id;
    }));
  it('an incognito tab', () =>
    exemptCase(() => {
      const t = old('https://example.com/incognito');
      e.api.fake.setIncognito(t.id, true);
      return t.id;
    }));
  it('a tab still loading', () =>
    exemptCase(
      () =>
        e.api.fake.addTab({ url: 'https://example.com/loading', active: false, loading: true }).id
    ));
  it('both panes of the active split', () =>
    exemptCase(() => {
      const active = e.api.fake.addTab({ url: 'https://example.com/pane-a', active: true });
      const other = old('https://example.com/pane-b');
      e.api.fake.setSplitView([active.id, other.id]);
      return other.id;
    }));
});

describe('candidate order', () => {
  it('"suspend first" sites go before older tabs, then the longest idle', async () => {
    await e.sites.create({ pattern: 'heavy.test', memory: 'suspend-first' });
    e.idleTab('https://example.com/old', 90 * HOUR_MS);
    e.idleTab('https://heavy.test/new', 1 * HOUR_MS);
    e.idleTab('https://example.com/mid', 50 * HOUR_MS);
    await run(flagMemory, LOW, { step: 2 });
    expect(await flaggedUrls()).toEqual(['https://example.com/old', 'https://heavy.test/new']);
  });
});

describe('tab budget (checked with or without memory pressure)', () => {
  const budget25: MemorySettings = { ...flagMemory, freeThreshold: 'off', tabBudget: 25 };

  it('flags exactly the excess of the window over budget, from that window only', async () => {
    // Window 1 already holds the blank tab: 27 more makes 28 loaded tabs.
    plainTabs(27);
    const w2 = e.api.fake.addWindow({ focused: false });
    for (let i = 0; i < 10; i += 1) {
      e.api.fake.addTab({ url: `https://other.test/${i}`, windowId: w2.id, active: false });
    }
    const r = await run(budget25, PLENTY);
    expect(r.overBudget.map((w) => [w.loaded, w.excess])).toEqual([[28, 3]]);
    const flagged = await flaggedUrls();
    expect(flagged).toHaveLength(3);
    expect(flagged.every((u) => u.startsWith('https://example.com/'))).toBe(true);
  });

  it('exactly at the budget flags nothing, and clears once the window is back under', async () => {
    plainTabs(24); // + the blank tab = 25
    expect((await run(budget25, PLENTY)).flagged).toBe(0);
    const extra = e.idleTab(url(99), 500 * HOUR_MS);
    expect((await run(budget25, PLENTY)).flagged).toBe(1);
    await e.api.tabs.remove(extra.id);
    await run(budget25, PLENTY);
    expect(await flaggedUrls()).toEqual([]);
  });

  it('suspended tabs do not count: suspending the excess brings the window back to budget and stops', async () => {
    plainTabs(27);
    const suspend: MemorySettings = { ...budget25, action: 'suspend' };
    const first = await run(suspend, PLENTY);
    expect(first.suspended).toBe(3);
    const second = await run(suspend, PLENTY);
    expect(second.suspended).toBe(0);
    const discarded = (await e.api.tabs.query({})).filter((t) => t.discarded);
    expect(discarded).toHaveLength(3);
  });

  it('a budget of off never acts', async () => {
    plainTabs(40);
    expect(
      (await run({ ...flagMemory, freeThreshold: 'off', tabBudget: 'off' }, PLENTY)).flagged
    ).toBe(0);
  });

  it('a popup window has no budget', async () => {
    const popup = e.api.fake.addWindow({ focused: false, type: 'popup' });
    for (let i = 0; i < 30; i += 1) {
      e.api.fake.addTab({ url: `https://pop.test/${i}`, windowId: popup.id, active: false });
    }
    expect((await run(budget25, PLENTY)).overBudget).toEqual([]);
  });
});

describe('suspend', () => {
  it('discards the oldest idle candidates a step at a time and leaves pinned, active and audible alone', async () => {
    const pinned = e.idleTab('https://example.com/pinned', 200 * HOUR_MS);
    await e.api.tabs.update(pinned.id, { pinned: true });
    const audible = e.idleTab('https://example.com/audible', 150 * HOUR_MS);
    e.api.fake.setAudible(audible.id, true);
    const active = e.api.fake.addTab({ url: 'https://example.com/active', active: true });
    plainTabs(8);
    const r = await run(withAction('suspend'));
    expect(r).toMatchObject({ suspended: 5, shelved: 0 });
    const tabs = await e.api.tabs.query({});
    const discarded = tabs.filter((t) => t.discarded).map((t) => t.url);
    expect(discarded.sort()).toEqual([3, 4, 5, 6, 7].map(url).sort());
    expect(tabs.find((t) => t.url === 'https://example.com/pinned')?.discarded).toBeFalsy();
    expect(tabs.find((t) => t.url === 'https://example.com/audible')?.discarded).toBeFalsy();
    expect(tabs.some((t) => t.id === active.id && !t.discarded)).toBe(true);
    // The id swaps are reported so Shelf's first-seen map can follow.
    expect(replaced).toHaveLength(5);
    // A suspend does not flag, and does not close anything.
    expect(await flaggedUrls()).toEqual([]);
    expect(e.api.fake.ops()).not.toContain('tabs.remove');
    // The next check suspends the next step, not the same ones again.
    expect((await run(withAction('suspend'))).suspended).toBe(3);
  });
});

describe('shelve-untagged: the existing Shelf close path', () => {
  it('closes an untagged tab with the journal, a bookmark in Shelf first, a safety snapshot, and Undo works', async () => {
    const t = e.idleTab(url(1), 5 * HOUR_MS);
    e.api.fake.clearLog();
    const r = await run(withAction('shelve-untagged'));
    expect(r).toMatchObject({ shelved: 1, suspended: 0, flagged: 0 });
    expect(await tabExists(e.api, t.id)).toBe(false);
    // Bookmark in Tagged > Shelf, written before the tab closed.
    const folder = await e.shelfFolder();
    expect(folder?.children.map((n) => n.url)).toEqual([url(1)]);
    const ops = e.api.fake.ops();
    expect(ops.indexOf('bookmarks.create')).toBeLessThan(ops.lastIndexOf('tabs.remove'));
    // The close journal is empty again, the Shelf log has the entry, a before-shelf snapshot exists.
    expect(await e.db.pendingClose.count()).toBe(0);
    const log = await e.db.shelfLog.toArray();
    expect(log.map((l) => l.url)).toEqual([url(1)]);
    expect((await e.db.snapshots.toArray()).some((s) => s.reason === 'before-shelf')).toBe(true);
    // Undo reopens it.
    const undone = await undoShelf(e.api, e.db, { last: true }, { ...e.deps, active: false });
    expect(undone.status).toBe('undone');
    expect((await e.api.tabs.query({})).some((x) => (x.url || x.pendingUrl) === url(1))).toBe(true);
  });

  it('a TAGGED tab is only flagged, never closed, and does not use up the step', async () => {
    const tagged = plainTabs(8);
    await tagPage(e.db, { url: url(7), title: 't' }, ['keep'], { now: e.now });
    const r = await run(withAction('shelve-untagged'), LOW, { step: 2 });
    expect(await tabExists(e.api, (tagged[7] as { id: number }).id)).toBe(true);
    expect(await flaggedUrls()).toContain(url(7));
    // Two untagged tabs were closed even though the tagged one was first in line.
    expect(r.shelved).toBe(2);
    const open = (await e.api.tabs.query({})).map((t) => t.url);
    expect(open).not.toContain(url(6));
    expect(open).not.toContain(url(5));
    expect(open).toContain(url(4));
  });

  it('a grouped untagged tab is only flagged', async () => {
    const tabs = plainTabs(3);
    e.api.fake.addGroup([(tabs[2] as { id: number }).id]);
    const r = await run(withAction('shelve-untagged'));
    expect(await tabExists(e.api, (tabs[2] as { id: number }).id)).toBe(true);
    expect(await flaggedUrls()).toEqual([url(2)]);
    expect(r.shelved).toBe(2);
  });

  it.each([
    'audible',
    'never shelve',
    'keep loaded',
  ])('leaves both panes of an off-screen split when one is %s', async (why) => {
    e.api.fake.enableSplitView(true);
    const a = e.idleTab('https://plain.test/a', 90 * HOUR_MS);
    const b = e.idleTab('https://held.test/b', 90 * HOUR_MS);
    e.api.fake.setSplitView([a.id, b.id]);
    if (why === 'audible') e.api.fake.setAudible(b.id, true);
    else {
      const rule = why === 'never shelve' ? { shelf: 'never' } : { memory: 'keep-loaded' };
      await e.sites.create({ pattern: 'held.test', ...rule });
    }
    const r = await run(withAction('shelve-untagged'), LOW, { step: 5 });
    expect(r.shelved).toBe(0);
    expect(await tabExists(e.api, a.id)).toBe(true);
    expect(await tabExists(e.api, b.id)).toBe(true);
  });

  it('does not close a pinned, audible, private or keep-loaded tab, and never the active one', async () => {
    await e.sites.create({ pattern: 'secret.test', private: true });
    await e.sites.create({ pattern: 'keep.test', memory: 'keep-loaded' });
    const keepers = [
      e.idleTab('https://secret.test/x', 90 * HOUR_MS),
      e.idleTab('https://keep.test/x', 90 * HOUR_MS),
      e.idleTab('https://example.com/audible', 90 * HOUR_MS),
      e.idleTab('https://example.com/pinned', 90 * HOUR_MS),
    ];
    e.api.fake.setAudible((keepers[2] as { id: number }).id, true);
    await e.api.tabs.update((keepers[3] as { id: number }).id, { pinned: true });
    const active = e.api.fake.addTab({ url: 'https://example.com/active', active: true });
    plainTabs(2);
    const r = await run(withAction('shelve-untagged'));
    expect(r.shelved).toBe(2);
    for (const t of [...keepers, active]) expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it.each([
    'the memory step',
    'the flagged button',
  ])('never closes a single tab whose site is “never shelve” (%s)', async (path) => {
    await e.sites.create({ pattern: 'held.test', shelf: 'never' });
    const kept = e.idleTab('https://held.test/x', 90 * HOUR_MS);
    plainTabs(2);
    if (path === 'the memory step') {
      const r = await run(withAction('shelve-untagged'), LOW, { step: 2 });
      // It does not use up the step either.
      expect(r.shelved).toBe(2);
    } else {
      await run(flagMemory);
      expect(await flaggedUrls()).toContain('https://held.test/x');
      const told: string[] = [];
      const r = await applyFlagAction(
        { ...deps(), onShelved: (s) => told.push(...s.tabs.map((t) => t.url)) },
        'shelve-untagged'
      );
      expect(r.shelved).toBe(2);
      // For History: each tab it closed, and no other.
      expect(told).toHaveLength(2);
      expect(told).not.toContain('https://held.test/x');
    }
    expect(await tabExists(e.api, kept.id)).toBe(true);
    expect(await flaggedUrls()).toEqual(['https://held.test/x']);
  });

  it.each([
    'never shelve',
    'pinned',
    'audible',
  ])('reads a tab again before closing it: %s since it was picked', async (why) => {
    const t = e.idleTab('https://late.test/x', 90 * HOUR_MS);
    const pick = { tab: await e.api.tabs.get(t.id), reasons: [] };
    if (why === 'never shelve') await e.sites.create({ pattern: 'late.test', shelf: 'never' });
    if (why === 'pinned') await e.api.tabs.update(t.id, { pinned: true });
    if (why === 'audible') e.api.fake.setAudible(t.id, true);
    expect(await shelveUntagged(deps(), [pick])).toEqual({ shelved: 0, notShelved: 1 });
    expect(await tabExists(e.api, t.id)).toBe(true);
  });

  it('right after a browser start (allowClose false) nothing is closed: the picks are only flagged', async () => {
    const t = e.idleTab(url(1), 5 * HOUR_MS);
    e.api.fake.clearLog();
    const r = await applyMemoryPolicy(deps(), withAction('shelve-untagged'), LOW, {
      allowClose: false,
    });
    expect(r).toMatchObject({ shelved: 0, flagged: 1 });
    expect(await tabExists(e.api, t.id)).toBe(true);
    expect(e.api.fake.ops()).not.toContain('tabs.remove');
  });

  it('a stash failure leaves the tab open and counts it', async () => {
    const t = e.idleTab(url(1), 5 * HOUR_MS);
    e.api.fake.failNext('bookmarks.create', 'bookmark service down');
    const r = await run(withAction('shelve-untagged'));
    expect(r.shelved).toBe(0);
    expect(r.notShelved).toBeGreaterThanOrEqual(1);
    expect(await tabExists(e.api, t.id)).toBe(true);
  });
});

describe('"Suspend these" looks at each tab again at the click', () => {
  it.each(['pinned', 'audible', 'active'])('leaves a tab that became %s loaded', async (why) => {
    plainTabs(15);
    await run(flagMemory);
    const [first] = await flaggedUrls();
    const id = (await e.api.tabs.query({})).find((t) => t.url === first)!.id;
    if (why === 'pinned') await e.api.tabs.update(id, { pinned: true });
    if (why === 'audible') e.api.fake.setAudible(id, true);
    if (why === 'active') await e.api.tabs.update(id, { active: true });
    const r = await applyFlagAction(deps(), 'suspend');
    expect((await e.api.tabs.get(id)).discarded).not.toBe(true);
    expect(r.summary).toContain('skipped');
    expect(r.suspended).toBeGreaterThan(0);
  });
});

describe('"Suspend these" leaves alone a site marked since it was flagged', () => {
  it.each([
    ['keep loaded', { memory: 'keep-loaded' as const }],
    ['private', { private: true as const }],
  ])('%s: its tabs stay loaded and are counted', async (_, rule) => {
    plainTabs(15);
    await run(flagMemory);
    const flagged = await flaggedUrls();
    await e.sites.create({ pattern: 'example.com/p14', ...rule });
    await e.sites.create({ pattern: 'example.com/p13', ...rule });
    const r = await applyFlagAction(deps(), 'suspend');
    const tabs = await e.api.tabs.query({});
    for (const n of [13, 14]) {
      expect(flagged).toContain(url(n));
      expect(tabs.find((t) => t.url === url(n))?.discarded).not.toBe(true);
    }
    expect(r.suspended).toBe(flagged.length - 2);
    expect(r.summary).toBe(`Suspended ${flagged.length - 2} tabs · skipped 2`);
  });
});

describe('only shelve-untagged may ever close a tab', () => {
  it.each(['flag', 'suspend'] as const)('action %s never calls tabs.remove', async (action) => {
    plainTabs(15);
    e.api.fake.clearLog();
    for (let i = 0; i < 3; i += 1)
      await run(withAction(action), { capacity: GB, availableCapacity: 1 });
    expect(e.api.fake.ops()).not.toContain('tabs.remove');
    expect(await e.db.shelfLog.count()).toBe(0);
    expect(await e.db.pendingClose.count()).toBe(0);
  });
});
