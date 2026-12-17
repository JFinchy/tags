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
 * Tagged M2-3 acceptance: session snapshots and bulk tab actions, in real Chromium against the
 * `--mode e2e` build and a local server. Browser state is set up through the extension pages'
 * `chrome.*` (the harness page), and every Tagged action goes through the message API or the
 * Snapshots page itself. One browser serves all tests, one after another, launched WITHOUT
 * viewport emulation: Chrome 143 crashes when `tabs.discard` swaps an emulated page.
 */
test.describe.configure({ mode: 'serial' });

let site: LocalSite;
let launched: LaunchedExtension;
let harness: Harness;
let harnessWindowId: number;

test.beforeAll(async () => {
  site = await startLocalSite();
  launched = await launchExtension(TAGGED_EXTENSION, '', { noViewportEmulation: true });
  try {
    harness = await openHarness(launched.context, launched.extensionId);
    harnessWindowId = await harness.page.evaluate(
      async () => (await chrome.tabs.getCurrent())?.windowId as number
    );
  } catch (error) {
    await launched.close();
    throw error;
  }
});
test.afterAll(async () => {
  await launched?.close();
  await site?.close();
});

interface TabInfo {
  id: number;
  windowId: number;
  index: number;
  url: string;
  pinned: boolean;
  groupId: number;
  discarded: boolean;
  active: boolean;
}

const page = (path: string, alt = false) => `${alt ? site.altOrigin : site.origin}${path}`;

const allTabs = (): Promise<TabInfo[]> =>
  harness.page.evaluate(async () =>
    (await chrome.tabs.query({})).map((t) => ({
      id: t.id as number,
      windowId: t.windowId,
      index: t.index,
      url: t.url || t.pendingUrl || '',
      pinned: t.pinned,
      groupId: t.groupId,
      discarded: Boolean(t.discarded),
      active: t.active,
    }))
  );
const tabsIn = async (windowId: number) =>
  (await allTabs()).filter((t) => t.windowId === windowId).sort((a, b) => a.index - b.index);
const urlsIn = async (windowId: number) => (await tabsIn(windowId)).map((t) => t.url);

/** Opens a window holding `urls` (the first becomes the window's first tab) and waits for loads. */
async function openWindow(urls: string[]): Promise<number> {
  const windowId = await harness.page.evaluate(async (list) => {
    const w = await chrome.windows.create({ url: list[0], focused: true });
    for (const url of list.slice(1)) {
      await chrome.tabs.create({ windowId: w.id, url, active: false });
    }
    return w.id as number;
  }, urls);
  await expect
    .poll(async () => {
      const tabs = await harness.page.evaluate(
        async (id) => (await chrome.tabs.query({ windowId: id })).map((t) => t.status),
        windowId
      );
      return tabs.length === urls.length && tabs.every((s) => s === 'complete');
    })
    .toBe(true);
  return windowId;
}

const activate = (tabId: number) =>
  harness.page.evaluate(async (id) => {
    await chrome.tabs.update(id, { active: true });
  }, tabId);

async function pin(tabId: number) {
  await harness.page.evaluate(async (id) => {
    await chrome.tabs.update(id, { pinned: true });
  }, tabId);
}

async function group(windowId: number, tabIds: number[], title: string, color: string) {
  await harness.page.evaluate(
    async ([wid, ids, name, col]) => {
      const gid = await chrome.tabs.group({
        tabIds: ids as number[],
        createProperties: { windowId: wid as number },
      });
      await chrome.tabGroups.update(gid, {
        title: name as string,
        color: col as chrome.tabGroups.Color,
      });
    },
    [windowId, tabIds, title, color] as const
  );
}

const removeTabs = (ids: number[]) =>
  harness.page.evaluate(async (list) => {
    await chrome.tabs.remove(list);
  }, ids);

/** Every window except the harness's own goes, and every snapshot. */
async function reset() {
  await harness.page.evaluate(async (keep) => {
    for (const w of await chrome.windows.getAll()) {
      if (w.id !== keep) await chrome.windows.remove(w.id as number).catch(() => undefined);
    }
  }, harnessWindowId);
  for (const s of (await harness.request('snapshots.list', {})).snapshots) {
    await harness.request('snapshots.delete', { id: s.id });
  }
  await harness.page.bringToFront();
}
test.beforeEach(reset);

async function run(id: string, confirm?: string) {
  return harness.request('commands.run', {
    id: id as never,
    ...(confirm === undefined ? {} : { confirm }),
  });
}

