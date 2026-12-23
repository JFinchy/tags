import { expect, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/**
 * M4b window tiling and merging against real Chrome (§7.15). The split view calls need Chrome 155,
 * which this Chromium is not: those are covered by the fake and by hand.
 */
let site: LocalSite;
let launched: LaunchedExtension;
let harness: Harness;

test.beforeAll(async () => {
  site = await startLocalSite();
  launched = await launchExtension(TAGGED_EXTENSION, '', { noViewportEmulation: true });
  try {
    harness = await openHarness(launched.context, launched.extensionId);
  } catch (error) {
    await launched.close();
    throw error;
  }
});

test.afterAll(async () => {
  await launched?.close();
  await site?.close();
});

/** A second window with a pinned tab and a titled group, and one tab in front of the person. */
const arrange = () =>
  harness.page.evaluate(async (base) => {
    const other = await chrome.windows.create({ url: `${base}/pin`, focused: false });
    const [pin] = await chrome.tabs.query({ windowId: other?.id });
    await chrome.tabs.update(pin?.id as number, { pinned: true });
    const member = await chrome.tabs.create({ windowId: other?.id, url: `${base}/grouped` });
    const gid = await chrome.tabs.group({
      tabIds: member.id as number,
      createProperties: { windowId: other?.id },
    });
    await chrome.tabGroups.update(gid, { title: 'kept', color: 'red' });
    const mine = await chrome.windows.create({ url: `${base}/mine`, focused: true });
    return { other: other?.id as number, mine: mine?.id as number, gid };
  }, site.origin);

const state = () =>
  harness.page.evaluate(async () => ({
    tabs: (await chrome.tabs.query({}))
      .map((t) => ({
        path: new URL(t.url || t.pendingUrl || 'about:blank').pathname,
        windowId: t.windowId,
        pinned: t.pinned,
        groupId: t.groupId,
      }))
      .filter((t) => ['/pin', '/grouped', '/mine'].includes(t.path))
      .sort((a, b) => a.path.localeCompare(b.path)),
    groups: (await chrome.tabGroups.query({})).map((g) => `${g.title}:${g.color}`),
    windows: (await chrome.windows.getAll()).length,
  }));

const run = async (id: string) => {
  const r = await harness.request('commands.run', { id: id as never });
  return r.summary;
};

test('merge keeps the pinned tab and the group, and Undo gives the windows back', async () => {
  const w = await arrange();
  const before = await state();
  await harness.page.evaluate(async (id) => {
    const [tab] = await chrome.tabs.query({ windowId: id });
    await chrome.tabs.update(tab?.id as number, { active: true });
  }, w.mine);

  expect(await run('merge-windows')).toMatch(/Merged/);
  const merged = await state();
  expect(merged.windows).toBe(1);
  expect(merged.tabs.map((t) => [t.path, t.pinned])).toEqual([
    ['/grouped', false],
    ['/mine', false],
    ['/pin', true],
  ]);
  expect(new Set(merged.tabs.map((t) => t.windowId)).size).toBe(1);
  expect(merged.groups).toEqual(['kept:red']);

  expect(await run('undo-layout')).toMatch(/back/);
  const after = await state();
  expect(after.groups).toEqual(['kept:red']);
  expect(after.tabs.map((t) => [t.path, t.pinned])).toEqual(
    before.tabs.map((t) => [t.path, t.pinned])
  );
  const [grouped, mine, pin] = after.tabs;
  expect(grouped?.windowId).toBe(pin?.windowId);
  expect(mine?.windowId).not.toBe(pin?.windowId);
});

test('tiling halves places windows on the screen work area, and Undo restores them', async () => {
  const bounds = () =>
    harness.page.evaluate(async () =>
      (await chrome.windows.getAll()).map((w) => [w.id, w.left, w.top, w.width, w.height])
    );
  const before = await bounds();
  expect(await run('tile-halves')).toMatch(/Tiled 2 windows/);
  const area = await harness.page.evaluate(async () => {
    const [d] = await chrome.system.display.getInfo();
    return d?.workArea;
  });
  // Halves takes two windows; any others stay where they were.
  const moved = (await bounds()).filter((b) => !before.some((a) => String(a) === String(b)));
  expect(moved.length).toBeGreaterThan(0);
  // This screen is 800 wide, less than two windows at Chrome's minimum (about 500, a little more
  // with some toolbars), so a half may end a few pixels past what was asked.
  for (const [, left, top, width, height] of moved) {
    expect(left as number).toBeGreaterThanOrEqual(area?.left as number);
    expect((left as number) + Math.min(width as number, 500)).toBeLessThanOrEqual(
      (area?.left as number) + (area?.width as number)
    );
    expect(top).toBe(area?.top);
    expect(height).toBe(area?.height);
  }
  expect(await run('undo-layout')).toMatch(/back/);
  expect(await bounds()).toEqual(before);
});
