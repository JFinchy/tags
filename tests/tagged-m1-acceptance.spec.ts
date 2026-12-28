import type { BrowserContext, Page } from '@playwright/test';
import { mountPopoverFrame, removePopoverFrame } from '../apps/tagged/src/background/popover';
import { expect, type Harness, stopServiceWorker } from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { test } from './support/tagged-fixtures';

/**
 * Tagged M1 acceptance suite (reset proposal §7.8 lines 851–859).
 * Runs in real Chromium against the `--mode e2e` build and a local HTTP server.
 */

let site: LocalSite;
test.beforeAll(async () => {
  site = await startLocalSite();
});
test.afterAll(async () => {
  await site.close();
});

async function openPage(context: BrowserContext, path: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${site.origin}${path}`);
  await page.bringToFront();
  return page;
}

async function tabIdOf(harnessPage: Page, url: string): Promise<number> {
  return harnessPage.evaluate(async (u) => {
    const tab = (await chrome.tabs.query({})).find((t) => (t.url || t.pendingUrl) === u);
    if (tab?.id === undefined) throw new Error(`no open tab on ${u}`);
    return tab.id;
  }, url);
}

type Reply = { ok: boolean; value?: unknown; error?: string };

async function watchWindowFocus(harnessPage: Page): Promise<{
  read: () => Promise<number[]>;
  stop: () => Promise<void>;
}> {
  await harnessPage.evaluate(() => {
    const host = globalThis as unknown as {
      __taggedFocusWatch?: { events: number[]; listener: (id: number) => void };
    };
    if (host.__taggedFocusWatch) {
      chrome.windows.onFocusChanged.removeListener(host.__taggedFocusWatch.listener);
    }
    const events: number[] = [];
    const listener = (id: number) => {
      events.push(id);
    };
    chrome.windows.onFocusChanged.addListener(listener);
    host.__taggedFocusWatch = { events, listener };
  });
  return {
    read: () =>
      harnessPage.evaluate(() => {
        const host = globalThis as unknown as {
          __taggedFocusWatch?: { events: number[] };
        };
        return [...(host.__taggedFocusWatch?.events ?? [])];
      }),
    stop: () =>
      harnessPage.evaluate(() => {
        const host = globalThis as unknown as {
          __taggedFocusWatch?: { events: number[]; listener: (id: number) => void };
        };
        if (host.__taggedFocusWatch) {
          chrome.windows.onFocusChanged.removeListener(host.__taggedFocusWatch.listener);
          delete host.__taggedFocusWatch;
        }
      }),
  };
}

function send(where: { evaluate: Page['evaluate'] }, op: string, args: unknown): Promise<Reply> {
  return where.evaluate(
    ([o, a]) => chrome.runtime.sendMessage({ type: 'tagged', op: o, args: a }),
    [op, args] as const
  ) as Promise<Reply>;
}

async function taggedBookmarks(harnessPage: Page): Promise<Array<{ title: string; url?: string }>> {
  return harnessPage.evaluate(async () => {
    const roots = await chrome.bookmarks.getChildren('0');
    const other = roots.find((n) => n.folderType === 'other');
    if (!other) return [];
    const folder = (await chrome.bookmarks.getChildren(other.id)).find(
      (n) => !n.url && n.title === 'Tagged'
    );
    if (!folder) return [];
    const children = await chrome.bookmarks.getChildren(folder.id);
    return children.map((c) => ({ title: c.title, url: c.url }));
  });
}

async function mountAuthorizedPopover(context: BrowserContext, harness: Harness, path: string) {
  const page = await openPage(context, path);
  const fullUrl = `${site.origin}${path}`;
  const pageOrigin = new URL(fullUrl).origin;
  const tabId = await tabIdOf(harness.page, fullUrl);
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
    { key: capKey, origin: pageOrigin }
  );
  await page.evaluate(mountPopoverFrame, frameSrc);
  await expect.poll(() => page.frames().some((f) => f.url().includes('/popover.html'))).toBe(true);
  const popFrame = page.frames().find((f) => f.url().includes('/popover.html'));
  if (!popFrame) throw new Error('authorized popover iframe missing');
  await expect(popFrame.getByRole('combobox')).toHaveAttribute('aria-busy', 'false');
  return { page, popFrame, capKey };
}

test('1. Enter on top palette result activates the tab and focuses its window', async ({
  context,
  extensionId,
  harness,
}) => {
  // Create a dedicated unfocused window holding the target tab (inactive behind another tab).
  const win1 = await harness.page.evaluate(
    (url) => chrome.windows.create({ url, focused: false }),
    `${site.origin}/win1-other`
  );
  const win1Id = win1?.id as number;
  const targetTabId = await harness.page.evaluate(
    async ([wId, url]) => {
      const t = await chrome.tabs.create({ windowId: wId, url, active: false });
      if (t.id === undefined) throw new Error('missing win1 target tab');
      return t.id;
    },
    [win1Id, `${site.origin}/win1-target`] as const
  );
  await expect
    .poll(() =>
      harness.page.evaluate(async (id) => (await chrome.tabs.get(id)).status, targetTabId)
    )
    .toBe('complete');
  expect(
    await harness.page.evaluate(async (id) => (await chrome.tabs.get(id)).active, targetTabId)
  ).toBe(false);

  // Open tagged.html inside a second, focused window.
  const appPromise = context.waitForEvent('page', (p) => p.url().includes('/tagged.html'));
  const win2 = await harness.page.evaluate(
    (url) => chrome.windows.create({ url, focused: true }),
    `chrome-extension://${extensionId}/tagged.html`
  );
  const win2Id = win2?.id as number;
  const app = await appPromise;
  const appTabId = await tabIdOf(harness.page, `chrome-extension://${extensionId}/tagged.html`);
  await expect
    .poll(() => harness.page.evaluate(async () => (await chrome.windows.getLastFocused()).id))
    .toBe(win2Id);
  await expect
    .poll(async () => {
      const r = await send(harness.page, 'palette.query', { input: '' });
      return (r.value as { results: Array<{ key: string }> } | undefined)?.results[0]?.key;
    })
    .toBe(`tab:${appTabId}`);

  const input = app.getByRole('combobox');
  await expect(input).toHaveAttribute('aria-busy', 'false');
  await input.focus();
  await app.keyboard.type('win1-target');
  await expect(app.getByRole('option', { name: /Page \/win1-target/ })).toBeVisible();
  await expect(input).toHaveAttribute('aria-busy', 'false');

  const win1FocusedBefore = await harness.page.evaluate(
    async (id) => (await chrome.windows.get(id)).focused,
    win1Id
  );
  const focusWatch = await watchWindowFocus(harness.page);
  try {
    await app.keyboard.press('Enter');
    await expect
      .poll(async () => {
        const [tabState, focusEvents] = await Promise.all([
          harness.page.evaluate(
            async ([tabId, windowId]) => {
              const [tab, win] = await Promise.all([
                chrome.tabs.get(tabId),
                chrome.windows.get(windowId),
              ]);
              return { active: tab.active, focused: win.focused };
            },
            [targetTabId, win1Id] as const
          ),
          focusWatch.read(),
        ]);
        return win1FocusedBefore
          ? tabState
          : { ...tabState, focusedViaEvent: focusEvents.includes(win1Id) };
      })
      .toEqual(
        win1FocusedBefore
          ? { active: true, focused: true }
          : { active: true, focused: true, focusedViaEvent: true }
      );
  } finally {
    await focusWatch.stop();
  }

  await expect
    .poll(async () => {
      const r = await send(harness.page, 'palette.query', { input: '' });
      const results = (r.value as { results: Array<{ key: string }> } | undefined)?.results ?? [];
      return results.slice(0, 2).map((x) => x.key);
    })
    .toEqual([`tab:${targetTabId}`, `tab:${appTabId}`]);

  // Jumping via results.open to an unfocused window's inactive tab must NOT push that window's
  // previously active sibling ahead of `appTabId` in MRU (Major #4).
  // Note: Linux Ozone headless Chromium may leave getLastFocused() on win2Id even after
  // onFocusChanged(win1Id) fires; only assert the return previous-tab when getLastFocused moved.
  const lastAfterJump = await harness.page.evaluate(
    async () => (await chrome.windows.getLastFocused()).id
  );
  if (lastAfterJump === win1Id) {
    expect(await harness.runCommand('previous-tab')).toEqual({
      status: 'jumped',
      tabId: appTabId,
      windowId: win2Id,
    });
    await expect
      .poll(() =>
        harness.page.evaluate(
          async ([tabId, windowId]) => {
            const [tab, win] = await Promise.all([
              chrome.tabs.get(tabId),
              chrome.windows.get(windowId),
            ]);
            return { active: tab.active, focused: win.focused };
          },
          [appTabId, win2Id] as const
        )
      )
      .toEqual({ active: true, focused: true });
  }

  await app.close();
  await harness.page.evaluate((id) => chrome.windows.remove(id), win1Id);
});

