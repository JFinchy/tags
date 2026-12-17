import type { BrowserContext, Page } from '@playwright/test';
import {
  expect,
  type Harness,
  launchExtension,
  makeProfileDir,
  openHarness,
  stopServiceWorker,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION, test } from './support/tagged-fixtures';

/**
 * Tagged smoke e2e (reset proposal §7.8 M0 definition of done, and §7.16 rules 1, 4, 6). Real
 * Chromium, the `--mode e2e` build, pages from a local server, every app action through
 * `harness.html`. Playwright can't press browser-level shortcuts, so `runCommand` calls the same
 * handler the `chrome.commands.onCommand` listener does.
 */

let site: LocalSite;
test.beforeAll(async () => {
  site = await startLocalSite();
});
test.afterAll(async () => {
  await site.close();
});

/** Opens a page and makes it the active tab (so `stash-tab` targets it). */
async function openPage(context: BrowserContext, path: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${site.origin}${path}`);
  await page.bringToFront();
  return page;
}

type Bookmark = { id: string; title: string; url?: string };

/** Children of Other bookmarks › Tagged, read from the real bookmarks tree; undefined if there's no folder. */
async function taggedFolder(
  harnessPage: Page
): Promise<{ id: string; children: Bookmark[] } | undefined> {
  return harnessPage.evaluate(async () => {
    const roots = await chrome.bookmarks.getChildren('0');
    const other = roots.find((n) => n.folderType === 'other');
    if (!other) throw new Error('no Other bookmarks folder');
    const folder = (await chrome.bookmarks.getChildren(other.id)).find(
      (n) => !n.url && n.title === 'Tagged'
    );
    if (!folder) return undefined;
    const children = await chrome.bookmarks.getChildren(folder.id);
    return {
      id: folder.id,
      children: children.map((c) => ({ id: c.id, title: c.title, url: c.url })),
    };
  });
}

test('the extension loads and its worker has registered onCommand and onMessage listeners', async ({
  background,
  harness,
}) => {
  await expect
    .poll(() =>
      background.evaluate(
        () => chrome.commands.onCommand.hasListeners() && chrome.runtime.onMessage.hasListeners()
      )
    )
    .toBe(true);
  const status = await harness.status();
  expect(status).toMatchObject({ hasCommandListener: true, hasMessageListener: true });
});

test('open-palette reports real Chrome fallbacks when the harness cannot grant activeTab', async ({
  context,
  harness,
}) => {
  // A runtime message is not a browser-level command/action invocation. Chrome therefore rejects
  // scripting on this normal page; action.openPopup is the honest, working fallback.
  const page = await openPage(context, '/palette-fallback');
  expect(await harness.runCommand('open-palette')).toEqual({
    status: 'popup-opened',
    reason: 'injection-failed',
  });
  expect(page.frames().filter((frame) => frame.url().includes('/popover.html'))).toEqual([]);
  await page.close();

  const unsupported = await context.newPage();
  await unsupported.goto('chrome://extensions');
  await unsupported.bringToFront();
  const replyKey = 'tagged.e2e.toolbarPopupReply';
  await harness.page.evaluate((k) => chrome.storage.session.remove(k), replyKey);
  expect(await harness.runCommand('open-palette')).toEqual({
    status: 'popup-opened',
    reason: 'unsupported-page',
  });
  await expect
    .poll(
      () => harness.page.evaluate(async (k) => (await chrome.storage.session.get(k))[k], replyKey),
      { message: 'fallback openPopup did not record a clean toolbarPopupReply' }
    )
    .toEqual({ ok: true, value: [] });
  await unsupported.close();

  const prevA = await openPage(context, '/prev-smoke-a');
  const prevB = await openPage(context, '/prev-smoke-b');
  await prevA.bringToFront();
  await prevB.bringToFront();
  const prevIdA = await tabIdOf(harness.page, `${site.origin}/prev-smoke-a`);
  expect(await harness.runCommand('previous-tab')).toMatchObject({
    status: 'jumped',
    tabId: prevIdA,
  });
  await prevA.close();
  await prevB.close();

  expect(await harness.runCommand('no-such-command')).toEqual({
    status: 'unknown-command',
    command: 'no-such-command',
  });
});

test('stash-tab bookmarks the tab under Other bookmarks > Tagged, then closes it, leaving no journal row', async ({
  context,
  harness,
}) => {
  const page = await openPage(context, '/stash-me');
  const closed = page.waitForEvent('close');

  const outcome = await harness.runCommand('stash-tab');
  expect(outcome).toMatchObject({ status: 'stashed', summary: 'Stashed 1' });
  await closed;

  // Order, observed in real Chrome: the bookmark exists before the tab is removed (§7.16 rule 1).
  const events = await harness.events();
  const created = events.findIndex(
    (e) => e.ev === 'bookmarks.onCreated' && e.url === `${site.origin}/stash-me`
  );
  const removed = events.findIndex((e) => e.ev === 'tabs.onRemoved');
  // Compare positions in the observed sequence (both listeners push in delivery order); the
  // timestamps are only there to read in a failure message.
  const seen = JSON.stringify(events);
  expect(created, seen).toBeGreaterThanOrEqual(0);
  expect(removed, seen).toBeGreaterThanOrEqual(0);
  expect(created, `the bookmark must be created before the tab is removed: ${seen}`).toBeLessThan(
    removed
  );

  const folder = await taggedFolder(harness.page);
  expect(folder?.children.map((c) => ({ title: c.title, url: c.url }))).toEqual([
    { title: 'Page /stash-me', url: `${site.origin}/stash-me` },
  ]);
  const dump = await harness.dump();
  expect(dump.journal).toEqual([]);
  expect(dump.bookmarks.map((b) => b.url)).toEqual([`${site.origin}/stash-me`]);
});

test('the worker restarts mid-session: session id survives, listeners re-register, stash still works', async ({
  context,
  harness,
}) => {
  const first = await openPage(context, '/before-restart');
  const firstClosed = first.waitForEvent('close');
  await harness.runCommand('stash-tab');
  await firstClosed;
  const before = await harness.status();
  const sessionBefore = (await harness.dump()).sessionId;

  await stopServiceWorker(context, harness.page);

  // The next message wakes a fresh worker. A new bootId proves the worker really restarted, and
  // the listener flags are read inside that new life.
  const after = await harness.status();
  expect(after.bootId).not.toBe(before.bootId);
  expect(after).toMatchObject({ hasCommandListener: true, hasMessageListener: true });
  expect((await harness.dump()).sessionId).toBe(sessionBefore);

  const second = await openPage(context, '/after-restart');
  const secondClosed = second.waitForEvent('close');
  expect(await harness.runCommand('stash-tab')).toMatchObject({ status: 'stashed' });
  await secondClosed;
  const dump = await harness.dump();
  expect(dump.sessionId).toBe(sessionBefore);
  expect(dump.bookmarks.map((b) => b.title)).toEqual([
    'Page /before-restart',
    'Page /after-restart',
  ]);
  expect(dump.journal).toEqual([]);
});

test('only harness.html may send test messages: another extension page is rejected', async ({
  context,
  extensionId,
  harness,
}) => {
  const other = await context.newPage();
  await other.goto(`chrome-extension://${extensionId}/popup.html`);
  const response = await other.evaluate(() =>
    chrome.runtime.sendMessage({ type: 'tagged-test', op: 'dump' })
  );
  expect(response).toEqual({ ok: false, error: 'rejected' });
  // Same for a state-changing op, and nothing happened.
  const mutate = await other.evaluate(() =>
    chrome.runtime.sendMessage({ type: 'tagged-test', op: 'setNow', ms: 1 })
  );
  expect(mutate).toEqual({ ok: false, error: 'rejected' });
  // The harness itself is still accepted, and its clock is real time, not 1.
  expect((await harness.status()).now).toBeGreaterThan(1_000_000_000_000);
});

