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
 * Tagged M2-2b "Data" acceptance in real Chromium: adopting existing bookmarks without changing
 * the tree, export -> reset -> import, `#tags` in titles, and the deleted Tagged folder coming
 * back. One browser, tests run in order; Chrome's bookmark API is driven from the harness page.
 */
test.describe.configure({ mode: 'serial' });

let site: LocalSite;
let launched: LaunchedExtension;
let harness: Harness;

test.beforeAll(async () => {
  site = await startLocalSite();
  launched = await launchExtension(TAGGED_EXTENSION);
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

interface Node {
  id: string;
  title: string;
  url?: string;
  parentId?: string;
  index?: number;
  children?: Node[];
}

/** Everything outside the Tagged folder: ids, titles, urls, parents, indexes. Dates are ignored. */
const treeOutsideTagged = (): Promise<unknown[]> =>
  harness.page.evaluate(async () => {
    const [root] = await chrome.bookmarks.getTree();
    const out: unknown[] = [];
    const taggedId = (await chrome.storage.local.get(null)) && undefined;
    void taggedId;
    const walk = (n: chrome.bookmarks.BookmarkTreeNode, underOther: boolean) => {
      for (const c of n.children ?? []) {
        if (underOther && c.title === 'Tagged' && !c.url) continue; // the Tagged tree is ours
        out.push({ id: c.id, title: c.title, url: c.url, parentId: c.parentId, index: c.index });
        walk(c, c.id === '2');
      }
    };
    walk(root as chrome.bookmarks.BookmarkTreeNode, false);
    return out;
  });

const mkBookmark = (parentId: string, title: string, url?: string): Promise<Node> =>
  harness.page.evaluate(
    ([p, t, u]) =>
      chrome.bookmarks.create({ parentId: p, title: t, ...(u ? { url: u } : {}) }) as Promise<Node>,
    [parentId, title, url] as [string, string, string | undefined]
  );

async function openSitePage(path: string): Promise<{ page: Page; tabId: number; url: string }> {
  const url = `${site.origin}${path}`;
  const page = await launched.context.newPage();
  await page.goto(url);
  await harness.page.bringToFront();
  const tabId = await harness.page.evaluate(
    async (u) =>
      ((await chrome.tabs.query({})).find((t) => (t.url || t.pendingUrl) === u)?.id as number) ??
      -1,
    url
  );
  return { page, tabId, url };
}

async function stashPath(path: string) {
  const opened = await openSitePage(path);
  const reply = await harness.request('stash.tabs', { tabIds: [opened.tabId] });
  expect(reply.stashed).toBe(1);
  await opened.page.close().catch(() => undefined);
  return opened.url;
}

const bookmarkFor = (url: string) =>
  harness.page.evaluate(
    async (u) => (await chrome.bookmarks.search({ url: u })) as unknown as Node[],
    url
  );

const archiveRows = async (input: string) =>
  (await harness.request('palette.query', { input })).results.flatMap((r) =>
    r.kind === 'archive'
      ? [{ url: r.page.url, tags: [...r.tagNames].sort(), title: r.page.title }]
      : []
  );

test('adopting existing bookmarks never changes the bookmark tree (acceptance)', async () => {
  // A real tree: nested folders, duplicates, a bookmarklet, a non-ASCII title.
  const reading = await mkBookmark('1', 'E2E Reading');
  const deep = await mkBookmark(reading.id, 'Deep');
  const other = await mkBookmark('2', 'E2E Other');
  await mkBookmark(reading.id, 'Alpha', `${site.origin}/adopt-alpha`);
  await mkBookmark(reading.id, 'Alpha again', `${site.origin}/adopt-alpha`);
  await mkBookmark(reading.id, 'bookmarklet', 'javascript:void(0)');
  await mkBookmark(reading.id, '日本語のページ', `${site.origin}/adopt-nihongo`);
  await mkBookmark(deep.id, 'Nested page', `${site.origin}/adopt-nested`);
  await mkBookmark(other.id, 'Unadopted', `${site.origin}/adopt-unadopted`);
  const snapshot = await treeOutsideTagged();
  expect(snapshot.length).toBeGreaterThanOrEqual(9); // the tree we built, plus Chrome's own roots

  const set = await harness.request('adopt.set', { all: false, folderIds: [reading.id] });
  expect(set.result).toMatchObject({ added: 3, skipped: 1, duplicates: 1 });

  // Search finds them (and not what was not adopted).
  expect((await archiveRows('adopt-nested')).map((r) => r.url)).toEqual([
    `${site.origin}/adopt-nested`,
  ]);
  expect((await archiveRows('日本語')).length).toBe(1);
  expect(await archiveRows('adopt-unadopted')).toEqual([]);

  // `#tags` in titles is ON while adopted pages are tagged (IndexedDB only): the adopted
  // bookmarks must never be retitled, whether the tag lands before or after the toggle.
  await harness.request('tags.tagPage', {
    url: `${site.origin}/adopt-nested`,
    title: 'Nested page',
    tags: ['adopted-tag'],
  });
  await harness.request('settings.set', { section: 'tags', patch: { titleTags: true } });
  await harness.request('tags.tagPage', {
    url: `${site.origin}/adopt-nihongo`,
    title: '日本語のページ',
    tags: ['adopted-after'],
  });
  await harness.request('tags.tagPage', {
    url: `${site.origin}/adopt-nested`,
    title: 'Nested page',
    tags: ['adopted-later'],
  });
  expect(await treeOutsideTagged()).toEqual(snapshot);
  await harness.request('settings.set', { section: 'tags', patch: { titleTags: false } });

  // Stash an adopted URL: it gets its own bookmark in Tagged.
  const stashedUrl = await stashPath('/adopt-alpha');
  const copies = await bookmarkFor(stashedUrl);
  expect(copies.length).toBe(3); // the two originals and the stash's own

  // Export -> reset -> import, then the Shelf sweep.
  const exported = await harness.request('data.export', {});
  expect(await harness.request('data.reset', { confirm: 'reset' })).toMatchObject({
    status: 'reset',
  });
  const imported = await harness.request('data.import', {
    json: exported.json,
    includeSettings: false,
  });
  expect(imported).toMatchObject({ ok: true });
  // A real Shelf sweep that really shelves a tab (the harness clock jumps 25 hours).
  const t0 = Date.now();
  const shelfUrl = `${site.origin}/adopt-shelf-me`;
  await openSitePage('/adopt-shelf-me');
  await harness.request('shelf.settings.set', { patch: { enabled: true } });
  await harness.runShelfSweep(); // the first sweep of a session closes nothing
  await harness.setNow(t0);
  await harness.shelfKeepAlive();
  expect(await harness.runShelfSweep()).toMatchObject({ status: 'ok', shelved: 0 });
  await harness.setNow(t0 + 25 * 60 * 60_000);
  await harness.shelfKeepAlive();
  const swept = await harness.runShelfSweep();
  expect(swept).toMatchObject({ status: 'ok', failed: 0 });
  expect(swept.shelved).toBeGreaterThanOrEqual(1);
  expect((await bookmarkFor(shelfUrl)).length).toBe(1);
  await harness.request('shelf.settings.set', { patch: { enabled: false } });
  await harness.setNow(t0);

  // Give the observers a moment to settle, then compare.
  await expect
    .poll(async () => JSON.stringify(await treeOutsideTagged()), { timeout: 5000 })
    .toBe(JSON.stringify(snapshot));
  expect(await treeOutsideTagged()).toEqual(snapshot);
});

test('export -> reset -> import round-trips search results, tags and retrieval counts', async () => {
  const urlA = `${site.origin}/rt-a`;
  const urlB = `${site.origin}/rt-b`;
  await harness.request('tags.tagPage', {
    url: urlA,
    title: 'Round A',
    tags: ['rt-one', 'rt-two'],
  });
  await harness.request('tags.tagPage', { url: urlB, title: 'Round B', tags: ['rt-one'] });
  const hit = (await harness.request('palette.query', { input: 'rt-a' })).results.find(
    (r) => r.kind === 'archive'
  );
  const key = (hit?.kind === 'archive' ? hit.page.key : '') as string;
  const opened = await harness.request('results.open', { target: { kind: 'archive', key } });
  expect(opened.kind).toBe('archive');
  // The reply can arrive before the navigation commits.
  const page = () => launched.context.pages().find((p) => p.url() === urlA);
  await expect.poll(() => !!page()).toBe(true);
  await page()?.close();

  const before = {
    a: await archiveRows('rt-'),
    tag: await archiveRows('#rt-one'),
    week: (await harness.request('retrieval.stats', {})).thisWeek,
  };
  expect(before.a.length).toBe(2);
  expect(before.week).toBeGreaterThanOrEqual(1);

  // The same builder the Export button uses; nothing is downloaded.
  const exported = await harness.request('data.export', {});
  expect(exported.filename).toMatch(/^tagged-export-\d{4}-\d{2}-\d{2}\.json$/);
  expect(JSON.parse(exported.json).pages.some((p: { url: string }) => p.url === urlA)).toBe(true);

  expect(await harness.request('data.reset', { confirm: 'reset' })).toMatchObject({
    status: 'reset',
  });
  expect(await archiveRows('rt-a')).toEqual([]);
  expect((await harness.request('retrieval.stats', {})).thisWeek).toBe(0);

  expect(
    await harness.request('data.import', { json: exported.json, includeSettings: false })
  ).toMatchObject({ ok: true });
  expect({
    a: await archiveRows('rt-'),
    tag: await archiveRows('#rt-one'),
    week: (await harness.request('retrieval.stats', {})).thisWeek,
  }).toEqual(before);

  // Importing the same file again changes nothing.
  await harness.request('data.import', { json: exported.json, includeSettings: false });
  expect(await archiveRows('rt-')).toEqual(before.a);
});

test('#tags in titles: written on, a manual edit in Chrome parses back, off restores the title', async () => {
  const url = await stashPath('/tt-page');
  await harness.request('tags.tagPage', { url, tags: ['alpha'] });
  await harness.request('settings.set', { section: 'tags', patch: { titleTags: true } });
  const [bm] = await bookmarkFor(url);
  await expect.poll(async () => (await bookmarkFor(url))[0]?.title).toBe('Page /tt-page #alpha');

  // The user edits the title in the bookmark manager: tags follow.
  await harness.page.evaluate(
    ([id]) => chrome.bookmarks.update(id as string, { title: 'Page /tt-page #alpha #beta' }),
    [bm?.id]
  );
  await expect.poll(async () => (await archiveRows('#beta')).map((r) => r.url)).toEqual([url]);
  await expect.poll(async () => (await archiveRows('#alpha')).length).toBe(1);

  // Turning it off puts the clean title back, and the tags stay in Tagged.
  await harness.request('settings.set', { section: 'tags', patch: { titleTags: false } });
  await expect.poll(async () => (await bookmarkFor(url))[0]?.title).toBe('Page /tt-page');
  expect((await archiveRows('#beta')).length).toBe(1);
});

test('deleting the Tagged folder: it is recreated with its pages and the notice shows once', async () => {
  const urls = [await stashPath('/del-a'), await stashPath('/del-b')];
  const before = await harness.dump();
  expect(before.folderId).toBeTruthy();
  await harness.page.evaluate((id) => chrome.bookmarks.removeTree(id as string), before.folderId);

  await expect
    .poll(async () => (await harness.dump()).bookmarks.map((b) => b.url).sort(), {
      timeout: 10_000,
    })
    .toEqual(expect.arrayContaining(urls));
  const after = await harness.dump();
  expect(after.folderId).toBeTruthy();
  expect(after.folderId).not.toBe(before.folderId);
  const notice = (await harness.request('data.notice', {})).notice;
  expect(notice?.text).toMatch(/^Tagged folder was deleted\. Recreated it with \d+ pages\.$/);

  // The Reset above forgot which interface was chosen.
  await harness.page.evaluate(() => chrome.storage.local.set({ 'ui.next': false }));
  const app = await launched.context.newPage();
  await app.goto(`chrome-extension://${launched.extensionId}/tagged.html`);
  await expect(app.getByTestId('notice')).toContainText('Recreated it with');
  await app.getByRole('button', { name: 'Dismiss' }).click();
  await expect.poll(async () => (await harness.request('data.notice', {})).notice).toBeNull();
  await app.reload();
  await expect(app.getByRole('combobox').first()).toBeVisible();
  await expect(app.getByTestId('notice')).toHaveCount(0);

  // The Settings Data card is real, not a placeholder.
  await app.goto(`chrome-extension://${launched.extensionId}/tagged.html#settings`);
  await expect(app.getByText('Include bookmarks in search')).toBeVisible();
  await expect(app.getByRole('button', { name: 'Export' })).toBeVisible();
  await app.close();
});