test('2. Space after #auth creates a filter chip, and Enter still jumps to the matching tab', async ({
  context,
  extensionId,
  harness,
}) => {
  const authPage = await openPage(context, '/auth-target');
  const authTabId = await tabIdOf(harness.page, `${site.origin}/auth-target`);
  const decoy = await openPage(context, '/auth-decoy');

  const tagged = await send(harness.page, 'tags.tagPage', {
    url: `${site.origin}/auth-target`,
    title: 'Page /auth-target',
    tags: ['auth'],
  });
  expect(tagged).toMatchObject({ ok: true, value: { tags: ['auth'] } });

  const app = await context.newPage();
  await app.goto(`chrome-extension://${extensionId}/tagged.html`);
  const input = app.getByRole('combobox');
  await expect(input).toHaveAttribute('aria-busy', 'false');

  await input.focus();
  await app.keyboard.type('#auth');
  await app.keyboard.press('Space');

  await expect(app.getByRole('button', { name: 'Flip #auth' })).toBeVisible();
  await expect(input).toHaveValue('');
  await expect(input).toHaveAttribute('aria-busy', 'false');
  await expect(app.getByRole('option', { name: /Page \/auth-target/ })).toBeVisible();

  await app.keyboard.press('Enter');
  await expect
    .poll(() => harness.page.evaluate(async (id) => (await chrome.tabs.get(id)).active, authTabId))
    .toBe(true);

  await app.close();
  await decoy.close();
  await authPage.close();
});