test('a snapshot is taken: it holds the open pages of every window, and not the extension pages', async () => {
  const w1 = await openWindow([page('/snap-a'), page('/snap-b')]);
  const w2 = await openWindow([page('/snap-c', true)]);
  const r = await run('snapshot-now');
  expect(r.summary).toMatch(/^Snapshot saved \(\d+ tabs\)$/);
  const { snapshots, usage } = await harness.request('snapshots.list', {});
  expect(snapshots).toHaveLength(1);
  expect(usage.count).toBe(1);
  expect(usage.bytes).toBeGreaterThan(100);
  const { snapshot } = await harness.request('snapshots.get', { id: snapshots[0]?.id as string });
  const urls = snapshot.windows.flatMap((w) => w.tabs.map((t) => t.url));
  expect(urls).toEqual(
    expect.arrayContaining([page('/snap-a'), page('/snap-b'), page('/snap-c', true)])
  );
  expect(urls.some((u) => u.includes('harness.html'))).toBe(false);
  // Again, unchanged: the same row, not a second one.
  expect((await run('snapshot-now')).summary).toMatch(/^Nothing has changed/);
  expect((await harness.request('snapshots.list', {})).snapshots).toHaveLength(1);
  expect(w1).not.toBe(w2);
});

test('the 30-minute snapshot alarm exists', async () => {
  const alarm = await harness.page.evaluate(() => chrome.alarms.get('snapshot'));
  expect(alarm?.periodInMinutes).toBe(30);
});

test('close 3 tabs: the Snapshots page says 3 are not open; Open one, Restore the window: new window, pinned, grouped, lazy', async () => {
  const urls = [
    page('/r-keep'),
    page('/r-pinned'),
    page('/r-g1'),
    page('/r-g2', true),
    page('/r-plain'),
  ];
  const w = await openWindow(urls);
  const before = await tabsIn(w);
  const by = (u: string) => before.find((t) => t.url === u) as TabInfo;
  await pin(by(urls[1] as string).id);
  await group(w, [by(urls[2] as string).id, by(urls[3] as string).id], 'Reading', 'purple');
  await run('snapshot-now');

  await removeTabs([1, 2, 3].map((i) => by(urls[i] as string).id));
  expect(await urlsIn(w)).toEqual([urls[0], urls[4]]);

  const view = await launched.context.newPage();
  await view.goto(`chrome-extension://${launched.extensionId}/tagged.html#snapshots`);
  const row = view.getByTestId('snapshot-row').first();
  await expect(row).toContainText('3 not open now');
  await expect(view.getByTestId('snapshots-storage')).toContainText('Storage used');

  await row.getByRole('button', { name: /Expand/ }).click();
  // The window that holds our pages: restore just that window (the other is the harness window).
  const section = view.getByRole('region').filter({ hasText: 'r-pinned' });
  await expect(section.getByText('Page /r-keep').first()).toBeVisible();
  // One tab on its own, into the window of this page.
  await section
    .locator('li', { hasText: '/r-plain' })
    .getByRole('button', { name: 'Open' })
    .count()
    .then((n) => expect(n).toBe(0)); // r-plain is still open: no Open button
  const windowsBefore = (await allTabs()).map((t) => t.windowId);
  await section.getByRole('button', { name: 'Restore window' }).click();
  await expect(view.getByRole('status')).toContainText('Restored 3 tabs');

  const after = await allTabs();
  const fresh = [...new Set(after.map((t) => t.windowId))].filter(
    (id) => !windowsBefore.includes(id)
  );
  expect(fresh).toHaveLength(1);
  const restored = await tabsIn(fresh[0] as number);
  expect(restored.map((t) => t.url)).toEqual([urls[1], urls[2], urls[3]]);
  expect(restored.map((t) => t.pinned)).toEqual([true, false, false]);
  expect(restored[1]?.groupId).toBe(restored[2]?.groupId);
  expect(restored[1]?.groupId).not.toBe(-1);
  const groups = await harness.page.evaluate(
    async (id) => chrome.tabGroups.query({ windowId: id }),
    fresh[0] as number
  );
  expect(groups.map((g) => [g.title, g.color])).toEqual([['Reading', 'purple']]);
  // Lazy restore (§7.14): the first tab of the window loads; the rest wait until clicked.
  expect(restored.map((t) => t.discarded)).toEqual([false, true, true]);
  // And now nothing is missing.
  await expect(view.getByTestId('snapshot-row').first()).toContainText('all open');
  await view.close();
});

