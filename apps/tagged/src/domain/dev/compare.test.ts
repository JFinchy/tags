import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Tab } from '../../platform/chrome-api';
import { type Env, makeEnv } from '../../test-support/env';
import { compareEnvironments } from './compare';

/**
 * Compare environments (§3.8, §7.13, §7.15): same path, two environments, side by side.
 * Feature-detect `tabs.createSplit` (Chrome 155+, §7.16 rule 10: `typeof` probe, never a
 * version check) and fall back to two tiled windows via `windows.update` bounds. The fake
 * backs both branches (`setCreateSplit`), so each is unit-tested here; the e2e covers the
 * fallback on real Chromium, which may lack 155+.
 */

let e: Env;
let tab: Tab;

beforeEach(() => {
  e = makeEnv();
  tab = e.api.fake.addTab({ url: 'http://localhost:3000/invoices/482?tab=lines' });
});
afterEach(() => e.close());

const TARGET = 'http://127.0.0.1:4000';
const targetUrl = `${TARGET}/invoices/482?tab=lines`;

describe('feature detection (§7.16 rule 10)', () => {
  it('createSplit is ABSENT by default: typeof reports no function', () => {
    // The canonical probe (§7.16 rule 10): a typeof function check. (`in` is not used: the
    // fake exposes createSplit as a getter so a test can add it after construction.)
    expect(typeof e.api.tabs.createSplit).toBe('undefined');
  });

  it('appears as a function when the browser has it, and disappears again', () => {
    e.api.fake.setCreateSplit('ok');
    expect(typeof e.api.tabs.createSplit).toBe('function');
    e.api.fake.setCreateSplit('absent');
    expect(typeof e.api.tabs.createSplit).toBe('undefined');
  });
});

describe('split branch (Chrome 155+)', () => {
  beforeEach(() => e.api.fake.setCreateSplit('ok'));

  it('opens the same path on the target origin as an adjacent split of two tabs', async () => {
    const r = await compareEnvironments(e.api, { tab, targetOrigin: TARGET });
    expect(r.mode).toBe('split');
    expect(r.tabIds).toHaveLength(2);
    expect(r.tabIds[0]).toBe(tab.id);
    // One window only: the second tab joins the current one.
    expect(new Set(r.windowIds)).toEqual(new Set([tab.windowId]));
    const [a, b] = await Promise.all(r.tabIds.map((id) => e.api.tabs.get(id)));
    // The fake leaves a created tab loading (autoLoad is off): the URL sits in pendingUrl.
    expect(b?.url || b?.pendingUrl).toBe(targetUrl);
    // Adjacent indices and one shared splitViewId (the observable of createSplit).
    expect(Math.abs((a?.index ?? 0) - (b?.index ?? 0))).toBe(1);
    expect(a?.splitViewId).toBeDefined();
    expect(a?.splitViewId).not.toBe(-1);
    expect(b?.splitViewId).toBe(a?.splitViewId);
    // No second window was created.
    expect(await e.api.windows.getAll()).toHaveLength(1);
  });
});

describe('tiled-windows fallback', () => {
  it('without createSplit: two windows, each half of the current window bounds', async () => {
    const before = await e.api.windows.get(tab.windowId);
    const r = await compareEnvironments(e.api, { tab, targetOrigin: TARGET });
    expect(r.mode).toBe('tiled');
    expect(r.windowIds).toHaveLength(2);
    expect(r.windowIds).toContain(tab.windowId);
    const half = Math.floor((before.width ?? 1280) / 2);
    const left = await e.api.windows.get(tab.windowId);
    const otherId = r.windowIds.find((id) => id !== tab.windowId) as number;
    const other = await e.api.windows.get(otherId);
    expect(left.state).toBe('normal');
    expect(left.width).toBe(half);
    expect(other.state).toBe('normal');
    expect(other.width).toBe((before.width ?? 1280) - half);
    expect(other.left).toBe((before.left ?? 0) + half);
    expect(other.top).toBe(before.top);
    expect(other.height).toBe(before.height);
    // The other window holds the target URL, same path and query as the source tab.
    const tabs = await e.api.tabs.query({ windowId: otherId });
    expect(tabs[0]?.url || tabs[0]?.pendingUrl).toBe(targetUrl);
    expect(r.tabIds).toContain(tabs[0]?.id as number);
  });

  it('when the browser has createSplit but it REFUSES, falls back to tiling', async () => {
    // The fake boots with one window holding a new-tab page; capture the source window's tabs
    // so the assertion is about what compare leaves behind, not about that boot tab.
    const before = (await e.api.tabs.query({ windowId: tab.windowId })).map((t) => t.id);
    e.api.fake.setCreateSplit('throws');
    const r = await compareEnvironments(e.api, { tab, targetOrigin: TARGET });
    expect(r.mode).toBe('tiled');
    expect(r.windowIds).toHaveLength(2);
    const [a, b] = await Promise.all(r.tabIds.map((id) => e.api.tabs.get(id)));
    expect(a?.splitViewId).toBeUndefined();
    expect(b?.splitViewId).toBeUndefined();
    // The half-made split tab was cleaned up: the source window holds only its old tabs.
    const sourceTabs = await e.api.tabs.query({ windowId: tab.windowId });
    expect(sourceTabs.map((t) => t.id).sort()).toEqual([...before].sort());
  });

  it('the source tab stays put: its window keeps its other tabs', async () => {
    const other = e.api.fake.addTab({ url: 'http://localhost:3000/keep', active: false });
    const before = (await e.api.tabs.query({ windowId: tab.windowId })).map((t) => t.id);
    const r = await compareEnvironments(e.api, { tab, targetOrigin: TARGET });
    const sourceTabs = await e.api.tabs.query({ windowId: tab.windowId });
    expect(sourceTabs.map((t) => t.id).sort()).toEqual([...before].sort());
    expect(sourceTabs.map((t) => t.id)).toContain(other.id);
    expect(r.tabIds[0]).toBe(tab.id);
  });
});

