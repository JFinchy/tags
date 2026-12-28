import { expect, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  makeProfileDir,
  openHarness,
  waitForWorker,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/** Presenting puts hidden tabs away in real Chrome, and no tab is lost (`tags-70ck`). */
let site: LocalSite;
let launched: LaunchedExtension;
let harness: Harness;
const profile = makeProfileDir();

const launch = async (relaunch = false) => {
  launched = await launchExtension(TAGGED_EXTENSION, profile.dir, {
    noViewportEmulation: true,
    relaunch,
  });
  harness = await openHarness(launched.context, launched.extensionId);
  await waitForWorker(harness);
};
test.beforeAll(async () => {
  site = await startLocalSite();
});
test.afterAll(async () => {
  await launched?.close();
  await site?.close();
  profile.remove();
});

interface Seen {
  page: string;
  window: number;
  group: string;
  minimized: boolean;
}
const open = (): Promise<Seen[]> =>
  harness.page.evaluate(async () => {
    const windows = await chrome.windows.getAll({ populate: true });
    const groups = await chrome.tabGroups.query({});
    return windows.flatMap((w) =>
      (w.tabs ?? []).map((t) => ({
        page: (t.url || t.pendingUrl || '').replace(/^https?:\/\/[^/]+\//, ''),
        window: w.id as number,
        group: groups.find((g) => g.id === t.groupId)?.title ?? '',
        minimized: w.state === 'minimized',
      }))
    );
  });
const pages = async () => (await open()).map((t) => t.page);
const mine = (list: Seen[]) => list.filter((t) => /^(a|b|c|d|shown)$|^chrome:/.test(t.page));

test('hidden tabs leave the strip, survive a restart, and come back in place', async () => {
  test.setTimeout(120_000);
  await launch();
  const url = (p: string) => `${site.origin}/${p}`;
  await harness.request('tags.tagPage', { url: url('shown'), tags: ['demo'] });
  const workspace = await harness.request('workspaces.save', {
    name: 'Demo',
    color: 'blue',
    include: ['demo'],
    exclude: [],
  });
  await harness.page.evaluate(() => chrome.storage.local.set({ 'ui.next': true }));
  await harness.page.evaluate(
    async (urls) => {
      const w = await chrome.windows.create({ url: urls, focused: false });
      const tabs = (await chrome.tabs.query({ windowId: w?.id })).sort((x, y) => x.index - y.index);
      const id = await chrome.tabs.group({
        tabIds: [tabs[0]?.id as number, tabs[1]?.id as number],
        createProperties: { windowId: w?.id as number },
      });
      await chrome.tabGroups.update(id, { title: 'Trip', color: 'red' });
    },
    [url('a'), url('b'), 'chrome://version/', url('c'), url('shown'), url('d')]
  );
  await harness.page.bringToFront();
  await expect.poll(async () => mine(await open()).map((t) => t.page)).toHaveLength(6);
  const before = mine(await open());

  const start = { on: true, mode: 'only', keepId: workspace.id, away: true } as const;
  expect(await harness.request('presenting.set', start)).toMatchObject({ on: true, refused: 0 });
  const during = mine(await open());
  expect(during.map((t) => t.page).sort()).toEqual(['chrome://version/', 'shown']);
  expect(during.find((t) => t.page.startsWith('chrome'))?.minimized).toBe(true);

  await harness.request('presenting.set', { on: false });
  expect(mine(await open())).toEqual(before);
  expect((await open()).some((t) => t.minimized)).toBe(false);

  // Away again, and Chrome quits.
  await harness.page.bringToFront();
  await harness.request('presenting.set', start);
  await launched.close();
  await launch(true);
  expect(await harness.request('presenting.get', {})).toMatchObject({ on: true });
  expect(await pages()).not.toContain('a');
  await harness.request('presenting.set', { on: false });
  const after = (await open()).filter((t) => /^[abcd]$/.test(t.page));
  expect(after.map((t) => t.page)).toEqual(['a', 'b', 'c', 'd']);
  expect(after.slice(0, 2).map((t) => t.group)).toEqual(['Trip', 'Trip']);
});