test('Open restores one closed tab into the window of the Snapshots page, and never twice', async () => {
  const w = await openWindow([page('/o-keep'), page('/o-gone')]);
  await run('snapshot-now');
  const gone = (await tabsIn(w)).find((t) => t.url === page('/o-gone')) as TabInfo;
  await removeTabs([gone.id]);
  const view = await launched.context.newPage();
  await view.goto(`chrome-extension://${launched.extensionId}/tagged.html#snapshots`);
  const row = view.getByTestId('snapshot-row').first();
  await row.getByRole('button', { name: /Expand/ }).click();
  const line = view.locator('li', { hasText: '/o-gone' }).first();
  await line.getByRole('button', { name: 'Open' }).click();
  await expect(view.getByRole('status')).toContainText('Opened the tab');
  const myWindow = await view.evaluate(async () => (await chrome.tabs.getCurrent())?.windowId);
  expect(await urlsIn(myWindow as number)).toContain(page('/o-gone'));
  await view.close();
});

test('"Close tabs to the right", then Undo, restores the exact order, group and pinned state', async () => {
  const urls = [page('/u0'), page('/u1'), page('/u2'), page('/u3'), page('/u4'), page('/u5')];
  const w = await openWindow(urls);
  const tabs = await tabsIn(w);
  await group(w, [tabs[2]?.id as number, tabs[3]?.id as number], 'Mid', 'red');
  await activate(tabs[1]?.id as number);
  const before = await tabsIn(w);

  const closed = await run('close-right');
  expect(closed.summary).toBe('Closed 4 tabs');
  expect(await urlsIn(w)).toEqual([urls[0], urls[1]]);
  // A snapshot exists from just before the close.
  const [{ id: snapId }] = (await harness.request('snapshots.list', {})).snapshots;
  const snap = (await harness.request('snapshots.get', { id: snapId as string })).snapshot;
  expect(snap.windows.flatMap((x) => x.tabs.map((t) => t.url))).toEqual(
    expect.arrayContaining(urls.slice(2))
  );

  const undone = await harness.request('tabs.bulkUndo', { id: closed.undo?.id as string });
  expect(undone).toEqual({ summary: 'Restored 4 tabs', restored: 4 });
  const after = await tabsIn(w);
  expect(after.map((t) => t.url)).toEqual(before.map((t) => t.url));
  expect(after.map((t) => t.groupId === -1)).toEqual(before.map((t) => t.groupId === -1));
  expect(after[2]?.groupId).toBe(after[3]?.groupId);
  const groups = await harness.page.evaluate(
    async (id) => chrome.tabGroups.query({ windowId: id }),
    w
  );
  expect(groups.map((g) => [g.title, g.color])).toEqual([['Mid', 'red']]);
  // Single use.
  expect((await harness.request('tabs.bulkUndo', { id: closed.undo?.id as string })).restored).toBe(
    0
  );
});

test('"Close tabs from {site}" only takes the host site, and spares pinned tabs', async () => {
  const urls = [page('/s0'), page('/s1'), page('/other', true), page('/s2'), page('/s3')];
  const w = await openWindow(urls);
  const tabs = await tabsIn(w);
  await pin(tabs[3]?.id as number); // /s2 pinned: stays
  const host = (await tabsIn(w)).find((t) => t.url === urls[0]) as TabInfo;
  await activate(host.id);
  const listed = await harness.request('commands.list', { filter: 'close tabs from' });
  expect(listed.commands.map((c) => c.title)).toEqual([
    'Close tabs from 127.0.0.1',
    'Close tabs from 127.0.0.1 in all windows',
  ]);
  const r = await run('close-site');
  expect(r.summary).toBe('Closed 3 tabs · left open: 1 pinned');
  expect((await urlsIn(w)).sort()).toEqual([page('/other', true), urls[2] && page('/s2')].sort());
});

