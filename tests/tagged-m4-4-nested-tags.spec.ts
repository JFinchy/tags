import { expect, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/** M4-4 acceptance (§7.8): a nested tag is listed under its parent; rename, search and Undo. */
let launched: LaunchedExtension;
let harness: Harness;

test.beforeAll(async () => {
  launched = await launchExtension(TAGGED_EXTENSION, '', { noViewportEmulation: true });
  harness = await openHarness(launched.context, launched.extensionId);
});
test.afterAll(async () => {
  await launched?.close();
});

test('rename a parent with its subtree, find it, and undo', async () => {
  await harness.request('tags.tagPage', {
    url: 'https://nested.test/a',
    tags: ['work / client-a'],
  });
  await harness.request('tags.tagPage', { url: 'https://nested.test/b', tags: ['workshop'] });

  const view = await launched.context.newPage();
  await view.goto(`chrome-extension://${launched.extensionId}/tagged.html#tags`);
  const list = view.getByRole('list', { name: 'Tag list' });
  await expect(list.getByRole('link', { name: '#client-a' })).toBeVisible();

  await view.getByRole('button', { name: 'Rename work', exact: true }).click();
  await view.getByLabel('New name').fill('job');
  await view.getByRole('button', { name: 'Preview' }).click();
  await expect(view.getByTestId('tag-preview')).toContainText('Changes 1 tag on 1 page');
  await view.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(view.getByRole('button', { name: 'Rename job', exact: true })).toBeVisible();
  await expect(list.getByRole('link', { name: '#workshop' })).toBeVisible();

  await view.getByRole('button', { name: 'Undo' }).click();
  await expect(view.getByRole('button', { name: 'Rename work', exact: true })).toBeVisible();
});