test('3. Layered Esc unwinds text -> chips -> close on capability-authorized popover, and records L6 popover measure', async ({
  context,
  harness,
}, testInfo) => {
  const { page, popFrame, capKey } = await mountAuthorizedPopover(context, harness, '/esc-unwind');

  try {
    // Content scripts are shut out of storage.local (`setAccessLevel`); the popover is an extension
    // page inside a web page and must not be.
    expect(
      await popFrame.evaluate(() => chrome.storage.local.get(null).then(() => 'read', String))
    ).toBe('read');
    const input = popFrame.getByRole('combobox');

    // L6 diagnostic check (report-only, no brittle threshold).
    const navMeasure = await popFrame.evaluate(() => {
      const entries = performance
        .getEntriesByType('measure')
        .filter((m) => m.name === 'tagged:popover:navigation-to-input');
      const last = entries.at(-1);
      return last ? { name: last.name, duration: last.duration } : null;
    });
    expect(navMeasure).not.toBeNull();
    expect(Number.isFinite(navMeasure?.duration)).toBe(true);
    expect(navMeasure?.duration).toBeGreaterThanOrEqual(0);
    testInfo.annotations.push({
      type: 'l6-popover-measure',
      description: `${navMeasure?.name}: ${navMeasure?.duration.toFixed(2)} ms`,
    });

    // Spy transparently on popover.close messages sent from the iframe to the worker.
    await popFrame.evaluate(() => {
      const w = window as unknown as { __closeCalls: unknown[] };
      w.__closeCalls = [];
      const origSend = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = ((...args: unknown[]) => {
        const msg = args[0] as { op?: string } | undefined;
        if (msg?.op === 'popover.close') w.__closeCalls.push(msg);
        return (origSend as (...a: unknown[]) => Promise<unknown>)(...args);
      }) as typeof chrome.runtime.sendMessage;
    });

    await input.focus();
    await page.keyboard.type('#demo');
    await page.keyboard.press('Space');
    await expect(popFrame.getByRole('button', { name: 'Flip #demo' })).toBeVisible();
    await page.keyboard.type('hello');
    await expect(input).toHaveValue('hello');

    // Esc 1: clears text only; chip remains, no popover.close sent.
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('');
    await expect(popFrame.getByRole('button', { name: 'Flip #demo' })).toBeVisible();
    expect(
      await popFrame.evaluate(() => (window as unknown as { __closeCalls: unknown[] }).__closeCalls)
    ).toHaveLength(0);

    // Esc 2: clears chips; host still mounted, no popover.close sent.
    await page.keyboard.press('Escape');
    await expect(popFrame.getByRole('button', { name: 'Flip #demo' })).toHaveCount(0);
    expect(page.frames().some((f) => f.url().includes('/popover.html'))).toBe(true);
    expect(
      await popFrame.evaluate(() => (window as unknown as { __closeCalls: unknown[] }).__closeCalls)
    ).toHaveLength(0);

    // Esc 3: sends popover.close to worker (real Chrome declines scripting without browser activeTab
    // gesture and shows honest retry status). Verify host removal directly too.
    await page.keyboard.press('Escape');
    await expect
      .poll(() =>
        popFrame.evaluate(
          () => (window as unknown as { __closeCalls: unknown[] }).__closeCalls.length
        )
      )
      .toBe(1);
    await expect(
      popFrame.getByText('Could not close the popover. Press Esc again to retry.')
    ).toBeVisible();

    await page.evaluate(removePopoverFrame);
    await expect
      .poll(() => page.frames().some((f) => f.url().includes('/popover.html')))
      .toBe(false);
  } finally {
    await harness.page.evaluate((key) => chrome.storage.session.remove(key), capKey);
    await page.close();
  }
});

