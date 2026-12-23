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
 * Tagged M4b-3 acceptance in real Chromium: "Open in" routing of new tabs, Home URL, and the
 * manifest's optional access. Page lightening, extension pausing and clearing site data need a
 * permission prompt no test can accept: they are unit-tested and in the manual testing inbox.
 */
test.describe.configure({ mode: 'serial' });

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

const open = (url: string, props: { pinned?: boolean } = {}) =>
  harness.page.evaluate(
    async ([u, p]) =>
      (
        await chrome.tabs.create({
          url: u as string,
          active: false,
          ...(p as { pinned?: boolean }),
        })
      ).id as number,
    [url, props] as const
  );
const groupTitleOf = (id: number) =>
  harness.page.evaluate(async (tabId) => {
    const tab = await chrome.tabs.get(tabId);
    return tab.groupId === -1 ? '' : (await chrome.tabGroups.get(tab.groupId)).title;
  }, id);
const urlOf = (id: number) =>
  harness.page.evaluate(async (i) => (await chrome.tabs.get(i)).url, id);

test('a new matching tab joins the rule’s group, and stays out once moved out', async () => {
  await harness.request('sites.save', {
    rule: { pattern: '127.0.0.1/docs', openIn: 'group:reading' },
  });
  const id = await open(`${site.origin}/docs/a`);
  await expect.poll(() => groupTitleOf(id)).toBe('reading');

  await harness.page.evaluate((i) => chrome.tabs.ungroup(i), id);
  await harness.page.evaluate(
    ([i, url]) => chrome.tabs.update(i as number, { url: url as string }),
    [id, `${site.origin}/docs/b`] as const
  );
  await expect.poll(() => urlOf(id)).toBe(`${site.origin}/docs/b`);
  await harness.page.waitForTimeout(1500);
  expect(await groupTitleOf(id)).toBe('');
});

test('Back to home returns a pinned tab to its site’s home path, on a command only', async () => {
  await harness.request('sites.save', { rule: { pattern: '127.0.0.1/app', homeUrl: '/app/home' } });
  const id = await open(`${site.origin}/app/deep`, { pinned: true });
  await harness.page.evaluate((i) => chrome.tabs.update(i, { active: true }), id);
  await expect.poll(() => urlOf(id)).toBe(`${site.origin}/app/deep`);
  await harness.request('commands.run', { id: 'back-to-home' });
  await expect.poll(() => urlOf(id)).toBe(`${site.origin}/app/home`);
});