test('a browser restart changes the session id, and an old-session row never closes a matching tab', async () => {
  const profile = makeProfileDir();
  const url = `${site.origin}/survivor`;
  try {
    const run1 = await launchExtension(TAGGED_EXTENSION, profile.dir);
    let oldTabId: number;
    let dump1: Awaited<ReturnType<Harness['dump']>>;
    try {
      const harness1 = await openHarness(run1.context, run1.extensionId);
      const page1 = await run1.context.newPage();
      await page1.goto(url);
      oldTabId = await tabIdOf(harness1.page, url);
      // As if the worker died after the bookmark but before the close: a verified bookmark and a
      // journal row for this tab, stamped with this session.
      await harness1.seed({
        bookmarks: [{ title: 'Page /survivor', url }],
        journal: [{ tabId: oldTabId, url, title: 'Page /survivor', bookmark: 0 }],
      });
      dump1 = await harness1.dump();
      expect(dump1.journal.map((r) => r.sessionId)).toEqual([dump1.sessionId]);
    } finally {
      await run1.close();
    }

    const run2 = await launchExtension(TAGGED_EXTENSION, profile.dir, { relaunch: true });
    try {
      const harness2 = await openHarness(run2.context, run2.extensionId);
      const dump2 = await harness2.dump();
      expect(dump2.sessionId).not.toBe(dump1.sessionId);
      // The bookmark made before the restart survived the restart.
      expect(dump2.bookmarks.map((b) => b.url)).toEqual([url]);

      // The worker replays at start, so the old row is already settled; nothing was closed for it
      // (there was no matching tab yet). Now the worst case: a live tab on the same URL, with its
      // id in a row stamped with the OLD session, and the row old-session-fresh in every other way.
      const page2 = await run2.context.newPage();
      await page2.goto(url);
      const liveId = await tabIdOf(harness2.page, url);
      await harness2.page.bringToFront();
      await harness2.seed({
        journal: [
          {
            tabId: liveId,
            url,
            title: 'Page /survivor',
            sessionId: dump1.sessionId,
            bookmarkId: dump2.bookmarks[0]?.id,
            status: 'bookmarked',
          },
        ],
      });
      expect((await harness2.dump()).journal).toHaveLength(1);

      const replay = await harness2.replay();
      expect(replay).toMatchObject({ retried: 0, completedUnproven: 1 });
      expect(page2.isClosed()).toBe(false);
      expect(await tabIdOf(harness2.page, url)).toBe(liveId);
      expect((await harness2.dump()).journal).toEqual([]);
    } finally {
      await run2.close();
    }
  } finally {
    profile.remove();
  }
});

