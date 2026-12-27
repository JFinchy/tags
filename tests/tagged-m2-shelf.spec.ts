import type { BrowserContext, Page } from '@playwright/test';
import {
  expect,
  type Harness,
  launchExtension,
  makeProfileDir,
  openHarness,
  stopServiceWorker,
  waitForWorker,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION, test } from './support/tagged-fixtures';

/**
 * Tagged M2 acceptance: Shelf (reset proposal §7.8, M2 Shelf bullets). Real Chromium against the
 * `--mode e2e` build and a local server. Time is moved with the harness clock (`setNow`), so
 * "idle 24h01m" takes milliseconds. The worker's clock only moves what the sweep reads as "now":
 * tabs, bookmarks and the journal are real.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

let site: LocalSite;
test.beforeAll(async () => {
  site = await startLocalSite();
});
test.afterAll(async () => {
  await site.close();
});

/** Opens a page and puts the harness back in front, so the page is a background tab. */
async function openBackgroundPage(context: BrowserContext, harness: Harness, path: string) {
  const page = await context.newPage();
  await page.goto(`${site.origin}${path}`);
  await harness.page.bringToFront();
  return page;
}

function tabIdOf(harnessPage: Page, url: string): Promise<number> {
  return harnessPage.evaluate(async (u) => {
    const tab = (await chrome.tabs.query({})).find((t) => (t.url || t.pendingUrl) === u);
    if (tab?.id === undefined) throw new Error(`no open tab on ${u}`);
    return tab.id;
  }, url);
}

function tabExists(harnessPage: Page, url: string): Promise<boolean> {
  return harnessPage.evaluate(
    async (u) => (await chrome.tabs.query({})).some((t) => (t.url || t.pendingUrl) === u),
    url
  );
}

/**
 * Enables Shelf and gets the first sweep of the browser session (which closes nothing) out of the
 * way. Low power mode is pinned OFF first: it divides Shelf's idle times by 4 (§7.14), and these
 * tests assert the configured timings. The ×4 behaviour has its own tests (shelf-scale.test.ts).
 */
async function enableShelf(harness: Harness, patch: Record<string, unknown> = {}) {
  await harness.request('performance.set', { patch: { lowPower: { mode: 'off' } } });
  await harness.request('shelf.settings.set', { patch: { enabled: true, ...patch } });
  const grace = await harness.runShelfSweep();
  expect(grace.status).toBe('grace');
}

/**
 * Moves the worker clock to `T0 + offset` and records that the alarm has been sweeping every
 * interval up to then, so a big jump does not look like a laptop waking from sleep (that case has
 * its own test, which moves the clock with `jumpAt`, with no keep-alive).
 */
const clockAt = (harness: Harness, t0: number) => async (offsetMs: number) => {
  await harness.setNow(t0 + offsetMs);
  await harness.shelfKeepAlive();
};
const jumpAt = (harness: Harness, t0: number) => (offsetMs: number) =>
  harness.setNow(t0 + offsetMs);

async function shelfFolderPath(harnessPage: Page, folderId: string): Promise<string[]> {
  return harnessPage.evaluate(async (id) => {
    const path: string[] = [];
    let node = (await chrome.bookmarks.get(id))[0];
    while (node) {
      // The root folder's title is platform-specific ("Other Bookmarks" on macOS, "Other bookmarks"
      // on Linux), so identify it by type, as the app does (getOtherBookmarksId).
      const isOther =
        node.parentId === '0' &&
        ((node as { folderType?: string }).folderType === 'other' || node.id === '2');
      path.unshift(isOther ? '<other>' : node.title);
      if (!node.parentId || node.parentId === '0') break;
      node = (await chrome.bookmarks.get(node.parentId))[0];
    }
    return path;
  }, folderId);
}

