import { expect, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/**
 * Tagged M3-3 acceptance (§7.17 Tier 0): a pull request is recognised from its address and title,
 * `>open` builds one tab group for it and a second run jumps to it, and `!pr` reuses the open tab.
 * github.com is answered by the test: nothing leaves the machine.
 */
const PR = 'https://github.com/tags-app/tags/pull/482';
const TITLE = 'Fix stash journal by jake · Pull Request #482 · tags-app/tags';

let launched: LaunchedExtension;
let harness: Harness;

test.beforeAll(async () => {
  launched = await launchExtension(TAGGED_EXTENSION, '');
  try {
    await launched.context.route('https://github.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: `<title>${TITLE}</title>` })
    );
    harness = await openHarness(launched.context, launched.extensionId);
  } catch (error) {
    await launched.close();
    throw error;
  }
});
test.afterAll(async () => {
  await launched?.close();
});

const githubTabs = () =>
  harness.page.evaluate(async () =>
    (await chrome.tabs.query({}))
      .map((t) => t.url || t.pendingUrl || '')
      .filter((u) => u.startsWith('https://github.com/'))
  );

test('a saved pull request opens once as a group, then is jumped to', async () => {
  await harness.request('tags.tagPage', { url: PR, title: TITLE, tags: ['pr'] });
  const found = await harness.request('palette.query', { input: 'is:pr' });
  expect(found.results.map((r) => (r.kind === 'workspace' ? undefined : r.work?.label))).toEqual([
    'PR #482 · tags',
  ]);

  const command = 'open-thread:tags-app/tags#482';
  const list = await harness.request('commands.list', { filter: 'open #482' });
  expect(list.commands[0]?.id).toBe(command);
  await harness.request('commands.run', { id: command });
  await expect.poll(githubTabs).toEqual([PR]);
  expect(
    await harness.page.evaluate(async () => (await chrome.tabGroups.query({})).map((g) => g.title))
  ).toEqual(['tags#482']);

  const again = await harness.request('commands.run', { id: command });
  expect(again.summary).toMatch(/^Jumped to the @tags#482 group/);
  const jumped = await harness.request('dev.run', { kind: 'pr', id: '482' });
  expect(jumped.summary).toBe('Jumped to PR #482 · tags');
  expect(await githubTabs()).toEqual([PR]);
});
