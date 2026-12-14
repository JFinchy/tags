import path from 'node:path';
import { type BrowserContext, test as base, chromium, expect, type Worker } from '@playwright/test';

export const NO_TWINS_EXTENSION_PATH = path.join(
  __dirname,
  '../../apps/no-twins/.output/chrome-mv3'
);

type NoTwinsFixtures = {
  context: BrowserContext;
  extensionId: string;
  background: Worker;
};

/**
 * Loads the built extension into Playwright's own Chromium. Each test gets a
 * throwaway profile (launchPersistentContext('', ...)) so dedupe settings and
 * rules never leak between tests.
 *
 * Headless by default, which MV3 extensions support in Chromium's new
 * headless mode; set HEADED=1 to watch. `channel: 'chromium'` selects the
 * full Chromium build: the default headless shell can't load extensions.
 * Google-branded Chrome ignores --load-extension, so don't point this at it.
 */
export const test = base.extend<NoTwinsFixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright fixtures must destructure their dependencies, and this one has none
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: !process.env.HEADED,
      args: [
        `--disable-extensions-except=${NO_TWINS_EXTENSION_PATH}`,
        `--load-extension=${NO_TWINS_EXTENSION_PATH}`,
        '--no-first-run',
        '--no-default-browser-check',
      ],
    });
    await use(context);
    await context.close();
  },

  background: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker');
    // The 'serviceworker' event fires as the worker is created, not once its
    // top-level script (which registers the onMessage listener) has finished
    // running — sending a message immediately can race that registration
    // and fail with "Could not establish connection". Wait for the listener
    // to actually exist before handing the worker to a test.
    await expect
      .poll(() => worker.evaluate(() => chrome.runtime.onMessage.hasListeners()), {
        timeout: 10000,
      })
      .toBe(true);
    await use(worker);
  },

  extensionId: async ({ background }, use) => {
    await use(new URL(background.url()).host);
  },
});

export { expect };

/** Plain-object tab shape returned from background.evaluate() calls below. */
export interface EvalTab {
  id: number;
  url: string;
  windowId: number;
  index: number;
  active: boolean;
  groupId: number;
}

/** Reads all tabs directly from the extension's own service-worker context — the same view background.ts acts on — rather than inferring state from Playwright Page objects. */
export async function queryTabs(background: Worker, urlIncludes?: string): Promise<EvalTab[]> {
  return background.evaluate(async (needle) => {
    const tabs = await chrome.tabs.query({});
    const mapped = tabs
      .filter((t) => typeof t.id === 'number' && typeof t.url === 'string')
      .map((t) => ({
        id: t.id as number,
        url: t.url as string,
        windowId: t.windowId as number,
        index: t.index as number,
        active: !!t.active,
        groupId: t.groupId as number,
      }));
    return needle ? mapped.filter((t) => t.url.includes(needle)) : mapped;
  }, urlIncludes);
}

/**
 * Polls until exactly `count` tabs match `urlIncludes` — but a single
 * matching snapshot isn't enough to trust: chrome.tabs.update()'s promise
 * resolving doesn't wait for background.ts's own onUpdated handling to run,
 * and a tab mid-navigation can briefly report a stale/blank url in
 * tabs.query() even after its onUpdated event already fired. That transient
 * state can spuriously match `count` (e.g. seeing only the *old* tab because
 * the *new* one's url hasn't visibly updated yet) well before the real
 * resolution has happened. Requiring the same set of tab ids across two
 * checks spaced apart rules out reporting one of these in-between states.
 */
export async function waitForTabCount(
  background: Worker,
  urlIncludes: string,
  count: number,
  timeout = 10000
): Promise<EvalTab[]> {
  const start = Date.now();
  for (;;) {
    const tabs = await queryTabs(background, urlIncludes);
    if (tabs.length === count) {
      await new Promise((r) => setTimeout(r, 200));
      const recheck = await queryTabs(background, urlIncludes);
      const sameIds =
        recheck.length === count && recheck.every((t) => tabs.some((prev) => prev.id === t.id));
      if (sameIds) return recheck;
    }
    if (Date.now() - start > timeout) {
      throw new Error(
        `Timed out waiting for a stable ${count} tab(s) matching "${urlIncludes}", last saw ${tabs.length}: ${JSON.stringify(tabs)}`
      );
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Creates a tab already inside a fresh tab group, then navigates it to `url` — grouping happens *before* the URL exists so background.ts's dedupe check sees the group on first evaluation instead of racing a group() call against onCreated. */
export async function createGroupedTab(
  background: Worker,
  url: string
): Promise<{ id: number; groupId: number }> {
  return background.evaluate(async (targetUrl) => {
    const created = await chrome.tabs.create({ url: 'about:blank', active: false });
    const groupId = await chrome.tabs.group({ tabIds: [created.id!] });
    await chrome.tabs.update(created.id!, { url: targetUrl });
    return { id: created.id!, groupId };
  }, url);
}

/**
 * Sends a runtime message the same way the popup/options pages really do:
 * from an actual extension page, not from the service worker calling
 * itself. A service worker messaging its own onMessage listener via an
 * injected evaluate() is a testing artifact that intermittently fails with
 * "Could not establish connection" — real page-to-background messaging
 * goes through Chrome's extension messaging pipe, which reliably wakes/
 * queues for the worker instead.
 */
export async function sendMessage<T = unknown>(
  context: BrowserContext,
  extensionId: string,
  message: unknown
): Promise<{ success: boolean; data?: T; message?: string }> {
  const page = await context.newPage();
  try {
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    return await page.evaluate((msg) => chrome.runtime.sendMessage(msg), message);
  } finally {
    await page.close();
  }
}
