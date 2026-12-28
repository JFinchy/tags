import { expect, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/** What only real Chrome can answer about the review notes of December 28 (`tags-1k0r`). */
let site: LocalSite;
let launched: LaunchedExtension;
let harness: Harness;

test.beforeAll(async () => {
  site = await startLocalSite();
  launched = await launchExtension(TAGGED_EXTENSION);
  harness = await openHarness(launched.context, launched.extensionId);
});
test.afterAll(async () => {
  await launched?.close();
  await site?.close();
});

const popups = () =>
  harness.page.evaluate(async () =>
    (await chrome.windows.getAll({ populate: true }))
      .filter((w) => w.type === 'popup')
      .map((w) => w.tabs?.[0]?.pendingUrl || w.tabs?.[0]?.url)
  );

test('the small window is a real one, closes no other, and is no tab of the list', async () => {
  const urls = ['/small-one', '/small-two'].map((p) => `${site.origin}${p}`);
  for (const url of urls) await (await launched.context.newPage()).goto(url);
  const list = () => harness.request('tabs.list', {});
  const before = await list();
  for (const [i, url] of urls.entries()) {
    const item = before.open.find((t) => t.url === url);
    await harness.request('tabs.smallWindow', { key: item?.key ?? '', url });
    await expect.poll(async () => (await popups()).sort()).toEqual(urls.slice(0, i + 1));
  }
  const after = await list();
  expect(after.open.map((t) => t.tabId)).toEqual(before.open.map((t) => t.tabId));
  expect(after.windows).toHaveLength(before.windows.length);
});

test('Chrome says when a bookmark was made, and a new one is not called old', async () => {
  const mark = await harness.page.evaluate(
    (url) => chrome.bookmarks.create({ title: 'Fresh', url }),
    `${site.origin}/fresh`
  );
  expect(typeof mark.dateAdded).toBe('number');
  const { never, year } = await harness.request('old.bookmarks', {});
  expect([...never, ...year]).toEqual([]);
});