test('an untagged tab idle 24h01m is shelved, bookmark first; a tagged tab idle 3 days is not', async ({
  context,
  harness,
}) => {
  const t0 = Date.now();
  const at = clockAt(harness, t0);
  await enableShelf(harness);

  const untagged = `${site.origin}/idle-untagged`;
  const tagged = `${site.origin}/idle-tagged`;
  await openBackgroundPage(context, harness, '/idle-untagged');
  await openBackgroundPage(context, harness, '/idle-tagged');
  expect(
    await harness.request('tags.tagPage', { url: tagged, title: 'Tagged page', tags: ['keep'] })
  ).toMatchObject({ tags: ['keep'] });

  // The sweep that first sees the tabs shelves nothing, however old the clock says it is.
  await at(0);
  expect(await harness.runShelfSweep()).toMatchObject({ status: 'ok', shelved: 0, due: 0 });

  // 23h59m: still not idle long enough.
  await at(24 * HOUR - MIN);
  expect(await harness.runShelfSweep()).toMatchObject({ shelved: 0, due: 0 });
  expect(await tabExists(harness.page, untagged)).toBe(true);

  const eventsBefore = (await harness.events()).length;
  await at(24 * HOUR + MIN);
  const result = await harness.runShelfSweep();
  expect(result).toMatchObject({ status: 'ok', shelved: 1, failed: 0 });
  await expect.poll(() => tabExists(harness.page, untagged)).toBe(false);

  // Bookmark before close, as Chrome reported it (§7.16 rule 1).
  const events = (await harness.events()).slice(eventsBefore);
  const created = events.findIndex((e) => e.ev === 'bookmarks.onCreated' && e.url === untagged);
  const removed = events.findIndex((e) => e.ev === 'tabs.onRemoved');
  const seen = JSON.stringify(events);
  expect(created, seen).toBeGreaterThanOrEqual(0);
  expect(removed, seen).toBeGreaterThanOrEqual(0);
  expect(created, `bookmark must precede the close: ${seen}`).toBeLessThan(removed);

  const state = await harness.shelfState();
  expect(state.shelfBookmarks.map((b) => b.url)).toEqual([untagged]);
  expect(await shelfFolderPath(harness.page, state.shelfFolderId as string)).toEqual([
    '<other>',
    'Tagged',
    'Shelf',
  ]);
  expect(state.log).toMatchObject([{ url: untagged, bookmarkId: state.shelfBookmarks[0]?.id }]);
  expect((await harness.dump()).journal).toEqual([]);

  // The tagged tab is 24h idle too, and survives; at 3 days it still does (tagged threshold 7d).
  expect(await tabExists(harness.page, tagged)).toBe(true);
  await at(3 * DAY);
  expect(await harness.runShelfSweep()).toMatchObject({ shelved: 0, due: 0 });
  expect(await tabExists(harness.page, tagged)).toBe(true);

  // Seven days and a minute later it goes, and keeps its tag.
  await at(7 * DAY + MIN);
  expect(await harness.runShelfSweep()).toMatchObject({ shelved: 1 });
  await expect.poll(() => tabExists(harness.page, tagged)).toBe(false);
  expect(
    await harness
      .request('palette.query', { input: '#keep' })
      .then((r) =>
        r.results
          .filter((x) => x.kind === 'archive')
          .map((x) => (x.kind === 'archive' ? x.page.url : ''))
      )
  ).toContain(tagged);
});

test('Shelf is off until it is turned on: a sweep closes nothing and schedules nothing', async ({
  context,
  harness,
}) => {
  // Low power comes on by itself on a busy computer and suspends the tab, which crashes a Chrome
  // whose page size is fixed (see `launchExtension`).
  await harness.request('performance.set', { patch: { lowPower: { mode: 'off' } } });
  const url = `${site.origin}/off-by-default`;
  await openBackgroundPage(context, harness, '/off-by-default');
  await harness.setNow(Date.now() + 30 * DAY);
  expect(await harness.runShelfSweep()).toEqual({ status: 'disabled' });
  expect(await tabExists(harness.page, url)).toBe(true);
  expect((await harness.shelfState()).alarm).toBeUndefined();
});

test('pinned tabs are never shelved, however idle', async ({ context, harness }) => {
  const t0 = Date.now();
  const at = clockAt(harness, t0);
  await enableShelf(harness);
  const url = `${site.origin}/pinned-tab`;
  await openBackgroundPage(context, harness, '/pinned-tab');
  const id = await tabIdOf(harness.page, url);
  await harness.page.evaluate((tabId) => chrome.tabs.update(tabId, { pinned: true }), id);
  await at(0);
  await harness.runShelfSweep();
  await at(40 * DAY);
  expect(await harness.runShelfSweep()).toMatchObject({ status: 'ok', shelved: 0, due: 0 });
  expect(await tabExists(harness.page, url)).toBe(true);
  expect((await harness.shelfState()).shelfBookmarks).toEqual([]);
});

