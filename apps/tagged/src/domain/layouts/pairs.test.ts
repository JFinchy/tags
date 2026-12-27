import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleCommand } from '../../background/commands';
import { openArchivePage } from '../../background/open';
import type { Tab } from '../../platform/chrome-api';
import { fakePages } from '../../test-support/pages';
import { HOUR_MS, makeShelfEnv, type ShelfEnv } from '../../test-support/shelf-env';
import { shelveOneTab, undoShelf } from '../shelf';
import { purgePrivateState, registerPrivatePurge } from '../sites/purge';
import { captureWindows, hashWindows } from '../snapshots/capture';
import { discardWhenCommitted } from '../snapshots/lazy';
import { restoreSnapshotRow, setCommitPolls } from '../snapshots/restore';
import { createSnooze, wakeDueSnoozes } from '../snooze';
import { restoreStashedGroup, stashGroup } from '../stash';
import { suspendTabs } from '../suspend';
import { normalisedKey } from '../url-key';
import { PAIR_MAX_AGE_MS, purgePrivatePairs, recordSplitClose, resplit } from './pairs';
import { splitIdOf } from './panes';

setCommitPolls(0);

const url = (n: string) => `https://${n}.example/`;
let s: ShelfEnv;
beforeEach(() => {
  s = makeShelfEnv();
  fakePages(s as never);
  s.api.fake.setCreateSplit('ok');
  s.api.fake.enableSplitView(true);
});
afterEach(() => s.close());

const open = () => s.api.tabs.query({});
const byUrl = async (n: string) =>
  (await open()).find((t) => (t.url || t.pendingUrl) === url(n)) as Tab;
/** The pages of each split on screen, left first. */
async function splits(): Promise<string[][]> {
  const out = new Map<number, string[]>();
  for (const t of (await open()).sort((a, b) => a.index - b.index)) {
    const id = splitIdOf(t);
    if (id !== undefined) out.set(id, [...(out.get(id) ?? []), t.url || t.pendingUrl || '']);
  }
  return [...out.values()];
}
const SPLIT = [[url('a'), url('b')]];
async function pair(idle = HOUR_MS * 100) {
  const a = s.idleTab(url('a'), idle);
  const b = s.idleTab(url('b'), idle);
  await s.api.tabs.createSplit?.([a.id, b.id]);
  return { a, b };
}

describe('stash', () => {
  it('stash current tab takes the split as one unit, and restoring the group splits it', async () => {
    const { a, b } = await pair();
    const group = s.api.fake.addGroup([a.id, b.id], { title: 'g' });
    const r = await stashGroup(s.api, s.db, group.id, { now: s.now, locks: s.locks });
    expect(r.status).toBe('stashed');
    expect(await splits()).toEqual([]);
    await restoreStashedGroup(s.api, s.db, (r as { group: { id: string } }).group.id, {
      isPrivate: () => false,
    });
    expect(await splits()).toEqual(SPLIT);
    expect(await s.db.splitPairs.count()).toBe(0);
  });

  it('the stash command on one pane stashes both; reopening both splits them again', async () => {
    const { a } = await pair();
    await s.api.tabs.update(a.id, { active: true });
    const r = await handleCommand('stash-tab', {
      api: s.api,
      db: s.db,
      mru: s.mru,
      locks: s.locks,
      now: s.now,
      sites: s.sites,
      runtimeUrl: s.runtimeUrl,
    });
    expect(r).toMatchObject({ status: 'stashed', result: { stashed: 2 } });
    const deps = { api: s.api, db: s.db, now: s.now, isPrivate: () => false };
    for (const page of await s.db.pages.toArray()) await openArchivePage(deps, page.key);
    expect(await splits()).toEqual(SPLIT);
  });

  it('comes back as two ordinary tabs without split support', async () => {
    const { a, b } = await pair();
    const group = s.api.fake.addGroup([a.id, b.id], { title: 'g' });
    const r = await stashGroup(s.api, s.db, group.id, { now: s.now, locks: s.locks });
    s.api.fake.setCreateSplit('absent');
    const back = await restoreStashedGroup(s.api, s.db, (r as { group: { id: string } }).group.id, {
      isPrivate: () => false,
    });
    expect(back).toMatchObject({ restoredCount: 2 });
    expect(await splits()).toEqual([]);
  });

  it('a refused split leaves both restored tabs open', async () => {
    const { a, b } = await pair();
    const group = s.api.fake.addGroup([a.id, b.id], { title: 'g' });
    const r = await stashGroup(s.api, s.db, group.id, { now: s.now, locks: s.locks });
    s.api.fake.setCreateSplit('throws');
    await restoreStashedGroup(s.api, s.db, (r as { group: { id: string } }).group.id, {
      isPrivate: () => false,
    });
    expect((await open()).map((t) => t.pendingUrl || t.url)).toEqual(
      expect.arrayContaining([url('a'), url('b')])
    );
  });

  it.each([false, true])('re-splits a recorded pair, never a pinned one (%s)', async (pinned) => {
    const keys = [normalisedKey(url('a')), normalisedKey(url('b'))];
    await s.db.splitPairs.put({ id: 'p', sessionId: 's', keys, at: 1 });
    const a = s.api.fake.addTab({ url: url('a'), pinned });
    s.api.fake.addTab({ url: url('b'), pinned });
    expect(await resplit(s.api, s.db, [a.id])).toBe(pinned ? 0 : 1);
  });

  it('forgets the pair when a site becomes private', async () => {
    await s.db.splitPairs.put({ id: 'p', sessionId: 's', keys: [url('a'), url('b')], at: 1 });
    await purgePrivatePairs(s.db, (u) => u.includes('b.example'));
    expect(await s.db.splitPairs.count()).toBe(0);
  });
});

