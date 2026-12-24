import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HOUR_MS, makeShelfEnv, type ShelfEnv } from '../../test-support/shelf-env';
import {
  DEFAULT_PERFORMANCE_SETTINGS,
  type MemorySettings,
  updatePerformanceSettings,
} from '../settings';
import { MEMORY_CLAIMS_KEY, MEMORY_KEPT_KEY } from '../sites/memory';
import { ACTIVITY_KEY, CHANGE_WINDOW_MS } from '../suspend';
import type { PerformanceDeps } from './candidates';
import { applyFlagAction } from './flag-actions';
import { readFlagState, writeFlagState } from './flags';
import { lightenBackground } from './low-power-actions';
import { applyMemoryPolicy, shelveUntagged } from './memory-actions';
import { MEMORY_STEP } from './memory-policy';
import { buildPerformanceView } from './view';

/**
 * MEM-1: nothing Tagged picks for itself may cost a call or typed text it can know about, and the
 * memory steps stop when they free nothing.
 */

let e: ShelfEnv;
beforeEach(() => {
  e = makeShelfEnv();
});
afterEach(() => e.close());

const GB = 1024 ** 3;
const free = (gb: number) => ({ capacity: 16 * GB, availableCapacity: gb * GB });
const LOW = free(1);
const PLENTY = free(12);
const memory = (action: MemorySettings['action']): MemorySettings => ({
  freeThreshold: 0.15,
  action,
  tabBudget: 'off',
});

const deps = (): PerformanceDeps => ({
  api: e.api,
  db: e.db,
  mru: e.mru,
  locks: e.locks,
  now: e.deps.now,
  sites: e.sites,
});
let deps2: PerformanceDeps;
const site = (n: number) => `https://example.com/p${n}`;
const idle = (url: string, hours = 2) => e.idleTab(url, hours * HOUR_MS);
const lately = (id: number, kind: 'sound' | 'changed', ago = 60_000) =>
  e.api.storage.session.set({
    [ACTIVITY_KEY]: { [String(id)]: { [kind]: e.clock.t - ago } },
  });
const loadedUrls = async () =>
  (await e.api.tabs.query({}))
    .filter((t) => !t.discarded && !t.active)
    .map((t) => t.url as string)
    .sort();

/** Every kind of busy tab, and one quiet one. */
async function busyTabs() {
  const sound = idle('https://example.com/sound');
  // A changed title counts only on a tab used lately.
  const changed = idle('https://example.com/changed', 1);
  const other = idle('https://example.com/other');
  idle('https://meet.google.com/abc');
  idle('https://example.com/form.pdf');
  idle('https://example.com/quiet');
  await e.api.tabs.update(other.id, { autoDiscardable: false });
  await e.api.storage.session.set({
    [ACTIVITY_KEY]: {
      [String(sound.id)]: { sound: e.clock.t - 60_000 },
      [String(changed.id)]: { changed: e.clock.t - 60_000 },
    },
  });
}
const KEPT = [
  'https://example.com/changed',
  'https://example.com/form.pdf',
  'https://example.com/other',
  'https://example.com/sound',
  'https://meet.google.com/abc',
];