describe('bad input', () => {
  it('a non-http source page throws (the caller maps it to a refusal)', async () => {
    const chromeTab = e.api.fake.addTab({ url: 'chrome://extensions' });
    await expect(
      compareEnvironments(e.api, { tab: chromeTab, targetOrigin: TARGET })
    ).rejects.toThrow();
  });

  it('a bad target origin throws', async () => {
    await expect(
      compareEnvironments(e.api, { tab, targetOrigin: 'not-an-origin' })
    ).rejects.toThrow();
  });

  it('the target origin is normalised: default ports and trailing slashes are fine', async () => {
    e.api.fake.setCreateSplit('ok');
    const r = await compareEnvironments(e.api, { tab, targetOrigin: 'http://127.0.0.1:4000/' });
    const b = await e.api.tabs.get(r.tabIds[1] as number);
    expect(b?.url || b?.pendingUrl).toBe(targetUrl);
  });
});

describe('compareEnvironments when Chrome refuses the tile bounds', () => {
  it('keeps the opened window and says it was not tiled', async () => {
    const api = makeEnv().api;
    const tab = api.fake.addTab({ url: 'http://localhost:3000/x', active: true });
    api.windows.update = () =>
      Promise.reject(new Error('Bounds must be at least 50% within visible screen space.'));
    const result = await compareEnvironments(api, {
      tab,
      targetOrigin: 'https://staging.test',
    });
    expect(result.mode).toBe('window');
    expect(result.windowIds).toHaveLength(2);
    expect(await api.tabs.query({ windowId: result.windowIds[1] })).toHaveLength(1);
  });
});

describe('tiling from a maximised window', () => {
  it('un-maximises a new window that opened maximised', async () => {
    const create = e.api.windows.create;
    e.api.windows.create = async (props) => {
      const made = await create(props);
      await e.api.windows.update(made.id, { state: 'maximized' });
      return made;
    };
    const r = await compareEnvironments(e.api, { tab, targetOrigin: TARGET });
    const other = r.windowIds.find((id) => id !== tab.windowId) as number;
    expect((await e.api.windows.get(other)).state).toBe('normal');
  });

  it('leaves the source window in the normal state at half width', async () => {
    await e.api.windows.update(tab.windowId, { state: 'maximized' });
    await compareEnvironments(e.api, { tab, targetOrigin: TARGET });
    const source = await e.api.windows.get(tab.windowId);
    expect(source.state).toBe('normal');
  });

  it('restores the original bounds and state when the second tile fails', async () => {
    await e.api.windows.update(tab.windowId, {
      state: 'normal',
      left: 10,
      top: 20,
      width: 1001,
      height: 701,
    });
    await e.api.windows.update(tab.windowId, { state: 'maximized' });
    e.api.fake.failNext('windows.update', new Error('Bounds'), { skip: 1 });
    const r = await compareEnvironments(e.api, { tab, targetOrigin: TARGET });
    expect(r.mode).toBe('window');
    expect(await e.api.windows.get(tab.windowId)).toMatchObject({
      state: 'maximized',
      left: 10,
      top: 20,
      width: 1001,
      height: 701,
    });
  });

  it('opens nothing when the source window cannot be read', async () => {
    e.api.fake.failNext('windows.get');
    await expect(compareEnvironments(e.api, { tab, targetOrigin: TARGET })).rejects.toThrow();
    expect(await e.api.windows.getAll()).toHaveLength(1);
  });
});

describe('a tab that is already in a split view', () => {
  it.each([
    'left',
    'right',
  ])('%s pane: uses a second window and leaves the pair alone', async (side) => {
    e.api.fake.setCreateSplit('ok');
    e.api.fake.enableSplitView(true);
    const other = e.api.fake.addTab({ url: 'https://other.example/' });
    const id = e.api.fake.setSplitView([tab.id, other.id]);
    const mine = side === 'left' ? tab : other;
    const before = (await e.api.tabs.query({ windowId: tab.windowId })).map((t) => t.id);
    const r = await compareEnvironments(e.api, {
      tab: await e.api.tabs.get(mine.id),
      targetOrigin: TARGET,
    });
    expect(r.mode).toBe('tiled');
    // Nothing was made in this window, moved or removed.
    expect((await e.api.tabs.query({ windowId: tab.windowId })).map((t) => t.id)).toEqual(before);
    expect((await e.api.tabs.get(tab.id)).splitViewId).toBe(id);
    expect((await e.api.tabs.get(other.id)).splitViewId).toBe(id);
    expect(e.api.fake.ops()).not.toContain('tabs.create');
  });
});
