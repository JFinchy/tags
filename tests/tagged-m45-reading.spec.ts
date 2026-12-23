import { expect, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/** M4.5-1 acceptance (§7.8): add without closing, read, filter, remove and Undo. */
let launched: LaunchedExtension;
let harness: Harness;
let site: LocalSite;

test.beforeAll(async () => {
  site = await startLocalSite();
  launched = await launchExtension(TAGGED_EXTENSION, '', { noViewportEmulation: true });
  harness = await openHarness(launched.context, launched.extensionId);
});
test.afterAll(async () => {
  await launched?.close();
  await site?.close();
});

test('add a tab and a pasted list, open, finish, remove and undo', async () => {
  const article = await launched.context.newPage();
  await article.goto(`${site.origin}/article`);
  const added = await harness.request('commands.run', { id: 'add-reading' });
  expect(added).toMatchObject({ summary: 'Added 1 to Reading' });
  expect(article.isClosed()).toBe(false);

  const view = await launched.context.newPage();
  await view.goto(`chrome-extension://${launched.extensionId}/tagged.html#reading`);
  const items = view.getByTestId('reading-item');
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('Page /article');

  await view.getByRole('button', { name: 'Add links' }).click();
  await view
    .getByLabel('Links to add')
    .fill(`[Second one](${site.origin}/second)\n${site.origin}/article\nftp://nope`);
  await view.getByRole('button', { name: 'Preview' }).click();
  await expect(view.getByTestId('paste-counts')).toContainText(
    '2 links found · 1 to add · 1 already in Reading · 1 not a web link'
  );
  await view.getByRole('button', { name: 'Add 1' }).click();
  await expect(items).toHaveCount(2);

  await view.getByRole('button', { name: 'Second one', exact: true }).click();
  await view.bringToFront();
  await expect(view.getByRole('button', { name: /^Reading 1$/ })).toBeVisible();

  await items.filter({ hasText: 'Second one' }).focus();
  await view.keyboard.press('f');
  await expect(view.getByRole('button', { name: /^Finished 1$/ })).toBeVisible();

  await view.getByRole('button', { name: 'Remove Second one' }).click();
  await view.getByRole('button', { name: 'Remove, keep the saved page' }).click();
  await expect(items).toHaveCount(1);
  await view.getByRole('button', { name: 'Undo removing 1 article' }).click();
  await expect(items).toHaveCount(2);
});