describe('Shelf', () => {
  beforeEach(async () => {
    await s.enable();
    await s.pastGrace();
  });

  it('waits for both panes to be due', async () => {
    const a = s.idleTab(url('a'), 0);
    const b = s.idleTab(url('b'), 0);
    await s.api.tabs.createSplit?.([a.id, b.id]);
    await s.seen();
    s.clock.t += 100 * HOUR_MS;
    s.api.fake.setLastAccessed(b.id, s.clock.t);
    const r = await s.sweep();
    expect(r).toMatchObject({ shelved: 0 });
    expect(await splits()).toEqual(SPLIT);
  });

  it('shelves both together, and Undo of both splits them again', async () => {
    await pair(0);
    await s.seen();
    s.clock.t += 100 * HOUR_MS;
    expect(await s.sweep()).toMatchObject({ shelved: 2 });
    for (let i = 0; i < 2; i += 1) {
      await undoShelf(s.api, s.db, { last: true }, { locks: s.locks, now: () => s.clock.t });
    }
    expect(await splits()).toEqual(SPLIT);
  });

  it('closes neither pane when one changed since the decision', async () => {
    const { b } = await pair(0);
    await s.seen();
    s.clock.t += 100 * HOUR_MS;
    // The partner is used between the evaluation and the closes.
    s.api.fake.beforeCall('tabs.get', () => s.api.fake.setLastAccessed(b.id, s.clock.t));
    const r = await s.sweep();
    expect(r).toMatchObject({ shelved: 0, leftOpen: 2 });
    expect(await splits()).toEqual(SPLIT);
  });

  it('Shelve now takes both panes, or neither when the other may not go', async () => {
    const { a, b } = await pair();
    s.api.fake.setAudible(b.id, true);
    expect(await shelveOneTab(s.deps, a.id)).toMatchObject({ status: 'kept' });
    expect(await splits()).toEqual(SPLIT);
    s.api.fake.setAudible(b.id, false);
    const r = await shelveOneTab(s.deps, a.id);
    expect((await open()).map((t) => t.id)).not.toContain(b.id);
    // Undo needs the names of both.
    const log = (await s.db.shelfLog.toArray()).map((e) => e.id);
    expect(log).toHaveLength(2);
    expect(r).toMatchObject({ status: 'shelved', undoIds: expect.arrayContaining(log) });
  });

  it.each([
    ['the other pane', 'b.example'],
    ['the clicked pane', 'a.example'],
  ])('Shelve now leaves a split alone when %s is set to never shelve', async (_n, host) => {
    const { a } = await pair();
    await s.sites.create({ pattern: host, shelf: 'never' });
    const r = await shelveOneTab(s.deps, a.id);
    expect(r).toMatchObject({ status: 'kept', reason: expect.stringMatching(/never shelve/) });
    expect(await splits()).toEqual(SPLIT);
  });
});