test('audible tabs are never shelved (a real tab playing a tone)', async () => {
  const run = await launchExtension(TAGGED_EXTENSION, '', { audio: true });
  try {
    const harness = await openHarness(run.context, run.extensionId);
    const t0 = Date.now();
    const at = clockAt(harness, t0);
    await enableShelf(harness);
    const url = `${site.origin}/audible-tab`;
    const page = await run.context.newPage();
    await page.goto(url);
    await page.click('#play');
    const id = await tabIdOf(harness.page, url);
    // Headless Chromium reports `audible` only where the host has an audio device. Hosts without
    // one must opt out explicitly (E2E_NO_AUDIO=1); otherwise this fails, never silently skips.
    // (The exemption itself is also covered by the Vitest decide, sweep and shelveOneTab tests.)
    const audible = await expect
      .poll(
        () => harness.page.evaluate(async (t) => (await chrome.tabs.get(t)).audible === true, id),
        { timeout: 15_000 }
      )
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
    await harness.page.bringToFront();
    await at(0);
    await harness.runShelfSweep();
    await at(40 * DAY);
    expect(await harness.runShelfSweep()).toMatchObject({ status: 'ok', shelved: 0, due: 0 });
    expect(await tabExists(harness.page, url)).toBe(true);
  } finally {
    await run.close();
  }
});

test('the warning appears in palette.query exactly when the tab is within 2h of shelving', async ({
  context,
  harness,
}) => {
  const t0 = Date.now();
  const at = clockAt(harness, t0);
  await enableShelf(harness);
  const url = `${site.origin}/warn-me`;
  await openBackgroundPage(context, harness, '/warn-me');
  await at(0);
  await harness.runShelfSweep();

  const shelvesAtOf = async () => {
    const r = await harness.request('palette.query', { input: '' });
    const hit = r.results.find((x) => x.kind === 'tab' && x.tab.url === url);
    return hit?.kind === 'tab' ? hit.tab.shelvesAt : 'missing';
  };

  await at(21 * HOUR);
  expect(await shelvesAtOf()).toBeUndefined();
  // T minus 2h: the tab shelves at (idle baseline + 24h), so 22h after it was last seen.
  await at(22 * HOUR + MIN);
  const shelvesAt = await shelvesAtOf();
  expect(shelvesAt).toEqual(expect.any(Number));
  const now = (await harness.status()).now;
  expect(shelvesAt as number).toBeGreaterThan(now);
  expect((shelvesAt as number) - now).toBeLessThanOrEqual(2 * HOUR);

  const upcoming = (await harness.request('shelf.state', {})).upcoming;
  expect(upcoming).toMatchObject([{ url, shelvesAt }]);
  // The tab is still open: a warning is not a shelve.
  expect(await tabExists(harness.page, url)).toBe(true);
});

test('Undo restores the tab and removes the Shelf bookmark; undoing twice does nothing more', async ({
  context,
  harness,
}) => {
  const t0 = Date.now();
  const at = clockAt(harness, t0);
  await enableShelf(harness);
  const url = `${site.origin}/undo-me`;
  await openBackgroundPage(context, harness, '/undo-me');
  await at(0);
  await harness.runShelfSweep();
  await at(25 * HOUR);
  expect(await harness.runShelfSweep()).toMatchObject({ shelved: 1 });
  await expect.poll(() => tabExists(harness.page, url)).toBe(false);

  const [entry] = (await harness.shelfState()).log;
  const undone = await harness.request('shelf.undo', { id: entry?.id });
  expect(undone.result).toMatchObject({ status: 'undone', bookmark: 'removed' });
  await expect.poll(() => tabExists(harness.page, url)).toBe(true);
  const state = await harness.shelfState();
  expect(state.shelfBookmarks).toEqual([]);
  expect(state.log[0]?.undoneAt).toEqual(expect.any(Number));

  const again = await harness.request('shelf.undo', { id: entry?.id });
  expect(again.result).toEqual({ status: 'already-undone' });
  expect(
    await harness.page.evaluate(
      async (u) =>
        (await chrome.tabs.query({})).filter((t) => (t.url || t.pendingUrl) === u).length,
      url
    )
  ).toBe(1);

  // The restored tab is a fresh start, not an overdue one.
  await at(25 * HOUR + MIN);
  expect(await harness.runShelfSweep()).toMatchObject({ shelved: 0 });
});

