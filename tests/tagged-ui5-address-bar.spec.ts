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
 * The address bar in the new interface (`tags-qqed`), in real Chrome through the handlers the
 * keyword `t` calls: Chrome draws the list, so its words and order are compared with the dialog's.
 */
let site: LocalSite;
let launched: LaunchedExtension;
let harness: Harness;

test.beforeAll(async () => {
  site = await startLocalSite();
  launched = await launchExtension(TAGGED_EXTENSION);
  harness = await openHarness(launched.context, launched.extensionId);
  await harness.page.evaluate(() => chrome.storage.local.set({ 'ui.next': true }));
});
test.afterAll(async () => {
  await launched?.close();
  await site?.close();
});

test('lists what the dialog lists, in its order, and leads there when nothing is found', async () => {
  for (const path of ['/bar-one', '/bar-two', '/bar-three']) {
    const page = await launched.context.newPage();
    await page.goto(`${site.origin}${path}`);
  }
  await harness.request('tags.tagPage', {
    url: `${site.origin}/bar-saved`,
    title: 'Saved bar',
    tags: ['x'],
  });
  await expect.poll(async () => (await harness.omniboxQuery('bar')).length).toBe(4);
  for (const words of ['bar', 'bar -two', 'saved', '#x']) {
    const { open, saved } = await harness.request('tabs.list', { query: words, sort: 'order' });
    const inDialog = [...open.map((t) => `tab:${t.tabId}`), ...saved.map((t) => `page:${t.key}`)];
    const rows = await harness.omniboxQuery(words);
    expect(rows.length, words).toBeGreaterThan(0);
    expect(
      rows.map((r) => r.content),
      words
    ).toEqual(inDialog);
  }

  const outcome = await harness.omniboxEnter('no such page & more', 'newForegroundTab');
  expect(outcome.action).toBe('find');
  const full = launched.context.pages().find((p) => p.url().includes('/tagged.html'));
  if (!full) throw new Error('The full page did not open');
  // The one from the install is reused; it was opened with the old interface.
  await full.reload();
  await harness.omniboxEnter('no such page & more', 'newForegroundTab');
  await expect(full.getByRole('textbox', { name: 'Search tabs' })).toHaveValue(
    'no such page & more'
  );
  await harness.omniboxEnter('another', 'newForegroundTab');
  await expect(full.getByRole('textbox', { name: 'Search tabs' })).toHaveValue('another');
});