test('4. Stash this window skips pinned tabs and bookmarks every stashed URL before closing', async ({
  context,
  extensionId,
  harness,
}) => {
  const win = await harness.page.evaluate(
    (url) => chrome.windows.create({ url, focused: true }),
    `${site.origin}/win-pinned`
  );
  const winId = win?.id as number;
  const pinnedTabId = await harness.page.evaluate(async (wId) => {
    const [t] = await chrome.tabs.query({ windowId: wId });
    if (!t?.id) throw new Error('missing pinned window tab');
    return t.id;
  }, winId);
  await expect
    .poll(() =>
      harness.page.evaluate(async (id) => (await chrome.tabs.get(id)).status, pinnedTabId)
    )
    .toBe('complete');
  await harness.page.evaluate((id) => chrome.tabs.update(id, { pinned: true }), pinnedTabId);

  const normal1Id = await harness.page.evaluate(
    async ([wId, url]) => (await chrome.tabs.create({ windowId: wId, url, active: false })).id,
    [winId, `${site.origin}/win-normal-1`] as const
  );
  const normal2Id = await harness.page.evaluate(
    async ([wId, url]) => (await chrome.tabs.create({ windowId: wId, url, active: false })).id,
    [winId, `${site.origin}/win-normal-2`] as const
  );
  await expect
    .poll(() =>
      harness.page.evaluate(
        async ([id1, id2]) =>
          (await chrome.tabs.get(id1)).status === 'complete' &&
          (await chrome.tabs.get(id2)).status === 'complete',
        [normal1Id, normal2Id] as const
      )
    )
    .toBe(true);

  const appPromise = context.waitForEvent('page', (p) => p.url().includes('/tagged.html'));
  await harness.page.evaluate(
    ([wId, url]) => chrome.tabs.create({ windowId: wId, url, active: true }),
    [winId, `chrome-extension://${extensionId}/tagged.html`] as const
  );
  const app = await appPromise;

  const input = app.getByRole('combobox');
  await expect(input).toHaveAttribute('aria-busy', 'false');
  const eventsBefore = (await harness.events()).length;

  await input.focus();
  await app.keyboard.type('>Stash this window');
  await expect(app.getByRole('option', { name: /Stash this window/ })).toBeVisible();
  await expect(input).toHaveAttribute('aria-busy', 'false');
  await app.keyboard.press('Enter');

  await expect
    .poll(() =>
      harness.page.evaluate(
        async ([id1, id2]) => {
          const exists = async (id: number) =>
            chrome.tabs.get(id).then(
              () => true,
              () => false
            );
          return (await exists(id1)) || (await exists(id2));
        },
        [normal1Id, normal2Id] as const
      )
    )
    .toBe(false);

  expect(
    await harness.page.evaluate(async (id) => (await chrome.tabs.get(id)).pinned, pinnedTabId)
  ).toBe(true);

  const events = (await harness.events()).slice(eventsBefore);
  for (const [tabId, url] of [
    [normal1Id, `${site.origin}/win-normal-1`],
    [normal2Id, `${site.origin}/win-normal-2`],
  ] as const) {
    const bmIdx = events.findIndex((e) => e.ev === 'bookmarks.onCreated' && e.url === url);
    const rmIdx = events.findIndex((e) => e.ev === 'tabs.onRemoved' && e.id === String(tabId));
    expect(bmIdx, `bookmark event missing for ${url}`).toBeGreaterThanOrEqual(0);
    expect(rmIdx, `tab remove event missing for ${tabId}`).toBeGreaterThanOrEqual(0);
    expect(bmIdx).toBeLessThan(rmIdx);
  }

  const bookmarks = await taggedBookmarks(harness.page);
  expect(bookmarks.map((b) => b.url)).toContain(`${site.origin}/win-normal-1`);
  expect(bookmarks.map((b) => b.url)).toContain(`${site.origin}/win-normal-2`);
  expect(bookmarks.map((b) => b.url)).not.toContain(`${site.origin}/win-pinned`);
  // The rows go once the tabs are gone, which was awaited above; that write is a moment later.
  await expect.poll(async () => (await harness.dump()).journal).toEqual([]);

  await harness.page.evaluate((id) => chrome.windows.remove(id), winId);
});

