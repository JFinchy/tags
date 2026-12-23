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
 * M4-1 acceptance (§7.8): a workspace opens as a tab group, exclude wins and shows why, a second
 * open jumps to the group, and a page that is already open is never duplicated.
 */
let site: LocalSite;
let launched: LaunchedExtension;
let harness: Harness;

test.beforeAll(async () => {
  site = await startLocalSite();
  launched = await launchExtension(TAGGED_EXTENSION, '', { noViewportEmulation: true });
  harness = await openHarness(launched.context, launched.extensionId);
});
test.afterAll(async () => {
  await launched?.close();
  await site?.close();
});

const tabsWith = (u: string) =>
  harness.page.evaluate(
    async (target) =>
      (await chrome.tabs.query({})).filter((t) => (t.url || t.pendingUrl) === target).length,
    u
  );
const groups = () =>
  harness.page.evaluate(async () =>
    (await chrome.tabGroups.query({})).map((g) => ({ title: g.title, color: g.color as string }))
  );

test('workspace: exclude wins, opens a group, jumps on the second open, no duplicates', async () => {
  const url = (p: string) => `${site.origin}/${p}`;
  const [kept, open, old] = [url('kept'), url('already'), url('old')];
  for (const [target, tags] of [
    [kept, ['demo']],
    [open, ['demo']],
    [old, ['demo', 'old']],
  ] as const) {
    await harness.request('tags.tagPage', { url: target, tags: [...tags] });
  }
  await harness.page.evaluate(async (u) => {
    await chrome.tabs.create({ url: u, active: false });
  }, open);
  await expect.poll(() => tabsWith(open)).toBe(1);

  const view = await launched.context.newPage();
  await view.goto(`chrome-extension://${launched.extensionId}/tagged.html#workspaces`);
  await view.getByRole('button', { name: 'New workspace' }).click();
  const editor = view.getByRole('form', { name: 'Workspace editor' });
  await editor.getByLabel('Name').fill('demo-space');
  await editor.getByLabel('Include tags').fill('demo');
  await editor.getByLabel('Exclude tags').fill('old');
  await expect(editor.getByText('bumped because #old')).toBeVisible();
  await editor.getByRole('button', { name: 'Save' }).click();

  const card = view.getByRole('article', { name: 'demo-space' });
  await expect(card.getByText('bumped because #old')).toBeVisible();
  await card.getByRole('button', { name: 'Open as group' }).click();
  await expect.poll(() => tabsWith(kept)).toBe(1);
  await expect.poll(groups).toEqual([{ title: 'demo-space', color: 'blue' }]);
  expect(await tabsWith(old)).toBe(0);
  expect(await tabsWith(open)).toBe(1);
  await view.bringToFront();
  await expect(card.getByRole('button', { name: /open in .* jump/ })).toBeVisible();

  await card.getByRole('button', { name: 'Jump to group' }).click();
  await expect(view.getByText('Jumped to the @demo-space group')).toBeVisible();
  expect(await tabsWith(kept)).toBe(1);
  expect(await groups()).toHaveLength(1);
});

test('workspace: a group that merely shares the title is never linked, renamed or recoloured', async () => {
  const url = `${site.origin}/mine`;
  const match = `${site.origin}/match`;
  await harness.request('tags.tagPage', { url: match, tags: ['shared-title'] });
  const groupId = await harness.page.evaluate(async (u) => {
    const tab = await chrome.tabs.create({ url: u, active: false });
    const id = await chrome.tabs.group({ tabIds: tab.id as number });
    await chrome.tabGroups.update(id, { title: 'twin', color: 'red' });
    return id;
  }, url);

  const view = await launched.context.newPage();
  await view.goto(`chrome-extension://${launched.extensionId}/tagged.html#workspaces`);
  await view.getByRole('button', { name: 'New workspace' }).click();
  const editor = view.getByRole('form', { name: 'Workspace editor' });
  await editor.getByLabel('Name').fill('twin');
  await editor.getByLabel('Include tags').fill('shared-title');
  await editor.getByRole('button', { name: 'Save' }).click();
  const card = view.getByRole('article', { name: 'twin' });
  await expect(card.getByRole('button', { name: 'Link to workspace' })).toBeVisible();

  // Opening makes Tagged's own group; an edit then recolours only that one.
  await card.getByRole('button', { name: 'Open as group' }).click();
  await expect.poll(() => tabsWith(match)).toBe(1);
  await view.bringToFront();
  await card.getByRole('button', { name: 'Edit' }).click();
  await editor.getByLabel('Name').fill('twin-renamed');
  await editor.getByLabel('Colour').selectOption('green');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect.poll(groups).toContainEqual({ title: 'twin-renamed', color: 'green' });
  expect(
    await harness.page.evaluate(async (id) => {
      const g = await chrome.tabGroups.get(id);
      return { title: g.title, color: g.color as string };
    }, groupId)
  ).toEqual({ title: 'twin', color: 'red' });
});