test('a bulk close above 10 tabs asks first; only the matching token closes', async () => {
  const urls = Array.from({ length: 13 }, (_, i) => page(`/big${i}`));
  const w = await openWindow(urls);
  await activate((await tabsIn(w))[0]?.id as number);
  const ask = await run('close-right');
  expect(ask.summary).toBe('Close 12 tabs? Enter to confirm');
  expect(await tabsIn(w)).toHaveLength(13);
  const done = await run('close-right', ask.confirm?.token);
  expect(done.summary).toBe('Closed 12 tabs');
  expect(await urlsIn(w)).toEqual([urls[0]]);
  // 12 come back unloaded, and every one keeps its URL: a tab discarded before its navigation
  // committed would come back blank (the bug this pins).
  const undone = await harness.request('tabs.bulkUndo', { id: done.undo?.id as string });
  expect(undone).toEqual({ summary: 'Restored 12 tabs', restored: 12 });
  const back = await tabsIn(w);
  expect(back.map((t) => t.url)).toEqual(urls);
  expect(back.map((t) => t.discarded)).toEqual(back.map((_, i) => i > 0));
  // Clicking one loads the page it was.
  await activate(back[7]?.id as number);
  await expect
    .poll(async () => (await tabsIn(w))[7], { message: 'the discarded tab loads its URL' })
    .toMatchObject({ url: urls[7], discarded: false });
});

test('Undo of a 12-tab close brings every URL back intact even when the tabs are still loading', async () => {
  const urls = [page('/uk0'), ...Array.from({ length: 12 }, (_, i) => page(`/uk${i + 1}?slow=1`))];
  const w = await openWindow(urls);
  await activate((await tabsIn(w))[0]?.id as number);
  const ask = await run('close-right');
  const done = await run('close-right', ask.confirm?.token);
  expect(done.summary).toBe('Closed 12 tabs');
  await harness.request('tabs.bulkUndo', { id: done.undo?.id as string });
  const back = await tabsIn(w);
  expect(back.map((t) => t.url)).toEqual(urls);
  expect(back.every((t) => t.url !== '' && t.url !== 'about:blank')).toBe(true);
  expect(back.slice(1).filter((t) => t.discarded).length).toBeGreaterThanOrEqual(11);
});

test('a second Undo says it is gone and changes nothing', async () => {
  const w = await openWindow([page('/d0'), page('/d1'), page('/d2')]);
  await activate((await tabsIn(w))[0]?.id as number);
  const closed = await run('close-right');
  const first = await harness.request('tabs.bulkUndo', { id: closed.undo?.id as string });
  expect(first.restored).toBe(2);
  const second = await harness.request('tabs.bulkUndo', { id: closed.undo?.id as string });
  expect(second.restored).toBe(0);
  expect(second.summary).toContain('no longer available');
  expect(second.summary).toContain('Snapshots');
  expect(await urlsIn(w)).toEqual([page('/d0'), page('/d1'), page('/d2')]);
});

test('Undo after the window was closed too opens the tabs in a new window, in order', async () => {
  const w1 = await openWindow([page('/wc-host'), page('/wc-keep', true)]); // stays open
  const w2 = await openWindow([page('/wc-b'), page('/wc-c')]); // all of it will close
  const host = (await tabsIn(w1)).find((t) => t.url === page('/wc-host')) as TabInfo;
  await activate(host.id);
  const closed = await run('close-site-all');
  expect(closed.summary).toBe('Closed 3 tabs');
  const windows = await harness.page.evaluate(async () =>
    (await chrome.windows.getAll()).map((x) => x.id)
  );
  expect(windows).not.toContain(w2);
  const undone = await harness.request('tabs.bulkUndo', { id: closed.undo?.id as string });
  expect(undone.restored).toBe(3);
  expect(await urlsIn(w1)).toEqual([page('/wc-host'), page('/wc-keep', true)]);
  const fresh = (await allTabs()).filter((t) => t.url === page('/wc-b'));
  expect(fresh).toHaveLength(1);
  expect(fresh[0]?.windowId).not.toBe(w2);
  expect(await urlsIn(fresh[0]?.windowId as number)).toEqual([page('/wc-b'), page('/wc-c')]);
});

test('a snapshot that cannot be written refuses the close: nothing closes, then the next one works', async () => {
  const w = await openWindow([page('/f0'), page('/f1'), page('/f2')]);
  await activate((await tabsIn(w))[0]?.id as number);
  await harness.failNextSnapshotWrite();
  const refused = await run('close-right');
  expect(refused.summary).toMatch(/^Nothing was closed: Tagged could not save a snapshot first/);
  expect(refused.undo).toBeUndefined();
  expect(await urlsIn(w)).toEqual([page('/f0'), page('/f1'), page('/f2')]);
  expect((await run('close-right')).summary).toBe('Closed 2 tabs');
});