test('5. Stash current group bookmarks, tags with matching colour, closes, and Restore stashed group recreates it', async ({
  context,
  extensionId,
  harness,
}) => {
  const grpA = await openPage(context, '/grp-a');
  const grpB = await openPage(context, '/grp-b');
  const idA = await tabIdOf(harness.page, `${site.origin}/grp-a`);
  const idB = await tabIdOf(harness.page, `${site.origin}/grp-b`);

  const oldGroupId = await harness.page.evaluate(
    async ([a, b]) => {
      const gid = await chrome.tabs.group({ tabIds: [a, b] });
      await chrome.tabGroups.update(gid, { title: 'Auth work', color: 'purple' });
      return gid;
    },
    [idA, idB] as const
  );

  // Activate grp-b so MRU records it as the most recent non-extension tab.
  await grpB.bringToFront();
  await expect
    .poll(async () => {
      const r = await send(harness.page, 'palette.query', { input: '' });
      return (r.value as { results: Array<{ key: string }> } | undefined)?.results[0]?.key;
    })
    .toBe(`tab:${idB}`);

  const app = await context.newPage();
  await app.goto(`chrome-extension://${extensionId}/tagged.html`);
  const input = app.getByRole('combobox');
  await expect(input).toHaveAttribute('aria-busy', 'false');

  await input.focus();
  await app.keyboard.type('>Stash current group');
  const stashOpt = app.getByRole('option', { name: /Stash current group/ });
  await expect(stashOpt).toBeVisible();
  expect(await stashOpt.locator('.tg-purple').count()).toBe(1);
  await expect(input).toHaveAttribute('aria-busy', 'false');
  await app.keyboard.press('Enter');

  await expect.poll(() => grpA.isClosed() && grpB.isClosed()).toBe(true);
  await expect(
    harness.page.evaluate((gid) => chrome.tabGroups.get(gid), oldGroupId)
  ).rejects.toThrow();
  expect((await harness.dump()).journal).toEqual([]);

  const bookmarks = await taggedBookmarks(harness.page);
  expect(bookmarks.map((b) => b.url)).toEqual(
    expect.arrayContaining([`${site.origin}/grp-a`, `${site.origin}/grp-b`])
  );

  const byTag = await send(harness.page, 'palette.query', { input: '', chips: ['#auth-work'] });
  expect(byTag.ok).toBe(true);
  const tagVal = byTag.value as {
    tagColors: Record<string, string>;
    results: Array<{ kind: string; page?: { url: string }; tagNames: string[] }>;
  };
  expect(tagVal.tagColors['Auth-work']).toBe('purple');
  expect(tagVal.results.map((r) => r.page?.url).sort()).toEqual([
    `${site.origin}/grp-a`,
    `${site.origin}/grp-b`,
  ]);
  expect(
    tagVal.results.every((r) => r.kind === 'archive' && r.tagNames.includes('Auth-work'))
  ).toBe(true);

  // Restore the stashed group via > command mode.
  await input.fill('>Restore stashed group: Auth work');
  await expect(app.getByRole('option', { name: /Restore stashed group: Auth work/ })).toBeVisible();
  await expect(input).toHaveAttribute('aria-busy', 'false');
  await app.keyboard.press('Enter');

  await expect
    .poll(async () => {
      const groups = await harness.page.evaluate(() =>
        chrome.tabGroups.query({ title: 'Auth work' })
      );
      if (groups.length !== 1) return null;
      const g = groups[0] as chrome.tabGroups.TabGroup;
      const urls = await harness.page.evaluate(async (gid) => {
        const tabs = await chrome.tabs.query({ groupId: gid });
        return tabs.map((t) => t.url || t.pendingUrl || '').sort();
      }, g.id);
      return { title: g.title, color: g.color, urls };
    })
    .toEqual({
      title: 'Auth work',
      color: 'purple',
      urls: [`${site.origin}/grp-a`, `${site.origin}/grp-b`],
    });

  await app.close();
});