/** Id of the open tab on `url`, read inside the extension. */
async function tabIdOf(harnessPage: Page, url: string): Promise<number> {
  return harnessPage.evaluate(async (u) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === u);
    if (tab?.id === undefined) throw new Error(`no open tab on ${u}`);
    return tab.id;
  }, url);
}

test('when the user deletes the Tagged folder it is recreated with its pages, and the next stash uses it', async ({
  context,
  harness,
}) => {
  const first = await openPage(context, '/one');
  const firstClosed = first.waitForEvent('close');
  await harness.runCommand('stash-tab');
  await firstClosed;
  const folder = await taggedFolder(harness.page);
  expect(folder?.children).toHaveLength(1);

  await harness.page.evaluate((id) => chrome.bookmarks.removeTree(id), folder?.id as string);
  // Rule 6: the bookmark observer notices and repairs it, with the page that was in it.
  await expect
    .poll(async () => (await taggedFolder(harness.page))?.children.map((c) => c.url))
    .toEqual([`${site.origin}/one`]);
  const repaired = await taggedFolder(harness.page);
  expect(repaired?.id).not.toBe(folder?.id);
  expect((await harness.dump()).folderId).toBe(repaired?.id);

  const second = await openPage(context, '/two');
  const secondClosed = second.waitForEvent('close');
  expect(await harness.runCommand('stash-tab')).toMatchObject({ status: 'stashed' });
  await secondClosed;
  const again = await taggedFolder(harness.page);
  expect(again?.id).toBe(repaired?.id);
  expect(again?.children.map((c) => c.url)).toEqual([`${site.origin}/one`, `${site.origin}/two`]);
});

