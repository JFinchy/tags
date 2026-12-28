import { expect, type Page, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { TAGGED_EXTENSION } from './support/tagged-fixtures';

/**
 * The setup in real Chromium: from the tab a new install opens, through every step, over real
 * bookmarks and tabs; then the folder tags taken back with one Undo. Pages are served by
 * Playwright, so nothing leaves the machine.
 */
let launched: LaunchedExtension;
let harness: Harness;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  launched = await launchExtension(TAGGED_EXTENSION);
  try {
    await launched.context.route('https://*.setup.test/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<title>${new URL(route.request().url()).pathname}</title><p>page</p>`,
      })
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

/** Every bookmark and folder as `parent > title url`, to show nothing was rewritten. */
const tree = () =>
  harness.page.evaluate(async () => {
    const out: string[] = [];
    const walk = (nodes: chrome.bookmarks.BookmarkTreeNode[]) => {
      for (const n of nodes) {
        out.push(`${n.parentId} > ${n.title} ${n.url ?? ''}`);
        walk(n.children ?? []);
      }
    };
    walk(await chrome.bookmarks.getTree());
    return out;
  });

/** The names of the tags that exist (a parent shown only for its children is not one). */
const tags = async () =>
  (await harness.request('tags.tree', {})).rows.filter((r) => r.isTag).map((r) => r.name);

const setupPage = () =>
  launched.context.pages().find((p) => p.url().endsWith('/tagged.html#setup')) as Page;

test('a new install walks through the whole setup', async () => {
  await harness.page.evaluate(async () => {
    const folder = async (title: string, parentId = '2') =>
      (await chrome.bookmarks.create({ parentId, title })).id;
    const work = await folder('Work');
    const api = await folder('API', work);
    const fresh = await folder('New folder');
    const add = (parentId: string, host: string, path: string) =>
      chrome.bookmarks.create({
        parentId,
        title: path,
        url: `https://${host}.setup.test/${path}`,
      });
    await add(work, 'docs', 'roadmap');
    await add(api, 'docs', 'reference');
    await add(fresh, 'blog', 'misc');
  });
  for (const path of ['one', 'two']) {
    const tab = await launched.context.newPage();
    await tab.goto(`https://docs.setup.test/${path}`);
  }
  await harness.page.evaluate(async () => {
    await chrome.windows.create({
      url: ['https://news.setup.test/a', 'https://news.setup.test/b'],
      focused: false,
    });
  });
  const before = await tree();

  await expect.poll(() => setupPage() !== undefined, { message: 'no setup tab' }).toBe(true);
  const page = setupPage();
  await page.bringToFront();
  await page.reload();
  const heading = page.getByRole('heading', { level: 1 });
  const next = page.getByRole('button', { name: 'Next' });

  await expect(heading).toHaveText('Welcome to Tagged');
  await expect(page.getByTestId('setup-counts')).toContainText('Bookmarked web pages3');
  await expect(page.getByTestId('setup-counts')).toContainText('Folders3');
  await next.click();

  await expect(heading).toBeFocused();
  await expect(heading).toHaveText('Your bookmarks');
  await page.getByLabel('All bookmarks').check();
  // Looking at the folder tags adds what is ticked to search first.
  await page.getByRole('button', { name: 'Show folder tags' }).click();
  await expect(page.getByTestId('adopt-progress')).toContainText('Indexed 3 bookmarks');
  await expect(page.getByLabel('Tag for Other bookmarks / Work / API')).toHaveValue('Work/API');
  await expect(page.getByLabel('Tag the pages in Other bookmarks / New folder')).not.toBeChecked();
  await page.getByRole('button', { name: 'Add tags from 2 folders' }).click();
  await expect(page.getByTestId('folder-tags-job')).toContainText('2 tags added to 2 pages.');

  // Closing the tab partway loses nothing: the banner brings the person back to this step.
  await page.close();
  const again = await launched.context.newPage();
  await again.goto(`chrome-extension://${launched.extensionId}/tagged.html`);
  await again.getByRole('button', { name: 'Resume setup' }).click();
  const title = again.getByRole('heading', { level: 1 });
  const forward = again.getByRole('button', { name: 'Next' });
  await expect(title).toHaveText('Your bookmarks');
  await expect(again.getByTestId('folder-tags-job')).toContainText('2 tags added to 2 pages.');
  await forward.click();

  await expect(title).toHaveText('Your open tabs');
  await expect(again.getByRole('radio', { name: /This window only/ })).toBeChecked();
  await again.getByRole('radio', { name: /All 2 windows/ }).check();
  await again.getByRole('button', { name: 'Suggest groups' }).click();
  await again.getByRole('button', { name: 'Make tab groups' }).click();
  await expect(again.getByTestId('tidy-view')).toContainText(
    'Grouped 4 tabs into 2 groups in 2 windows'
  );
  await expect(again.getByTestId('setup-snapshot')).toContainText('Snapshot saved');
  expect(await harness.page.evaluate(async () => (await chrome.tabGroups.query({})).length)).toBe(
    2
  );
  await forward.click();

  await expect(title).toHaveText('Coming from another extension?');
  await forward.click();
  await expect(title).toHaveText('Try it');
  await expect(again.getByTestId('setup-shortcut')).toContainText(/The shortcut is (⌥T|Alt\+T)/);
  await again.getByRole('searchbox').fill('roadmap');
  await expect(again.getByRole('list', { name: 'Found' })).toContainText('roadmap');
  await forward.click();
  await expect(title).toHaveText('Shelf, if you want it');
  await again.getByRole('button', { name: 'Leave it off' }).click();

  const summary = again.getByTestId('setup-summary');
  await expect(summary).toContainText('All of them.');
  await expect(summary).toContainText('2 tags added to 2 pages.');
  await expect(summary).toContainText('Grouped 4 tabs');
  await expect(summary).toContainText('Off.');
  expect((await harness.shelfState()).settings.enabled).toBe(false);
  await again.getByRole('button', { name: 'Finish' }).click();
  await expect(again.getByTestId('setup-view')).toHaveCount(0);
  await expect(again.getByTestId('setup-banner')).toHaveCount(0);
  expect(await tree()).toEqual(before);
  await again.close();
});

test('one Undo takes back the folder tags, and no bookmark changes', async () => {
  const before = await tree();
  expect((await tags()).sort()).toEqual(['Work', 'Work/API']);
  const page = await launched.context.newPage();
  await page.goto(`chrome-extension://${launched.extensionId}/tagged.html#settings`);
  await page.getByRole('button', { name: 'Undo folder tags' }).click();
  await expect(page.getByTestId('folder-tags-note')).toContainText('tags taken back from 2 pages');
  expect(await tags()).toEqual([]);
  expect(await tree()).toEqual(before);

  await page.getByRole('button', { name: 'Run setup again' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome to Tagged');
  await page.close();
});