test('tabs a snapshot cannot hold or a restore cannot reopen are left open and counted', async () => {
  const long = `${page('/long')}?pad=${'x'.repeat(9000)}`;
  const w = await openWindow([page('/n-host'), page('/n-gone'), long]);
  await activate((await tabsIn(w))[0]?.id as number);
  const r = await run('close-others');
  expect(r.summary).toBe("Closed 1 tab · left 1 tab open that can't be reopened");
  expect(await urlsIn(w)).toEqual([page('/n-host'), long]);
});

test('a collapsed group is restored collapsed, and a look-alike group is not', async () => {
  const urls = [page('/cg-a'), page('/cg-b'), page('/cg-c'), page('/cg-d'), page('/cg-e')];
  const w = await openWindow(urls);
  const tabs = await tabsIn(w);
  await group(w, [tabs[1]?.id as number, tabs[2]?.id as number], 'Twin', 'blue');
  await group(w, [tabs[3]?.id as number, tabs[4]?.id as number], 'Twin', 'blue');
  await activate(tabs[0]?.id as number);
  const groupIds = [...new Set((await tabsIn(w)).map((t) => t.groupId))].filter((g) => g !== -1);
  expect(groupIds).toHaveLength(2);
  await harness.page.evaluate(
    async (gid) => chrome.tabGroups.update(gid, { collapsed: true }),
    groupIds[1] as number // the SECOND twin collapses
  );
  await run('snapshot-now');
  const { snapshots } = await harness.request('snapshots.list', {});
  const { snapshot } = await harness.request('snapshots.get', { id: snapshots[0]?.id as string });
  const snapWindow = snapshot.windows.find((x) => x.tabs.some((t) => t.url === urls[0]));
  await harness.page.evaluate(async (id) => chrome.windows.remove(id), w);
  const restored = await harness.request('snapshots.restore', {
    id: snapshots[0]?.id as string,
    windowIds: [snapWindow?.windowId as number],
  });
  expect(restored.status).toBe('restored');
  const fresh = (await allTabs()).find((t) => t.url === urls[0])?.windowId as number;
  const after = await tabsIn(fresh);
  expect(after.map((t) => t.url)).toEqual(urls);
  const byId = new Map(
    (
      await harness.page.evaluate(async (id) => chrome.tabGroups.query({ windowId: id }), fresh)
    ).map((g) => [g.id, g.collapsed])
  );
  expect(byId.get(after[1]?.groupId as number)).toBe(false);
  expect(byId.get(after[3]?.groupId as number)).toBe(true);
});

test('restoring a snapshot of 51 tabs asks first and opens nothing until confirmed', async () => {
  test.setTimeout(120_000);
  const urls = Array.from({ length: 51 }, (_, i) => page(`/fifty${i}`));
  const w = await openWindow(urls);
  await run('snapshot-now');
  const { snapshots } = await harness.request('snapshots.list', {});
  const id = snapshots[0]?.id as string;
  const { snapshot } = await harness.request('snapshots.get', { id });
  const snapWindow = snapshot.windows.find((x) => x.tabs.some((t) => t.url === urls[0]));
  await harness.page.evaluate(async (wid) => chrome.windows.remove(wid), w);
  const before = (await allTabs()).length;
  const ask = await harness.request('snapshots.restore', {
    id,
    windowIds: [snapWindow?.windowId as number],
  });
  expect(ask).toMatchObject({ status: 'confirm', wouldOpen: 51 });
  expect((await allTabs()).length).toBe(before);
  const done = await harness.request('snapshots.restore', {
    id,
    windowIds: [snapWindow?.windowId as number],
    confirmed: true,
  });
  expect(done.status).toBe('restored');
  const fresh = (await allTabs()).find((t) => t.url === urls[0])?.windowId as number;
  expect(await urlsIn(fresh)).toEqual(urls);
});