test('stashing chrome://extensions leaves the tab open and counts it unsupported', async ({
  context,
  harness,
}) => {
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  await page.bringToFront();

  const outcome = await harness.runCommand('stash-tab');
  expect(outcome).toMatchObject({
    status: 'stashed',
    result: { stashed: 0, skippedUnsupported: 1 },
  });
  expect(page.isClosed()).toBe(false);
  expect(await taggedFolder(harness.page)).toBeUndefined();
  expect((await harness.dump()).journal).toEqual([]);
});

// ---- the typed runtime API (palette.query, tags.tagPage, tags.suggest) over real runtime.onMessage ----

type Reply = { ok: boolean; value?: unknown; error?: string };
type PaletteResult = {
  kind: 'tab' | 'archive' | 'workspace';
  key: string;
  tab?: { url: string; favIconUrl?: string };
  page?: { url: string };
  archived?: boolean;
  tagNames?: string[];
};

/** Sends a Tagged API message from inside `where` (a page or a frame of the extension). */
function send(where: { evaluate: Page['evaluate'] }, op: string, args: unknown): Promise<Reply> {
  return where.evaluate(
    ([o, a]) => chrome.runtime.sendMessage({ type: 'tagged', op: o, args: a }),
    [op, args] as const
  ) as Promise<Reply>;
}

test('tag an open tab, then find it through palette.query, tags.suggest and MRU order', async ({
  context,
  harness,
}) => {
  const a = await openPage(context, '/router-a');
  const b = await openPage(context, '/router-b');
  const urlA = `${site.origin}/router-a`;

  const tagged = await send(harness.page, 'tags.tagPage', {
    url: urlA,
    title: 'Page /router-a',
    tags: ['E2E-Tag'],
  });
  expect(tagged).toMatchObject({ ok: true, value: { tags: ['E2E-Tag'] } });

  const suggest = await send(harness.page, 'tags.suggest', { prefix: 'e2e' });
  expect(suggest).toMatchObject({ ok: true, value: [{ name: 'E2E-Tag', count: 1 }] });

  // A chip filters to the tagged tab, marked archived and carrying its tags.
  const byTag = await send(harness.page, 'palette.query', { input: '', chips: ['#e2e-tag'] });
  const tagResults = (byTag.value as { results: PaletteResult[] }).results;
  expect(tagResults).toHaveLength(1);
  expect(tagResults[0]).toMatchObject({ kind: 'tab', archived: true, tagNames: ['E2E-Tag'] });
  expect(tagResults[0]?.tab?.url).toBe(urlA);

  // Typing the same thing (a trailing exact tag is an include, not a prefix) agrees.
  const typed = await send(harness.page, 'palette.query', { input: '#e2e-tag' });
  expect((typed.value as { results: PaletteResult[] }).results).toHaveLength(1);

  // Exclusion removes it; b stays.
  const excluded = await send(harness.page, 'palette.query', { input: 'router -#e2e-tag ' });
  const exUrls = (excluded.value as { results: PaletteResult[] }).results.map((r) => r.tab?.url);
  expect(exUrls).toEqual([`${site.origin}/router-b`]);

  // Open tabs come back in MRU order: b (most recent, in front), then a.
  const all = await send(harness.page, 'palette.query', { input: 'router ' });
  const order = (all.value as { results: PaletteResult[] }).results.map((r) => r.tab?.url);
  expect(order).toEqual([`${site.origin}/router-b`, urlA]);

  // Close the tagged tab: the page is still found, now from the archive.
  await a.close();
  await expect
    .poll(async () => {
      const r = await send(harness.page, 'palette.query', { input: '#e2e-tag ' });
      return (r.value as { results: PaletteResult[] }).results.map((x) => x.kind);
    })
    .toEqual(['archive']);
  await b.close();
});

test('a router request from the actual toolbar popup succeeds', async ({ harness }) => {
  // This is Chrome's action popup, not popup.html opened in a tab. Chrome gives this surface no
  // sender.frameId and no sender.tab, so a fixture that invents either one does not cover it.
  // The e2e-only popup self-probe records its own reply; Playwright cannot obtain this Page.
  const key = 'tagged.e2e.toolbarPopupReply';
  const readReply = () =>
    harness.page.evaluate(async (k) => (await chrome.storage.session.get(k))[k], key);
  await harness.page.evaluate((k) => chrome.storage.session.remove(k), key);
  await harness.page.evaluate(() => chrome.action.openPopup());
  await expect
    .poll(readReply, { message: 'the actual toolbar popup did not record its router reply' })
    .toEqual({ ok: true, value: [] });
});