test('a worker restart in the same browser session is not a browser start; the sweep still works', async ({
  context,
  harness,
}) => {
  const t0 = Date.now();
  const at = clockAt(harness, t0);
  await enableShelf(harness);
  const url = `${site.origin}/survives-restart`;
  await openBackgroundPage(context, harness, '/survives-restart');
  await at(0);
  await harness.runShelfSweep();
  const before = await harness.status();
  const alarmBefore = (await harness.shelfState()).alarm;
  expect(alarmBefore?.periodInMinutes).toBe(30);

  await stopServiceWorker(context, harness.page);
  await waitForWorker(harness);
  expect((await harness.status()).bootId).not.toBe(before.bootId);
  // The alarm outlived the worker and was not pushed back by the restart.
  expect((await harness.shelfState()).alarm?.scheduledTime).toBe(alarmBefore?.scheduledTime);

  // The clock lives in the worker: a restart returns it to real time, so move it again.
  await harness.setNow(t0 + 25 * HOUR);
  await harness.shelfKeepAlive();
  expect(await harness.runShelfSweep()).toMatchObject({ status: 'ok', shelved: 1 });
  await expect.poll(() => tabExists(harness.page, url)).toBe(false);
});

test('after a long sleep (a 3 day clock jump) the first sweep closes nothing and the second does', async ({
  context,
  harness,
}) => {
  const t0 = Date.now();
  const at = clockAt(harness, t0);
  const jump = jumpAt(harness, t0);
  await enableShelf(harness);
  const url = `${site.origin}/slept-through`;
  await openBackgroundPage(context, harness, '/slept-through');
  await at(0);
  await harness.runShelfSweep();

  await jump(3 * DAY);
  expect(await harness.runShelfSweep()).toMatchObject({ status: 'grace', reason: 'sleep' });
  expect(await tabExists(harness.page, url)).toBe(true);
  expect((await harness.shelfState()).shelfBookmarks).toEqual([]);

  await jump(3 * DAY + 30 * MIN);
  expect(await harness.runShelfSweep()).toMatchObject({ status: 'ok', shelved: 1 });
  await expect.poll(() => tabExists(harness.page, url)).toBe(false);
});

test('changing the interval reschedules the alarm; turning Shelf off clears it', async ({
  harness,
}) => {
  await harness.request('shelf.settings.set', { patch: { enabled: true } });
  await expect.poll(async () => (await harness.shelfState()).alarm?.periodInMinutes).toBe(30);
  await harness.request('shelf.settings.set', { patch: { sweepIntervalMin: 60 } });
  await expect.poll(async () => (await harness.shelfState()).alarm?.periodInMinutes).toBe(60);
  await harness.request('shelf.settings.set', { patch: { enabled: false } });
  await expect.poll(async () => (await harness.shelfState()).alarm).toBeUndefined();
  // Anything outside the listed choices is refused and changes nothing.
  await expect(
    harness.request('shelf.settings.set', { patch: { sweepIntervalMin: 1 } })
  ).rejects.toThrow(/bad-request/);
});

test('after a browser restart the first sweep closes nothing and the second does', async () => {
  const profile = makeProfileDir();
  const url = `${site.origin}/after-browser-restart`;
  const t0 = Date.now();
  try {
    const run1 = await launchExtension(TAGGED_EXTENSION, profile.dir);
    let session1: string;
    try {
      const harness1 = await openHarness(run1.context, run1.extensionId);
      await enableShelf(harness1);
      const page = await run1.context.newPage();
      await page.goto(url);
      await harness1.page.bringToFront();
      await harness1.setNow(t0);
      await harness1.runShelfSweep();
      session1 = (await harness1.shelfState()).sessionId;
    } finally {
      await run1.close();
    }

    const run2 = await launchExtension(TAGGED_EXTENSION, profile.dir, { relaunch: true });
    try {
      const harness2 = await openHarness(run2.context, run2.extensionId);
      expect((await harness2.shelfState()).sessionId).not.toBe(session1);
      // Settings are synced storage: Shelf is still on after the restart.
      expect((await harness2.shelfState()).settings.enabled).toBe(true);
      const page = await run2.context.newPage();
      await page.goto(url);
      await harness2.page.bringToFront();

      await harness2.setNow(t0 + 25 * HOUR);
      await harness2.shelfKeepAlive();
      expect(await harness2.runShelfSweep()).toMatchObject({ status: 'grace' });
      expect(await tabExists(harness2.page, url)).toBe(true);
      expect((await harness2.shelfState()).shelfBookmarks).toEqual([]);

      // Idle time carried over by URL, so the second sweep may shelve it.
      expect(await harness2.runShelfSweep()).toMatchObject({ status: 'ok', shelved: 1 });
      await expect.poll(() => tabExists(harness2.page, url)).toBe(false);
    } finally {
      await run2.close();
    }
  } finally {
    profile.remove();
  }
});

