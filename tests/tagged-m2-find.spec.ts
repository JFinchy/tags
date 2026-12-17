import type { Page } from '@playwright/test';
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
 * Tagged M2-2a "Find" acceptance, in real Chromium: the omnibox keyword `t` (through the same
 * handlers the address bar calls; Playwright cannot type into the omnibox), manual suspend with a
 * real `tabs.discard`, domain tag suggestions and the retrieval counter.
 *
 * One browser serves all tests, run one after another. It is launched WITHOUT viewport emulation:
 * Chrome 143 crashes when `tabs.discard` swaps the WebContents of an emulated page.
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

async function openBackgroundPage(path: string): Promise<Page> {
  const page = await launched.context.newPage();
  await page.goto(`${site.origin}${path}`);
  await harness.page.bringToFront();
  return page;
}
const tabByUrl = (url: string) =>
  harness.page.evaluate(async (u) => {
    const tab = (await chrome.tabs.query({})).find((t) => (t.url || t.pendingUrl) === u);
    return tab
      ? { id: tab.id as number, active: tab.active, discarded: Boolean(tab.discarded) }
      : null;
  }, url);
const week = async () => (await harness.request('retrieval.stats', {})).thisWeek;
const plain = (xml: string) => xml.replace(/<\/?(match|dim|url)>/g, '');

test('omnibox suggestions include an open tab, as an opaque token with escaped text', async () => {
  const page = await openBackgroundPage('/omni-open-tab');
  const url = `${site.origin}/omni-open-tab`;
  const id = (await tabByUrl(url))?.id;
  const rows = await harness.omniboxQuery('omni-open-tab');
  expect(rows[0]?.content).toBe(`tab:${id}`);
  expect(plain(rows[0]?.description ?? '')).toContain('Page /omni-open-tab');
  for (const row of rows) expect(row.content).not.toMatch(/^https?:/);
  await page.close();
});

test('a malicious page title is escaped in the dropdown rows', async () => {
  const page = await openBackgroundPage('/omni-evil');
  await page.evaluate(() => {
    document.title = '<img src=x onerror=alert(1)> & "evil" omni-evil';
  });
  await harness.page.bringToFront();
  await expect
    .poll(async () => (await harness.omniboxQuery('omni-evil'))[0]?.description ?? '')
    .toContain('&lt;img');
  const [row] = await harness.omniboxQuery('omni-evil');
  expect(row?.description).not.toContain('<img');
  expect(row?.description).toContain('&amp;');
  expect(row?.description).toContain('&quot;evil&quot;');
  await page.close();
});

test('omnibox Enter reopens an archived page and the retrieval counter goes up by one', async () => {
  const url = `${site.origin}/omni-archived`;
  await harness.request('tags.tagPage', { url, title: 'Zebra field guide', tags: ['animals'] });
  expect(await tabByUrl(url)).toBeNull();
  const before = await week();
  const [row] = await harness.omniboxQuery('zebra field');
  expect(row?.content).toMatch(/^page:/);
  const outcome = await harness.omniboxEnter(row?.content ?? '', 'newForegroundTab');
  expect(outcome).toMatchObject({ action: 'opened', counted: true });
  await expect.poll(() => tabByUrl(url)).not.toBeNull();
  expect(await week()).toBe(before + 1);
  // It is open now: Enter again jumps to it and is not a retrieval.
  const again = await harness.omniboxEnter(row?.content ?? '', 'currentTab');
  expect(again.action).toBe('jumped');
  expect(await week()).toBe(before + 1);
  const opened = (await launched.context.pages()).find((p) => p.url() === url);
  await opened?.close();
});

test('omnibox Enter with no match opens the Find view with the text in the hash', async () => {
  const outcome = await harness.omniboxEnter('nothing-matches-this-xyz', 'newForegroundTab');
  expect(outcome).toMatchObject({ action: 'find' });
  const find = launched.context.pages().find((p) => p.url().includes('/tagged.html#search?q='));
  expect(find).toBeTruthy();
  expect(decodeURIComponent(find?.url().split('q=')[1] ?? '')).toBe('nothing-matches-this-xyz');
  await find?.close();
});

test('suspend discards a background tab in real Chrome, skips the active tab, and is:suspended finds it', async () => {
  const page = await openBackgroundPage('/suspend-me');
  const url = `${site.origin}/suspend-me`;
  const bg = await tabByUrl(url);
  const harnessTab = await harness.page.evaluate(
    async () => (await chrome.tabs.getCurrent())?.id as number
  );
  const reply = await harness.request('tabs.suspend', { tabIds: [bg?.id as number, harnessTab] });
  expect(reply.suspended).toBe(1);
  expect(reply.skipped).toEqual([{ tabId: harnessTab, reason: 'active' }]);
  await expect.poll(async () => (await tabByUrl(url))?.discarded).toBe(true);
  const found = await harness.request('palette.query', { input: 'is:suspended' });
  const titles = found.results;
  expect(titles.map((r) => (r.kind === 'tab' ? r.tab.title : undefined))).toContain(
    'Page /suspend-me'
  );
  await page.close();
});

test('the tag editor suggests a sibling page tag, and one click accepts it', async () => {
  await harness.request('tags.tagPage', {
    url: `${site.origin}/sib-a`,
    title: 'Sibling A',
    tags: ['siblingtag'],
  });
  const page = await openBackgroundPage('/sib-b');
  const app = await launched.context.newPage();
  await app.goto(`chrome-extension://${launched.extensionId}/tagged.html`);
  const input = app.getByRole('combobox').first();
  await expect(input).toHaveAttribute('aria-busy', 'false');
  await input.focus();
  await app.keyboard.type('sib-b');
  await expect(app.getByRole('option', { name: /Page \/sib-b/ })).toBeVisible();
  await app.keyboard.press('ControlOrMeta+e');
  const group = app.getByRole('group', { name: 'Suggested tags' });
  await expect(group.getByRole('button', { name: '#siblingtag' })).toBeVisible();
  await group.getByRole('button', { name: '#siblingtag' }).click();
  await expect
    .poll(async () => {
      const r = await harness.request('palette.query', { input: '#siblingtag' });
      return r.results.some((x) => x.kind === 'tab' && x.tab.url === `${site.origin}/sib-b`);
    })
    .toBe(true);
  await app.close();
  await page.close();
});

test('Settings and the Find route load in the full tab', async () => {
  const app = await launched.context.newPage();
  await app.goto(`chrome-extension://${launched.extensionId}/tagged.html#settings`);
  await expect(app.getByRole('heading', { name: 'Search', exact: true })).toBeVisible();
  await expect(app.getByTestId('retrieval-stats')).toContainText('this week');
  await app.getByRole('tab', { name: 'Find' }).click();
  await expect(app.getByRole('combobox').first()).toBeVisible();
  await app.goto(
    `chrome-extension://${launched.extensionId}/tagged.html#search?q=${encodeURIComponent('zebra field')}`
  );
  await expect(app.getByRole('combobox').first()).toHaveValue('zebra field');
  await app.close();
});
