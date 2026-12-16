import path from 'node:path';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { createExtensionTest, expect } from './extension-fixture';

export const NO_TWINS_EXTENSION_PATH = path.join(
  __dirname,
  '../../apps/no-twins/.output/chrome-mv3'
);

/**
 * No Twins' fixture is the shared one (`extension-fixture.ts`) bound to its build, so the specs
 * keep importing `test`, `expect` and the helpers below from here. Each test gets a throwaway
 * profile, so dedupe settings and rules never leak between tests. The launch details (headless,
 * `channel: 'chromium'`, polling for the worker's listener) live in the shared fixture.
 */
export const test = createExtensionTest({ extensionPath: NO_TWINS_EXTENSION_PATH });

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
    const id = created.id;
    if (id === undefined) throw new Error('chrome.tabs.create returned a tab without an id');
    const groupId = await chrome.tabs.group({ tabIds: [id] });
    await chrome.tabs.update(id, { url: targetUrl });
    return { id, groupId };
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

/**
 * Navigates a page that No Twins is expected to close as a duplicate. The
 * close can land while goto() is still waiting for the response, and
 * Playwright then rejects goto() (for example "Object with guid response@…
 * was not bound in the connection"). That rejection is the expected outcome,
 * so the test waits for the close and ignores a goto() failure only once
 * the page has actually closed.
 */
export async function expectClosedDuringNavigation(page: Page, url: string): Promise<void> {
  const closed = page.waitForEvent('close', { timeout: 10000 });
  const navigation = page.goto(url).then(
    () => undefined,
    (error: unknown) => error
  );
  await closed;
  const navError = await navigation;
  if (navError && !page.isClosed()) throw navError;
}