describe('snooze, snapshots and suspend', () => {
  it('a snoozed pair wakes as a split', async () => {
    const { a, b } = await pair();
    const deps = { api: s.api, db: s.db, locks: s.locks, now: () => s.clock.t, sites: s.sites };
    await s.sites.ready();
    await createSnooze(deps, { tabIds: [a.id, b.id], wakeAt: s.clock.t + HOUR_MS });
    expect((await open()).map((t) => t.id)).not.toContain(a.id);
    s.clock.t += 2 * HOUR_MS;
    await wakeDueSnoozes(deps);
    expect(await splits()).toEqual(SPLIT);
  });

  it('a snapshot records the pair and restores it as a split', async () => {
    const { a, b } = await pair();
    const windows = await captureWindows(s.api, { isPrivate: () => false });
    const captured = windows[0]?.tabs.filter((t) => t.split !== undefined).map((t) => t.url);
    expect(captured).toEqual([url('a'), url('b')]);
    const plain = windows.map((w) => ({ ...w, tabs: w.tabs.map(({ split: _, ...t }) => t) }));
    expect(hashWindows(windows)).not.toBe(hashWindows(plain));
    await s.api.tabs.remove([a.id, b.id]);
    await restoreSnapshotRow(s.api, { windows } as never, { locks: s.locks });
    expect(await splits()).toEqual(SPLIT);
    // The pane beside the visible one is not unloaded.
    expect((await byUrl('b')).discarded).not.toBe(true);
  });

  it('a snapshot drops the mark when the partner is not recorded, and restores two tabs', async () => {
    await pair();
    const windows = await captureWindows(s.api, { isPrivate: (u) => u === url('b') });
    expect(windows[0]?.tabs.every((t) => t.split === undefined)).toBe(true);
  });

  it('suspend leaves both panes of the split on screen alone', async () => {
    const { a, b } = await pair();
    await s.api.tabs.update(a.id, { active: true });
    const r = await suspendTabs(s.api, [b.id]);
    expect(r.skipped).toEqual([{ tabId: b.id, reason: 'split' }]);
    expect(s.api.fake.ops()).not.toContain('tabs.discard');
  });
});

describe('lazy loading never unloads a split on screen', () => {
  it.each(['ok', 'absent'] as const)('with the create calls %s, in any window', async (mode) => {
    const w = await s.api.windows.create({ url: url('a'), focused: false });
    const [a] = await s.api.tabs.query({ windowId: w.id });
    const b = await s.api.tabs.create({ url: url('b'), windowId: w.id, active: false });
    s.api.fake.setSplitView([(a as Tab).id, b.id]);
    s.api.fake.setCreateSplit(mode);
    const [r] = await discardWhenCommitted(s.api, [b]);
    expect(r?.outcome).toBe('loading');
    expect(s.api.fake.ops()).not.toContain('tabs.discard');
  });
});