test('the API enforces sender shapes and rejects a bare popover without a capability', async ({
  context,
  extensionId,
  harness,
}) => {
  const base = `chrome-extension://${extensionId}`;
  const call = (where: { evaluate: Page['evaluate'] }) =>
    send(where, 'tags.suggest', { prefix: '' });

  // popup.html opened by hand in a tab carries a tab: a real popup never does.
  const popup = await context.newPage();
  await popup.goto(`${base}/popup.html`);
  expect(await call(popup)).toEqual({ ok: false, error: 'rejected' });

  // popover.html as a top-level page is not a child frame.
  const popover = await context.newPage();
  await popover.goto(`${base}/popover.html`);
  expect(await call(popover)).toEqual({ ok: false, error: 'rejected' });

  // A mutation from a rejected sender changes nothing.
  expect(
    await send(popup, 'tags.tagPage', { url: 'https://evil.example/', tags: ['pwned'] })
  ).toEqual({ ok: false, error: 'rejected' });
  const check = await send(harness.page, 'tags.suggest', { prefix: 'pwned' });
  expect(check).toMatchObject({ ok: true, value: [] });

  // The full tab is a real allowed shape. A bare web-accessible popover in a child frame is not:
  // only open-palette's per-tab capability URL may authorize it. The harness cannot manufacture
  // activeTab for a normal page, so the valid injected shape remains a manual real-command check.
  const app = await context.newPage();
  await app.goto(`${base}/tagged.html`);
  expect(await call(app)).toMatchObject({ ok: true });

  await harness.page.evaluate(
    (src) =>
      new Promise<void>((resolve) => {
        const frame = document.createElement('iframe');
        frame.id = 'popover-probe';
        frame.src = src;
        frame.onload = () => resolve();
        document.body.appendChild(frame);
      }),
    `${base}/popover.html`
  );
  const frame = harness.page.frames().find((f) => f.url().endsWith('/popover.html'));
  expect(frame, 'the popover iframe loaded').toBeDefined();
  expect(await call(frame as NonNullable<typeof frame>)).toEqual({
    ok: false,
    error: 'rejected',
  });
  await harness.page.evaluate(() => document.getElementById('popover-probe')?.remove());
  for (const p of [popup, popover, app]) await p.close();
});

test('an unknown op from a trusted sender is reported, and the test hooks still answer', async ({
  harness,
}) => {
  // The harness may use both listeners at once.
  expect((await harness.status()).hasMessageListener).toBe(true);
  expect(await send(harness.page, 'nope', {})).toEqual({ ok: false, error: 'unknown-op' });
});