describe('busy tabs survive everything Tagged does by itself', () => {
  it('low power', async () => {
    await busyTabs();
    const r = await lightenBackground(deps(), DEFAULT_PERFORMANCE_SETTINGS);
    expect(r.suspended).toBe(1);
    expect(await loadedUrls()).toEqual(KEPT);
  });

  it('the memory action, suspending', async () => {
    await busyTabs();
    await applyMemoryPolicy(deps(), memory('suspend'), LOW);
    expect(await loadedUrls()).toEqual(KEPT);
  });

  it('the memory action, shelving: none of them is closed either', async () => {
    await busyTabs();
    const r = await applyMemoryPolicy(deps(), memory('shelve-untagged'), LOW);
    expect(r.shelved).toBe(1);
    expect(await loadedUrls()).toEqual(KEPT);
  });

  it('"Suspend these", when a call started after the tab was flagged', async () => {
    const tab = idle(site(1));
    await writeFlagState(e.api, { flags: { [tab.id]: ['memory'] }, dismissed: [] });
    await lately(tab.id, 'sound');
    const r = await applyFlagAction(deps(), 'suspend');
    expect(r.suspended).toBe(0);
    expect(await loadedUrls()).toEqual([site(1)]);
  });

  it('"Shelve the untagged ones" leaves it too', async () => {
    const tab = idle('https://meet.google.com/abc');
    await writeFlagState(e.api, { flags: { [tab.id]: ['memory'] }, dismissed: [] });
    const r = await applyFlagAction(deps(), 'shelve-untagged');
    expect(r.shelved).toBe(0);
  });

  it('a pick that became busy before its close is not shelved', async () => {
    const tab = idle(site(1));
    await lately(tab.id, 'sound');
    const r = await shelveUntagged(deps(), [{ tab, reasons: ['memory'] }]);
    expect(r).toEqual({ shelved: 0, notShelved: 1 });
  });

  it.each([
    ['low power', () => lightenBackground(deps2, DEFAULT_PERFORMANCE_SETTINGS)],
    ['the memory action', () => applyMemoryPolicy(deps2, memory('suspend'), LOW)],
  ])('a Keep loaded rule made during %s still counts', async (_name, run) => {
    const first = idle(site(1), 3);
    idle('https://keep.test/a', 2);
    deps2 = {
      ...deps(),
      onReplaced: () =>
        e.sites.create({ pattern: 'keep.test', memory: 'keep-loaded' }).then(() => undefined),
    };
    await run();
    await expect(e.api.tabs.get(first.id)).rejects.toThrow();
    expect(await loadedUrls()).toEqual(['https://keep.test/a']);
  });

  it('a tab that changed once an hour ago is suspended again', async () => {
    const tab = idle(site(1));
    await lately(tab.id, 'changed', CHANGE_WINDOW_MS * 2);
    expect((await lightenBackground(deps(), DEFAULT_PERFORMANCE_SETTINGS)).suspended).toBe(1);
  });

  it('our own "keep loaded" flag is not mistaken for another extension after the rule goes', async () => {
    const tab = idle(site(1));
    await e.api.tabs.update(tab.id, { autoDiscardable: false });
    await e.api.storage.session.set({ [MEMORY_KEPT_KEY]: [tab.id] });
    await e.api.storage.local.set({ [MEMORY_CLAIMS_KEY]: [[tab.id, 'example.com']] });
    expect((await lightenBackground(deps(), DEFAULT_PERFORMANCE_SETTINGS)).suspended).toBe(1);
  });

  it('everything protected: nothing is suspended, and the view says why', async () => {
    idle('https://meet.google.com/a');
    idle('https://zoom.us/wc/1');
    idle('https://example.com/a.pdf');
    const r = await lightenBackground(deps(), DEFAULT_PERFORMANCE_SETTINGS);
    expect(r.suspended).toBe(0);
    const view = await buildPerformanceView(deps(), LOW);
    expect(view.kept).toEqual({ 'call-site': 2, pdf: 1 });
  });

  it('a meeting tab is not muted either: muted, you would not hear the call', async () => {
    idle('https://meet.google.com/abc', 0);
    const other = idle(site(1), 0);
    await lightenBackground(deps(), DEFAULT_PERFORMANCE_SETTINGS);
    const muted = (await e.api.tabs.query({})).filter((t) => t.muted).map((t) => t.id);
    expect(muted).toEqual([other.id]);
  });
});

describe('memory steps that free nothing', () => {
  const tabs = () => {
    for (let i = 0; i < 4 * MEMORY_STEP; i += 1) idle(site(i), i + 1);
  };
  const step = (reading = LOW, action: MemorySettings['action'] = 'suspend') =>
    applyMemoryPolicy(deps(), memory(action), reading);

  it('stops after two in a row, and says so', async () => {
    await updatePerformanceSettings(e.api, { memory: { action: 'suspend' } });
    tabs();
    expect((await step()).suspended).toBe(MEMORY_STEP);
    expect((await step()).suspended).toBe(MEMORY_STEP);
    const third = await step();
    expect(third).toMatchObject({ suspended: 0, stalled: true });
    expect((await step()).suspended).toBe(0);
    expect((await buildPerformanceView(deps(), LOW)).memoryStalled).toBe(true);
    // Switched back to flagging only: nothing is being suspended, so nothing has "stopped".
    await updatePerformanceSettings(e.api, { memory: { action: 'flag' } });
    expect((await buildPerformanceView(deps(), LOW)).memoryStalled).toBe(false);
  });

  it('keeps going while each step frees something', async () => {
    tabs();
    for (const gb of [1, 1.3, 1.6, 1.9]) {
      expect((await step(free(gb))).suspended).toBe(MEMORY_STEP);
    }
  });

  it('one empty step between two that freed something does not stop it', async () => {
    tabs();
    for (const gb of [1, 1, 1.3, 1.3]) {
      expect((await step(free(gb))).suspended).toBe(MEMORY_STEP);
    }
  });

  it('a rise too small to tell from noise counts as nothing', async () => {
    tabs();
    await step(free(1));
    await step(free(1.05));
    expect((await step(free(1.1))).suspended).toBe(0);
  });

  it('starts again after memory recovers', async () => {
    tabs();
    await step();
    await step();
    expect((await step()).suspended).toBe(0);
    await step(PLENTY);
    expect((await step()).suspended).toBe(MEMORY_STEP);
  });

  it('a check that takes no step does not count against it', async () => {
    tabs();
    await step();
    await applyMemoryPolicy(deps(), memory('suspend'), LOW, { step: 0 });
    await applyMemoryPolicy(deps(), memory('suspend'), LOW, { step: 0 });
    expect((await step()).suspended).toBe(MEMORY_STEP);
  });

  it('flag mode, which frees nothing by design, keeps flagging', async () => {
    tabs();
    for (let i = 0; i < 3; i += 1) await step(LOW, 'flag');
    expect(Object.keys((await readFlagState(e.api)).flags)).toHaveLength(3 * MEMORY_STEP);
  });
});