test('"Sort tabs by site" with a pinned tab and a group: pinned first, the group stays a block', async () => {
  const urls = [
    page('/z-pinned', true), // pinned, stays first
    page('/m1', true), // localhost
    page('/g-first'), // 127.0.0.1, group start
    page('/g-second', true), // localhost, in the group
    page('/a-loose'), // 127.0.0.1
  ];
  const w = await openWindow(urls);
  const tabs = await tabsIn(w);
  await pin(tabs[0]?.id as number);
  await group(w, [tabs[2]?.id as number, tabs[3]?.id as number], 'Block', 'green');
  const result = await run('sort-by-site');
  expect(result.summary).toMatch(/^Sorted 5 tabs by site|Already sorted/);
  const sorted = await tabsIn(w);
  expect(sorted[0]).toMatchObject({ url: urls[0], pinned: true });
  // 127.0.0.1 sorts before localhost: the group (first tab 127.0.0.1) and /a-loose come first.
  expect(sorted.slice(1).map((t) => new URL(t.url).pathname)).toEqual([
    '/a-loose',
    '/g-first',
    '/g-second',
    '/m1',
  ]);
  expect(sorted[2]?.groupId).toBe(sorted[3]?.groupId);
  expect(sorted[2]?.groupId).not.toBe(-1);
  expect(sorted[1]?.groupId).toBe(-1);
  expect(sorted[4]?.groupId).toBe(-1);
  expect((await run('sort-by-site')).summary).toBe('Already sorted by site.');
});

test('"Restore last snapshot" asks first, then reopens what is closed', async () => {
  const w = await openWindow([page('/l-keep'), page('/l-gone1'), page('/l-gone2')]);
  await run('snapshot-now');
  const tabs = await tabsIn(w);
  await removeTabs([tabs[1]?.id as number, tabs[2]?.id as number]);
  const ask = await run('restore-last-snapshot');
  expect(ask.summary).toMatch(/^Restore 2 tabs from Today \d\d:\d\d\? Enter to confirm$/);
  expect(ask.confirm?.token).toBeTruthy();
  const done = await run('restore-last-snapshot', ask.confirm?.token);
  expect(done.summary).toMatch(/^Restored 2 tabs/);
  await expect
    .poll(async () => (await allTabs()).map((t) => t.url))
    .toEqual(expect.arrayContaining([page('/l-gone1'), page('/l-gone2')]));
});

test('opening #snapshots from the palette command focuses the Snapshots view', async () => {
  const r = await run('open-snapshots');
  expect(r.summary).toMatch(/Opened Tagged tab|Focused Tagged tab/);
  await expect
    .poll(async () => (await allTabs()).some((t) => t.url.endsWith('/tagged.html#snapshots')))
    .toBe(true);
});

test('a tab playing sound is left open by a bulk close', async () => {
  // Needs a browser with audio on, as the Shelf's audible test does.
  const run2 = await launchExtension(TAGGED_EXTENSION, '', {
    audio: true,
    noViewportEmulation: true,
  });
  try {
    const h = await openHarness(run2.context, run2.extensionId);
    const audibleUrl = `${site.origin}/audible-bulk`;
    const win = await h.page.evaluate(
      async (urls) => {
        const w = await chrome.windows.create({ url: urls[0], focused: true });
        for (const url of urls.slice(1))
          await chrome.tabs.create({ windowId: w.id, url, active: false });
        return w.id as number;
      },
      [`${site.origin}/bk-host`, audibleUrl, `${site.origin}/bk-plain`]
    );
    const tabsNow = () =>
      h.page.evaluate(
        async (id) =>
          (await chrome.tabs.query({ windowId: id })).map((t) => ({
            id: t.id as number,
            url: t.url || t.pendingUrl || '',
            audible: t.audible === true,
            status: t.status,
          })),
        win
      );
    await expect
      .poll(async () => (await tabsNow()).every((t) => t.status === 'complete'))
      .toBe(true);
    const pageObj = run2.context.pages().find((p) => p.url() === audibleUrl);
    await pageObj?.click('#play');
    const audible = await expect
      .poll(async () => (await tabsNow()).some((t) => t.audible), { timeout: 15_000 })
      .toBe(true)
      .then(
        () => true,
        () => false
      );
    test.skip(!audible && process.env.E2E_NO_AUDIO === '1', 'E2E_NO_AUDIO=1: no audio device');
    expect(
      audible,
      'Chromium never reported audible; set E2E_NO_AUDIO=1 on hosts without an audio device'
    ).toBe(true);
    const hostTab = (await tabsNow()).find((t) => t.url.endsWith('/bk-host')) as { id: number };
    await h.page.evaluate(async (id) => chrome.tabs.update(id, { active: true }), hostTab.id);
    const r = await h.request('commands.run', { id: 'close-others' as never });
    expect(r.summary).toBe('Closed 1 tab · left open: 1 playing sound');
    expect((await tabsNow()).map((t) => t.url)).toEqual([`${site.origin}/bk-host`, audibleUrl]);
  } finally {
    await run2.close();
  }
});