test('6. previous-tab toggles between the last two tabs and survives service worker restart', async ({
  context,
  harness,
}) => {
  const pageA = await openPage(context, '/prev-a');
  const pageB = await openPage(context, '/prev-b');
  const idA = await tabIdOf(harness.page, `${site.origin}/prev-a`);
  const idB = await tabIdOf(harness.page, `${site.origin}/prev-b`);

  await pageA.bringToFront();
  await pageB.bringToFront();
  await expect
    .poll(async () => {
      const r = await send(harness.page, 'palette.query', { input: '' });
      const results = (r.value as { results: Array<{ key: string }> } | undefined)?.results ?? [];
      return results.slice(0, 2).map((x) => x.key);
    })
    .toEqual([`tab:${idB}`, `tab:${idA}`]);

  expect(await harness.runCommand('previous-tab')).toMatchObject({
    status: 'jumped',
    tabId: idA,
  });
  await expect
    .poll(async () => {
      const r = await send(harness.page, 'palette.query', { input: '' });
      return (r.value as { results: Array<{ key: string }> } | undefined)?.results[0]?.key;
    })
    .toBe(`tab:${idA}`);

  expect(await harness.runCommand('previous-tab')).toMatchObject({
    status: 'jumped',
    tabId: idB,
  });
  await expect
    .poll(async () => {
      const r = await send(harness.page, 'palette.query', { input: '' });
      return (r.value as { results: Array<{ key: string }> } | undefined)?.results[0]?.key;
    })
    .toBe(`tab:${idB}`);

  const before = await harness.status();
  await stopServiceWorker(context, harness.page);
  const after = await harness.status();
  expect(after.bootId).not.toBe(before.bootId);

  expect(await harness.runCommand('previous-tab')).toMatchObject({
    status: 'jumped',
    tabId: idA,
  });
  await expect
    .poll(() => harness.page.evaluate(async (id) => (await chrome.tabs.get(id)).active, idA))
    .toBe(true);

  await pageA.close();
  await pageB.close();

  // Cross-window previous-tab toggles cleanly and focuses the target window.
  const winA = await harness.page.evaluate(
    (url) => chrome.windows.create({ url, focused: false }),
    `${site.origin}/prev-win-a`
  );
  const winAId = winA?.id as number;
  const idWinA = await harness.page.evaluate(async (wId) => {
    const [t] = await chrome.tabs.query({ windowId: wId });
    if (!t?.id) throw new Error('missing winA tab');
    return t.id;
  }, winAId);
  await expect
    .poll(() => harness.page.evaluate(async (id) => (await chrome.tabs.get(id)).status, idWinA))
    .toBe('complete');
  const siblingAId = await harness.page.evaluate(
    async ([wId, url]) => (await chrome.tabs.create({ windowId: wId, url, active: true })).id,
    [winAId, `${site.origin}/prev-win-a-sibling`] as const
  );
  await expect
    .poll(() => harness.page.evaluate(async (id) => (await chrome.tabs.get(id)).status, siblingAId))
    .toBe('complete');
  await harness.page.evaluate((id) => chrome.tabs.update(id, { active: true }), idWinA);

  const winB = await harness.page.evaluate(
    (url) => chrome.windows.create({ url, focused: true }),
    `${site.origin}/prev-win-b`
  );
  const winBId = winB?.id as number;
  await expect
    .poll(() => harness.page.evaluate(async () => (await chrome.windows.getLastFocused()).id))
    .toBe(winBId);
  try {
    const idWinB = await harness.page.evaluate(async (wId) => {
      const [t] = await chrome.tabs.query({ windowId: wId });
      if (!t?.id) throw new Error('missing winB tab');
      return t.id;
    }, winBId);
    await expect
      .poll(() => harness.page.evaluate(async (id) => (await chrome.tabs.get(id)).status, idWinB))
      .toBe('complete');

    await expect
      .poll(async () => {
        const r = await send(harness.page, 'palette.query', { input: '' });
        const results = (r.value as { results: Array<{ key: string }> } | undefined)?.results ?? [];
        return results.slice(0, 2).map((x) => x.key);
      })
      .toEqual([`tab:${idWinB}`, `tab:${idWinA}`]);

    const winAFocusedBefore = await harness.page.evaluate(
      async (id) => (await chrome.windows.get(id)).focused,
      winAId
    );
    const focusWatch = await watchWindowFocus(harness.page);
    try {
      expect(await harness.runCommand('previous-tab')).toEqual({
        status: 'jumped',
        tabId: idWinA,
        windowId: winAId,
      });
      await expect
        .poll(async () => {
          const [tabState, focusEvents] = await Promise.all([
            harness.page.evaluate(
              async ([tabId, windowId]) => {
                const [t, w] = await Promise.all([
                  chrome.tabs.get(tabId),
                  chrome.windows.get(windowId),
                ]);
                return { active: t.active, focused: w.focused };
              },
              [idWinA, winAId] as const
            ),
            focusWatch.read(),
          ]);
          return winAFocusedBefore
            ? tabState
            : { ...tabState, focusedViaEvent: focusEvents.includes(winAId) };
        })
        .toEqual(
          winAFocusedBefore
            ? { active: true, focused: true }
            : { active: true, focused: true, focusedViaEvent: true }
        );
    } finally {
      await focusWatch.stop();
    }

    // Headless Ozone without a WM keeps `winA.focused === true`, so neither `tabs.onActivated`
    // nor `windows.onFocusChanged` fires when re-focusing an already-active tab in `winA`.
    if (!winAFocusedBefore) {
      await expect
        .poll(async () => {
          const r = await send(harness.page, 'palette.query', { input: '' });
          const results =
            (r.value as { results: Array<{ key: string }> } | undefined)?.results ?? [];
          return results.slice(0, 2).map((x) => x.key);
        })
        .toEqual([`tab:${idWinA}`, `tab:${idWinB}`]);

      const lastAfterToggle = await harness.page.evaluate(
        async () => (await chrome.windows.getLastFocused()).id
      );
      if (lastAfterToggle === winAId) {
        expect(await harness.runCommand('previous-tab')).toEqual({
          status: 'jumped',
          tabId: idWinB,
          windowId: winBId,
        });
        await expect
          .poll(() =>
            harness.page.evaluate(
              async ([tabId, windowId]) => {
                const [t, w] = await Promise.all([
                  chrome.tabs.get(tabId),
                  chrome.windows.get(windowId),
                ]);
                return { active: t.active, focused: w.focused };
              },
              [idWinB, winBId] as const
            )
          )
          .toEqual({ active: true, focused: true });
      }
    }
  } finally {
    await harness.page.evaluate(
      async ([a, b]) => {
        await chrome.windows.remove(a).catch(() => undefined);
        await chrome.windows.remove(b).catch(() => undefined);
      },
      [winAId, winBId] as const
    );
  }
});