test('tagged.html renders real open tabs without looping and preserves favIconUrl', async ({
  context,
  extensionId,
  harness,
}) => {
  const page = await openPage(context, '/ui-smoke');
  const expectedFavIcon = `${site.origin}/favicon.ico`;

  await expect
    .poll(async () => {
      const r = await send(harness.page, 'palette.query', { input: 'ui-smoke' });
      const items = (r.value as { results: PaletteResult[] } | undefined)?.results ?? [];
      return items.find((item) => item.tab?.url === `${site.origin}/ui-smoke`)?.tab?.favIconUrl;
    })
    .toBe(expectedFavIcon);

  const app = await context.newPage();
  await app.setViewportSize({ width: 1280, height: 720 });
  await app.goto(`chrome-extension://${extensionId}/tagged.html`);
  const input = app.getByRole('combobox');
  await expect(input).toHaveAttribute('aria-busy', 'false');
  const rows = app.locator('[cmdk-item]');
  await expect(rows).not.toHaveCount(0);
  await expect(app.getByText('Page /ui-smoke')).toBeVisible();
  await expect(app.locator(`img.tagged-favicon[src="${expectedFavIcon}"]`)).toBeVisible();

  const layout = await app.evaluate(() => {
    const root = document.getElementById('root')?.getBoundingClientRect();
    const palette = document.querySelector('.tagged-palette')?.getBoundingClientRect();
    return {
      rootWidth: root?.width ?? 0,
      paletteWidth: palette?.width ?? 0,
      paletteLeft: palette?.left ?? -1,
      paletteRight: palette?.right ?? 9999,
    };
  });
  expect(layout.rootWidth).toBeGreaterThan(1000);
  expect(layout.paletteWidth).toBeGreaterThan(500);
  expect(layout.paletteLeft).toBeGreaterThanOrEqual(0);
  expect(layout.paletteRight).toBeLessThanOrEqual(1280);

  await input.focus();
  await app.keyboard.type('#demo');
  await app.keyboard.press('Space');
  const flipChip = app.getByRole('button', { name: 'Flip #demo' });
  await expect(flipChip).toBeVisible();
  await flipChip.focus();
  await app.keyboard.press('Enter');
  await expect(app.getByRole('button', { name: 'Flip -#demo' })).toBeVisible();
  await app.getByRole('button', { name: 'Remove -#demo' }).click();
  await expect(input).toHaveAttribute('aria-busy', 'false');
  await expect(rows).not.toHaveCount(0);

  await input.focus();
  await app.keyboard.press('Shift+ArrowDown');
  const clearBtn = app.getByRole('button', { name: 'Clear' });
  await expect(clearBtn).toBeVisible();
  await clearBtn.focus();
  await app.keyboard.press('Enter');
  await expect(app.getByRole('toolbar')).toHaveCount(0);

  await app.close();
  await page.close();
});

test('capability-authorized popover.html iframe renders with tagged theme and rejects wrong tokens', async ({
  extensionId,
  harness,
}) => {
  const base = `chrome-extension://${extensionId}`;
  const { tabId, validToken, wrongToken, capKey } = await harness.page.evaluate(async () => {
    const tab = await chrome.tabs.getCurrent();
    if (tab?.id === undefined) throw new Error('harness page has no tab id');
    const makeToken = () => {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      return btoa(String.fromCharCode(...bytes))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '');
    };
    const token = makeToken();
    const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
    );
    const hash = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
    const key = `tagged.popoverCap.v1.${tab.id}`;
    await chrome.storage.session.set({ [key]: { hash, mode: 'palette' } });
    return { tabId: tab.id, validToken: token, wrongToken: makeToken(), capKey: key };
  });

  expect(tabId).toBeGreaterThan(0);
  await harness.page.setViewportSize({ width: 1280, height: 720 });
  try {
    await harness.page.evaluate(
      (src) =>
        new Promise<void>((resolve) => {
          const frame = document.createElement('iframe');
          frame.id = 'authorized-popover';
          frame.style.cssText =
            'position:fixed;inset:0;width:100vw;height:100vh;border:0;display:block;';
          frame.src = src;
          frame.onload = () => resolve();
          document.body.appendChild(frame);
        }),
      `${base}/popover.html?capability=${validToken}&mode=palette`
    );
    const authFrame = harness.page
      .frames()
      .find((f) => f.url().includes(`capability=${validToken}`));
    expect(authFrame, 'authorized popover frame loaded').toBeDefined();
    if (!authFrame) throw new Error('authorized popover frame missing');
    expect(await authFrame.locator('html').getAttribute('data-theme')).toBe('tagged');
    await expect(authFrame.getByRole('combobox')).toHaveAttribute('aria-busy', 'false');
    await expect(authFrame.locator('[cmdk-item]')).not.toHaveCount(0);

    const popoverLayout = await authFrame.evaluate(() => {
      const root = document.getElementById('root')?.getBoundingClientRect();
      const palette = document.querySelector('.tagged-palette')?.getBoundingClientRect();
      return {
        rootWidth: root?.width ?? 0,
        paletteWidth: palette?.width ?? 0,
        paletteLeft: palette?.left ?? -1,
        paletteRight: palette?.right ?? 9999,
      };
    });
    expect(popoverLayout.rootWidth).toBeGreaterThanOrEqual(1200);
    expect(popoverLayout.paletteWidth).toBeGreaterThan(500);
    expect(popoverLayout.paletteLeft).toBeGreaterThanOrEqual(0);
    expect(popoverLayout.paletteRight).toBeLessThanOrEqual(1280);

    await harness.page.evaluate(
      (src) =>
        new Promise<void>((resolve) => {
          const frame = document.createElement('iframe');
          frame.id = 'wrong-token-popover';
          frame.src = src;
          frame.onload = () => resolve();
          document.body.appendChild(frame);
        }),
      `${base}/popover.html?capability=${wrongToken}&mode=palette`
    );
    const wrongFrame = harness.page
      .frames()
      .find((f) => f.url().includes(`capability=${wrongToken}`));
    expect(wrongFrame, 'wrong-token popover frame loaded').toBeDefined();
    if (!wrongFrame) throw new Error('wrong-token popover frame missing');
    expect(await send(wrongFrame, 'tags.suggest', { prefix: '' })).toEqual({
      ok: false,
      error: 'rejected',
    });
  } finally {
    await harness.page.evaluate((key) => {
      document.getElementById('authorized-popover')?.remove();
      document.getElementById('wrong-token-popover')?.remove();
      return chrome.storage.session.remove(key);
    }, capKey);
  }
});