test('a fresh install opens the setup, whose Shelf step leaves it off until accepted', async ({
  context,
  extensionId,
  harness,
}) => {
  const setupUrl = `chrome-extension://${extensionId}/tagged.html#setup`;
  await expect
    .poll(
      () =>
        harness.page.evaluate(async () =>
          (await chrome.tabs.query({})).map((t) => t.url || t.pendingUrl)
        ),
      {
        message: 'the install handler never opened the setup',
      }
    )
    .toContain(setupUrl);
  const setup = context.pages().find((p) => p.url() === setupUrl) as Page;
  await expect(setup.getByTestId('setup-view')).toBeVisible();
  for (let step = 1; step < 6; step += 1) {
    await setup.getByRole('button', { name: 'Next' }).click();
    await expect(setup.getByTestId('setup-view')).toContainText(`step ${step + 1} of 6`);
  }
  expect((await harness.shelfState()).settings.enabled).toBe(false);
  await setup.getByRole('button', { name: 'Turn on Shelf' }).click();
  await expect.poll(async () => (await harness.shelfState()).settings.enabled).toBe(true);
  await expect(setup.getByTestId('setup-summary')).toContainText('On.');
  await expect(setup.getByRole('tab', { name: 'Shelf' })).toBeVisible();
});

test('the Shelf view shows status, upcoming and recently shelved, and Undo works from it', async ({
  context,
  extensionId,
  harness,
}) => {
  const t0 = Date.now();
  const at = clockAt(harness, t0);
  await enableShelf(harness);
  const url = `${site.origin}/view-me`;
  await openBackgroundPage(context, harness, '/view-me');
  await at(0);
  await harness.runShelfSweep();

  const view = await context.newPage();
  await view.goto(`chrome-extension://${extensionId}/tagged.html#shelf`);
  await expect(view.getByTestId('shelf-status')).toContainText('Shelf on · next sweep in');
  await at(23 * HOUR);
  await view.getByRole('button', { name: 'Shelf now' }).click();
  await expect(view.getByRole('list', { name: 'Upcoming' })).toContainText('Page /view-me');
  await expect(view.getByRole('list', { name: 'Upcoming' })).toContainText(/shelves in (1h|60m)/);

  await at(25 * HOUR);
  await view.getByRole('button', { name: 'Shelf now' }).click();
  await expect(view.getByRole('status')).toContainText('Shelved 1');
  await expect(view.getByRole('list', { name: 'Recently shelved' })).toContainText('Page /view-me');
  await expect.poll(() => tabExists(harness.page, url)).toBe(false);

  await view.getByRole('button', { name: 'Undo Page /view-me' }).click();
  await expect(view.getByRole('status')).toContainText('Restored');
  await expect.poll(() => tabExists(harness.page, url)).toBe(true);
});

test('Upcoming rows: Shelve now closes just that tab; Tag to keep tags it and moves its deadline out', async ({
  context,
  extensionId,
  harness,
}) => {
  const t0 = Date.now();
  const at = clockAt(harness, t0);
  await enableShelf(harness);
  const gone = `${site.origin}/row-shelve`;
  const kept = `${site.origin}/row-tag`;
  await openBackgroundPage(context, harness, '/row-shelve');
  await openBackgroundPage(context, harness, '/row-tag');
  await at(0);
  await harness.runShelfSweep();
  await at(23 * HOUR);

  const view = await context.newPage();
  await view.goto(`chrome-extension://${extensionId}/tagged.html#shelf`);
  const upcoming = view.getByRole('list', { name: 'Upcoming' });
  await expect(upcoming).toContainText('Page /row-shelve');
  await expect(upcoming).toContainText('Page /row-tag');

  await view.getByRole('button', { name: 'Shelve now Page /row-shelve' }).click();
  await expect(view.getByRole('status')).toContainText('Shelved');
  await expect.poll(() => tabExists(harness.page, gone)).toBe(false);
  expect(await tabExists(harness.page, kept)).toBe(true);
  expect((await harness.shelfState()).shelfBookmarks.map((b) => b.url)).toEqual([gone]);

  await view.getByRole('button', { name: 'Tag to keep Page /row-tag' }).click();
  const dialog = view.getByRole('dialog', { name: 'Add tags' });
  await dialog.locator('input').fill('keepme');
  await dialog.locator('input').press('Enter');
  await expect(view.getByRole('status')).toContainText('Tagged');
  // Tagged pages wait 7 days: the row leaves Upcoming and the tab stays open past 24h.
  await expect(upcoming).not.toContainText('Page /row-tag');
  await at(25 * HOUR);
  expect(await harness.runShelfSweep()).toMatchObject({ status: 'ok', shelved: 0 });
  expect(await tabExists(harness.page, kept)).toBe(true);
});