test('7. open-palette falls back cleanly to toolbar popup on chrome://extensions', async ({
  context,
  harness,
}) => {
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  await page.bringToFront();
  const replyKey = 'tagged.e2e.toolbarPopupReply';
  await harness.page.evaluate((k) => chrome.storage.session.remove(k), replyKey);

  expect(await harness.runCommand('open-palette')).toEqual({
    status: 'popup-opened',
    reason: 'unsupported-page',
  });
  await expect
    .poll(
      () => harness.page.evaluate(async (k) => (await chrome.storage.session.get(k))[k], replyKey),
      { message: 'toolbar popup fallback did not answer' }
    )
    .toEqual({ ok: true, value: [] });

  await page.close();
});

test('8. Cmd/Ctrl+E opens tag edit while Cmd/Ctrl+T is not bound to tag editing', async ({
  context,
  extensionId,
  harness,
}) => {
  const target = await openPage(context, '/tag-shortcut-target');
  const app = await context.newPage();
  await app.goto(`chrome-extension://${extensionId}/tagged.html`);

  const input = app.getByRole('combobox');
  await expect(input).toHaveAttribute('aria-busy', 'false');
  await input.focus();
  await app.keyboard.type('tag-shortcut-target');
  await expect(app.getByRole('option', { name: /Page \/tag-shortcut-target/ })).toBeVisible();
  await expect(input).toHaveAttribute('aria-busy', 'false');

  // Verify neither Ctrl+T nor Meta+T triggers TagEditor. (Note: Ctrl+T on macOS triggers Cocoa
  // `transpose:` inside text inputs, so re-apply the filter text cleanly afterward.)
  await app.keyboard.press('Control+t');
  await input.evaluate((el) => {
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: 't', metaKey: true, bubbles: true, cancelable: true })
    );
  });
  expect(await app.getByRole('dialog', { name: 'Add tags' }).count()).toBe(0);

  // Close any newtab if Chrome opened one on Ctrl+T (Linux), then return focus to app.
  for (const p of context.pages()) {
    if (p.url().startsWith('chrome://newtab')) await p.close();
  }
  await app.bringToFront();
  await input.focus();
  await input.fill('tag-shortcut-target');
  await expect(app.getByRole('option', { name: /Page \/tag-shortcut-target/ })).toBeVisible();
  await expect(input).toHaveAttribute('aria-busy', 'false');

  await app.keyboard.press('Control+e');
  const tagInput = app.getByRole('combobox', { name: 'New tag name' });
  await expect(tagInput).toBeVisible();
  await tagInput.fill('shortcut-tag');
  await app.keyboard.press('Enter');
  await expect(app.getByRole('dialog', { name: 'Add tags' })).toHaveCount(0);

  const suggest = await send(harness.page, 'tags.suggest', { prefix: 'shortcut' });
  expect(suggest).toMatchObject({ ok: true, value: [{ name: 'shortcut-tag', count: 1 }] });

  await app.close();
  await target.close();
});