test('same-document SPA pushState/replaceState preserves popover capability while real navigation revokes it', async ({
  context,
  harness,
}) => {
  const page = await openPage(context, '/spa-cap');
  const tabId = await tabIdOf(harness.page, `${site.origin}/spa-cap`);
  const capKey = `tagged.popoverCap.v1.${tabId}`;
  const frameSrc = await harness.page.evaluate(
    async ({ key, origin }) => {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const token = btoa(String.fromCharCode(...bytes))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '');
      const digest = new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
      );
      const hash = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
      await chrome.storage.session.set({ [key]: { hash, mode: 'palette', origin } });
      return `${chrome.runtime.getURL('/popover.html')}?capability=${encodeURIComponent(token)}&mode=palette`;
    },
    { key: capKey, origin: site.origin }
  );

  try {
    await page.evaluate(
      (src) =>
        new Promise<void>((resolve) => {
          const host = document.createElement('div');
          host.id = 'tagged-popover-host';
          const shadow = host.attachShadow({ mode: 'closed' });
          const frame = document.createElement('iframe');
          frame.onload = () => resolve();
          frame.src = src;
          shadow.append(frame);
          document.documentElement.append(host);
        }),
      frameSrc
    );
    const popFrame = page.frames().find((f) => f.url().includes('/popover.html'));
    expect(popFrame, 'mounted popover iframe').toBeDefined();
    if (!popFrame) throw new Error('mounted popover iframe missing');
    await expect(popFrame.getByRole('combobox')).toHaveAttribute('aria-busy', 'false');

    await page.evaluate(() => history.replaceState(null, '', '/spa-cap#spa-hash'));
    await expect
      .poll(() => harness.page.evaluate(async (id) => (await chrome.tabs.get(id)).url, tabId))
      .toBe(`${site.origin}/spa-cap#spa-hash`);
    await harness.status();
    expect(
      await harness.page.evaluate(
        async (key) => (await chrome.storage.session.get(key))[key],
        capKey
      )
    ).toBeTruthy();
    expect(await send(popFrame, 'tags.suggest', { prefix: '' })).toEqual({ ok: true, value: [] });

    await page.evaluate(() => history.pushState(null, '', '/spa-cap/next-route'));
    await expect
      .poll(() => harness.page.evaluate(async (id) => (await chrome.tabs.get(id)).url, tabId))
      .toBe(`${site.origin}/spa-cap/next-route`);
    await harness.status();
    expect(
      await harness.page.evaluate(
        async (key) => (await chrome.storage.session.get(key))[key],
        capKey
      )
    ).toBeTruthy();
    expect(await send(popFrame, 'tags.suggest', { prefix: '' })).toEqual({ ok: true, value: [] });

    await page.goto(`${site.origin}/spa-real-nav`);
    await expect
      .poll(() =>
        harness.page.evaluate(async (key) => (await chrome.storage.session.get(key))[key], capKey)
      )
      .toBeUndefined();
  } finally {
    await harness.page.evaluate((key) => chrome.storage.session.remove(key), capKey);
    await page.close();
  }
});