describe('a pair is only ever two pages that were in one split', () => {
  const note = async (t: Tab, session = 's1', now = s.clock.t) =>
    recordSplitClose(s.api, s.db, t, normalisedKey(t.url as string), session, now);
  const keys = async () => (await s.db.splitPairs.toArray()).map((p) => p.keys);
  const both = [normalisedKey(url('a')), normalisedKey(url('b'))];
  beforeEach(() => s.sites.ready());
  /** A closes while B stays open. */
  async function firstGone() {
    const { a, b } = await pair();
    await note(a);
    expect(await keys()).toEqual([[both[0]]]);
    await s.api.tabs.remove(a.id);
    return { a, b };
  }

  it('completes the pair when the other page is closed later, unchanged', async () => {
    const { b } = await firstGone();
    await note(await s.api.tabs.get(b.id));
    expect(await keys()).toEqual([both]);
  });

  it('drops it when the other tab has moved to another page', async () => {
    const { b } = await firstGone();
    await s.api.tabs.update(b.id, { url: url('unrelated') });
    s.api.fake.completeLoad(b.id);
    await note(await s.api.tabs.get(b.id));
    expect(await keys()).toEqual([]);
  });

  it('drops it when both are open and no longer split', async () => {
    const { a, b } = await pair();
    await note(a);
    await s.api.tabs.unsplit?.(splitIdOf(await s.api.tabs.get(a.id)) as number);
    await note(await s.api.tabs.get(b.id));
    expect(await keys()).toEqual([]);
  });

  it('reads the split fresh: a stale tab records nothing', async () => {
    const { a } = await pair();
    const stale = await s.api.tabs.get(a.id);
    await s.api.tabs.unsplit?.(splitIdOf(stale) as number);
    await note(stale);
    expect(await keys()).toEqual([]);
  });

  it('writes nothing when the other page is private', async () => {
    const { a } = await pair();
    await s.sites.create({ pattern: 'b.example', private: true });
    await note(a);
    expect(await keys()).toEqual([]);
  });

  it('does not complete a half from another browser session: tab ids are reused', async () => {
    const { b } = await firstGone();
    await note(await s.api.tabs.get(b.id), 's2');
    expect(await keys()).toEqual([[both[0]]]);
  });

  it('forgets pairs past their age, and keeps the rest', async () => {
    const row = (id: string, at: number) => ({ id, sessionId: 'x', keys: ['k', 'l'], at });
    s.clock.t = 2 * PAIR_MAX_AGE_MS;
    await s.db.splitPairs.bulkPut([
      row('old', s.clock.t - PAIR_MAX_AGE_MS - 1),
      row('new', s.clock.t - PAIR_MAX_AGE_MS + 1),
    ]);
    await note((await pair()).a);
    const ids = (await s.db.splitPairs.toArray()).map((p) => p.id);
    expect(ids).toContain('new');
    expect(ids).not.toContain('old');
  });

  it('does not split with a tab that is on its way to another page', async () => {
    await s.db.splitPairs.put({ id: 'p', sessionId: 's', keys: both, at: 1 });
    const a = s.api.fake.addTab({ url: url('a') });
    const b = s.api.fake.addTab({ url: url('b') });
    await s.api.tabs.update(b.id, { url: url('unrelated') });
    expect(await resplit(s.api, s.db, [a.id])).toBe(0);
  });
});

describe('restoring a snapshot', () => {
  it('never asks to split pinned tabs', async () => {
    const tab = (n: string) => ({ url: url(n), title: n, pinned: true, split: 1 });
    const windows = [
      { windowId: 1, focused: true, state: 'normal', tabs: [tab('a'), tab('b')], groups: [] },
    ];
    s.api.fake.clearLog();
    await restoreSnapshotRow(s.api, { windows } as never, { locks: s.locks });
    expect(s.api.fake.ops()).not.toContain('tabs.createSplit');
  });
});

describe('marking a site private deletes the address fingerprints of its pages', () => {
  const half = async () => {
    await s.sites.ready();
    const { a, b } = await pair();
    await recordSplitClose(s.api, s.db, a, normalisedKey(a.url as string), 's1', s.clock.t);
    await s.api.tabs.remove(a.id);
    expect((await s.db.splitPairs.toArray())[0]?.partnerHash).toBeDefined();
    return b;
  };
  const purge = () =>
    purgePrivateState({ api: s.api, db: s.db, sites: s.sites, mru: s.mru, locks: s.locks });
  const hashes = async () =>
    (await s.db.splitPairs.toArray()).filter((p) => p.partnerHash !== undefined).length;

  it.each(['still open', 'moved on', 'closed'])('at once, the other page %s', async (state) => {
    const b = await half();
    if (state === 'moved on') await s.api.tabs.update(b.id, { url: url('elsewhere') });
    if (state === 'closed') await s.api.tabs.remove(b.id);
    const stop = registerPrivatePurge({
      api: s.api,
      db: s.db,
      sites: s.sites,
      mru: s.mru,
      locks: s.locks,
    });
    await s.sites.create({ pattern: 'b.example', private: true });
    await vi.waitFor(async () => expect(await hashes()).toBe(0));
    stop();
  });

  it('at the next start, when the rule arrived while the worker slept', async () => {
    await half();
    await s.sites.create({ pattern: 'b.example', private: true });
    await purge();
    expect(await hashes()).toBe(0);
  });

  it('keeps the half pair while the private rules are unchanged', async () => {
    await s.sites.create({ pattern: 'secret.example', private: true });
    await half();
    await s.sites.create({ pattern: 'b.example', memory: 'keep-loaded' });
    await purge();
    expect(await hashes()).toBe(1);
  });
});