test('9. Copy as Markdown works via > commands and Cmd/Ctrl+K actions, and L6 palette measures exist', async ({
  context,
  extensionId,
}, testInfo) => {
  const page = await openPage(context, '/md-copy-page');
  const app = await context.newPage();
  await app.goto(`chrome-extension://${extensionId}/tagged.html`);

  // Spy transparently on navigator.clipboard.writeText without touching context permissions.
  await app.evaluate(() => {
    const w = window as unknown as { __copiedTexts: string[] };
    w.__copiedTexts = [];
    const orig = navigator.clipboard?.writeText?.bind(navigator.clipboard);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          w.__copiedTexts.push(text);
          if (orig) {
            try {
              await orig(text);
            } catch {
              // Headless CI may disallow OS clipboard writes; spy already captured exact payload.
            }
          }
        },
      },
    });
  });

  const input = app.getByRole('combobox');
  await expect(input).toHaveAttribute('aria-busy', 'false');

  // Clicking a > command row must NOT steal focus away from the combobox (Major #3).
  await input.focus();
  await app.keyboard.type('>copy');
  const copyUrlOpt = app.getByRole('option', { name: /Copy URL/ });
  const copyMdOpt = app.getByRole('option', { name: /Copy as Markdown link/ });
  await expect(copyUrlOpt).toBeVisible();
  await expect(input).toHaveAttribute('aria-busy', 'false');
  const copyMdId = await copyMdOpt.getAttribute('id');

  await copyUrlOpt.click();
  await expect(app.getByText('Copied URL')).toBeVisible();
  expect(await app.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('combobox');
  await app.keyboard.press('ArrowDown');
  await expect(input).toHaveAttribute('aria-activedescendant', copyMdId as string);
  await app.keyboard.press('Escape');
  await expect(input).toHaveValue('');

  await input.focus();
  await app.keyboard.type('>Copy as Markdown link');
  await expect(app.getByRole('option', { name: /Copy as Markdown link/ })).toBeVisible();
  await expect(input).toHaveAttribute('aria-busy', 'false');
  await app.keyboard.press('Enter');

  const expectedUrl = `${site.origin}/md-copy-page`;
  const expectedMarkdown = `[Page /md-copy-page](${expectedUrl})`;
  await expect(app.getByText('Copied Markdown link')).toBeVisible();
  expect(
    await app.evaluate(() => (window as unknown as { __copiedTexts: string[] }).__copiedTexts)
  ).toEqual([expectedUrl, expectedMarkdown]);

  // Also test Cmd/Ctrl+K -> Copy as Markdown on a search result row.
  await input.fill('md-copy-page');
  await expect(app.getByRole('option', { name: /Page \/md-copy-page/ })).toBeVisible();
  await expect(input).toHaveAttribute('aria-busy', 'false');
  await app.keyboard.press('Control+k');
  await expect(app.getByRole('menu')).toBeVisible();
  await app.getByRole('menuitemradio', { name: /Copy as Markdown/ }).click();

  expect(
    await app.evaluate(() => (window as unknown as { __copiedTexts: string[] }).__copiedTexts)
  ).toEqual([expectedUrl, expectedMarkdown, expectedMarkdown]);

  // L6 report-only timing measures.
  const measures = await app.evaluate(() =>
    performance
      .getEntriesByType('measure')
      .filter(
        (m) =>
          m.name === 'tagged:palette:input-to-results' || m.name === 'tagged:palette:input-to-rows'
      )
      .map((m) => ({ name: m.name, duration: m.duration }))
  );
  const byName = new Map(measures.map((m) => [m.name, m.duration]));
  for (const name of ['tagged:palette:input-to-results', 'tagged:palette:input-to-rows']) {
    const duration = byName.get(name);
    expect(duration, `missing L6 measure ${name}`).toBeDefined();
    expect(Number.isFinite(duration)).toBe(true);
    expect(duration).toBeGreaterThanOrEqual(0);
    testInfo.annotations.push({
      type: 'l6-palette-measure',
      description: `${name}: ${(duration as number).toFixed(2)} ms`,
    });
  }

  await app.close();
  await page.close();
});

test('10. Popover iframe Copy as Markdown works without stubbing navigator.clipboard and falls back under Permissions-Policy: clipboard-write=()', async ({
  context,
  harness,
}) => {
  const normal = await mountAuthorizedPopover(context, harness, '/popover-md-normal');
  try {
    const policyAllows = await normal.popFrame.evaluate(() => {
      const doc = document as Document & {
        featurePolicy?: { allowsFeature?: (feature: string) => boolean };
      };
      return doc.featurePolicy?.allowsFeature?.('clipboard-write') ?? true;
    });
    expect(policyAllows).toBe(true);

    const input = normal.popFrame.getByRole('combobox');
    await input.focus();
    await normal.page.keyboard.type('>Copy as Markdown link');
    const mdOpt = normal.popFrame.getByRole('option', { name: /Copy as Markdown link/ });
    await expect(mdOpt).toBeVisible();
    await expect(input).toHaveAttribute('aria-busy', 'false');
    await mdOpt.click();

    await expect(normal.popFrame.getByText('Copied Markdown link')).toBeVisible();
    expect(await normal.popFrame.evaluate(() => document.activeElement?.getAttribute('role'))).toBe(
      'combobox'
    );
    await normal.page.keyboard.press('Escape');
    await expect(input).toHaveValue('');
  } finally {
    await harness.page.evaluate((key) => chrome.storage.session.remove(key), normal.capKey);
    await normal.page.close();
  }

  const blocked = await mountAuthorizedPopover(
    context,
    harness,
    '/popover-md-blocked?blockClipboard=1'
  );
  try {
    const policyAllows = await blocked.popFrame.evaluate(() => {
      const doc = document as Document & {
        featurePolicy?: { allowsFeature?: (feature: string) => boolean };
      };
      return doc.featurePolicy?.allowsFeature?.('clipboard-write') ?? false;
    });
    expect(policyAllows).toBe(false);

    const input = blocked.popFrame.getByRole('combobox');
    await input.focus();
    await blocked.page.keyboard.type('>Copy as Markdown link');
    const mdOpt = blocked.popFrame.getByRole('option', { name: /Copy as Markdown link/ });
    await expect(mdOpt).toBeVisible();
    await expect(input).toHaveAttribute('aria-busy', 'false');
    await mdOpt.click();

    await expect(blocked.popFrame.getByText('Copied Markdown link')).toBeVisible();
    expect(await blocked.popFrame.locator('textarea').count()).toBe(0);
  } finally {
    await harness.page.evaluate((key) => chrome.storage.session.remove(key), blocked.capKey);
    await blocked.page.close();
  }
});
