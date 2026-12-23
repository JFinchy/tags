import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv, OTHER_BOOKMARKS } from '../../test-support/env';
import { stashTabs } from '../stash';
import { ensureShelfFolder, ensureTaggedFolder } from '../stash/folder';
import { tagPage } from '../tags';
import { normalisedKey } from '../url-key';
import { folderTree, loadSelection, readProgress, setAdoption } from './index';

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.close());

const deps = () => ({
  api: e.api,
  db: e.db,
  now: e.now,
  sites: e.sites,
  yieldNow: async () => undefined,
});
const mk = (parentId: string, title: string, url?: string) =>
  e.api.bookmarks.create({ parentId, title, ...(url ? { url } : {}) });
const page = (u: string) => e.db.pages.get(normalisedKey(u));

/** A tree like a real profile: nesting, duplicates, a bookmarklet, a non-ASCII title. */
async function buildTree() {
  const reading = await mk('1', 'Reading');
  const deep = await mk(reading.id, 'Deep');
  const other = await mk(OTHER_BOOKMARKS, 'Other stuff');
  await mk(reading.id, 'Alpha', 'https://alpha.test/');
  await mk(reading.id, 'Alpha again', 'https://alpha.test/');
  await mk(reading.id, 'bookmarklet', 'javascript:alert(1)');
  await mk(reading.id, 'データ', 'https://data.test/日本語');
  await mk(deep.id, 'Nested', 'https://nested.test/');
  await mk(other.id, 'Elsewhere', 'https://elsewhere.test/');
  return { reading, deep, other };
}

/** The tree outside Tagged, comparable: ids, titles, urls, parents, indexes. */
async function treeSnapshot() {
  const out: unknown[] = [];
  const walk = async (id: string) => {
    for (const n of await e.api.bookmarks.getChildren(id)) {
      if (n.title === 'Tagged' && n.parentId === OTHER_BOOKMARKS) continue;
      out.push({ id: n.id, title: n.title, url: n.url, parentId: n.parentId, index: n.index });
      if (n.url === undefined) await walk(n.id);
    }
  };
  await walk('0');
  return out;
}

describe('adopting bookmarks of private sites', () => {
  it('creates no page row for a private site, and leaves the bookmark itself alone', async () => {
    await e.sites.ready();
    await e.sites.create({ pattern: 'secret.test', private: true });
    const reading = await mk('1', 'Reading');
    const secret = await mk(reading.id, 'Secret', 'https://secret.test/inbox');
    await mk(reading.id, 'Public', 'https://public.test/');
    const before = await treeSnapshot();
    const { result } = await setAdoption(deps(), { all: false, folderIds: [reading.id] });
    expect(result).toMatchObject({ added: 1, skipped: 1 });
    expect(await page('https://secret.test/inbox')).toBeUndefined();
    expect(await page('https://public.test/')).toBeDefined();
    expect(await treeSnapshot()).toEqual(before);
    expect((await e.api.bookmarks.get(secret.id)).url).toBe('https://secret.test/inbox');
  });
});

describe('adopting existing bookmarks', () => {
  it('indexes the chosen folders (nested), skips bookmarklets, counts duplicates, and changes nothing in the tree', async () => {
    const { reading } = await buildTree();
    const before = await treeSnapshot();
    e.api.fake.clearLog();
    const { result } = await setAdoption(deps(), { all: false, folderIds: [reading.id] });
    expect(result).toMatchObject({ added: 3, skipped: 1, duplicates: 1, scanned: 5 });
    expect((await page('https://alpha.test/'))?.source).toBe('adopted');
    expect((await page('https://data.test/日本語'))?.title).toBe('データ');
    expect(await page('https://nested.test/')).toBeDefined();
    expect(await page('https://elsewhere.test/')).toBeUndefined();
    expect(await treeSnapshot()).toEqual(before);
    // Read-only: not one create, update, move or remove.
    expect(
      e.api.fake.ops().filter((o) => /^bookmarks\.(create|update|move|remove)/.test(o))
    ).toEqual([]);
  });

  it('"All bookmarks" covers every top-level folder but not the Tagged tree', async () => {
    await buildTree();
    const tagged = await ensureTaggedFolder(e.api, e.db);
    await mk(tagged, 'Mine', 'https://tagged-own.test/');
    await setAdoption(deps(), { all: true, folderIds: [] });
    expect(await page('https://elsewhere.test/')).toBeDefined();
    expect(await page('https://alpha.test/')).toBeDefined();
    expect(await page('https://tagged-own.test/')).toBeUndefined();
  });

  it('is idempotent: a second run adds nothing and rewrites nothing', async () => {
    const { reading } = await buildTree();
    await setAdoption(deps(), { all: false, folderIds: [reading.id] });
    const first = await e.db.pages.toArray();
    const { result } = await setAdoption(deps(), { all: false, folderIds: [reading.id] });
    expect(result.added).toBe(0);
    expect(await e.db.pages.toArray()).toEqual(first);
  });

  it('keeps an existing stashed/tagged record, its tags and its Tagged-tree bookmark id', async () => {
    const { reading } = await buildTree();
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const own = await mk(tagged, 'Alpha', 'https://alpha.test/');
    await tagPage(e.db, { url: 'https://alpha.test/', bookmarkId: own.id }, ['mine'], e);
    await setAdoption(deps(), { all: false, folderIds: [reading.id] });
    const p = await page('https://alpha.test/');
    expect(p?.bookmarkId).toBe(own.id);
    expect(p?.source).toBeUndefined();
    expect(p?.tagIds).toHaveLength(1);
  });

  it('tagging an adopted page writes only to IndexedDB', async () => {
    const { reading } = await buildTree();
    await setAdoption(deps(), { all: false, folderIds: [reading.id] });
    const before = await treeSnapshot();
    e.api.fake.clearLog();
    await tagPage(e.db, { url: 'https://alpha.test/' }, ['read-later'], e);
    expect(e.api.fake.ops().filter((o) => o.startsWith('bookmarks.'))).toEqual([]);
    expect(await treeSnapshot()).toEqual(before);
    expect((await page('https://alpha.test/'))?.source).toBe('adopted');
  });

  it('stashing an adopted URL makes its own bookmark in Tagged and leaves the original alone', async () => {
    const { reading } = await buildTree();
    await setAdoption(deps(), { all: false, folderIds: [reading.id] });
    const original = (await e.api.bookmarks.search({ url: 'https://nested.test/' }))[0];
    const before = await treeSnapshot();
    const tab = e.api.fake.addTab({ url: 'https://nested.test/', title: 'Nested' });
    await stashTabs(e.api, e.db, [tab], { now: e.now, locks: e.locks });
    expect(await treeSnapshot()).toEqual(before);
    const p = await page('https://nested.test/');
    expect(p?.source).toBeUndefined(); // now a page Tagged owns
    expect(p?.bookmarkId).not.toBe(original?.id);
    expect((await e.api.bookmarks.get(p?.bookmarkId as string)).parentId).not.toBe(
      original?.parentId
    );
  });

  it('un-adopting removes empty adopted records, keeps tagged ones (pointer cleared), never touches bookmarks', async () => {
    const { reading, other } = await buildTree();
    await setAdoption(deps(), { all: false, folderIds: [reading.id, other.id] });
    await tagPage(e.db, { url: 'https://alpha.test/' }, ['keep'], e);
    await e.db.pages.update(normalisedKey('https://nested.test/'), { retrievals: 4 });
    const before = await treeSnapshot();
    const { result } = await setAdoption(deps(), { all: false, folderIds: [other.id] });
    expect(result.removed).toBe(3); // alpha (kept, detached), nested (kept), data (deleted)
    expect(await page('https://data.test/日本語')).toBeUndefined();
    expect((await page('https://alpha.test/'))?.bookmarkId).toBeUndefined();
    expect((await page('https://alpha.test/'))?.tagIds).toHaveLength(1);
    expect(await page('https://nested.test/')).toBeDefined();
    expect(await page('https://elsewhere.test/')).toBeDefined();
    expect(await treeSnapshot()).toEqual(before);
    await setAdoption(deps(), { all: false, folderIds: [] });
    expect(await page('https://elsewhere.test/')).toBeUndefined();
  });

  it('a chosen folder that was deleted drops out of the selection quietly', async () => {
    const { reading, other } = await buildTree();
    await setAdoption(deps(), { all: false, folderIds: [reading.id, other.id] });
    await e.api.bookmarks.removeTree(other.id);
    const sel = await loadSelection(e.api, e.db);
    expect(sel.folderIds).toEqual([reading.id]);
    const { result } = await setAdoption(deps(), {
      all: false,
      folderIds: [reading.id, 'gone-999'],
    });
    expect(result.droppedFolders).toBe(1);
  });

  it('indexes in chunks of 500 and reports progress, ending idle', async () => {
    const big = await mk('1', 'Big');
    for (let i = 0; i < 1250; i += 1) await mk(big.id, `b${i}`, `https://big.test/${i}`);
    const seen: Array<[number, number]> = [];
    let yields = 0;
    const { result } = await setAdoption(
      {
        ...deps(),
        yieldNow: async () => {
          yields += 1;
          const p = readProgress(e.db);
          seen.push([p.done, p.total]);
        },
      },
      { all: false, folderIds: [big.id] }
    );
    expect(result.added).toBe(1250);
    expect(seen).toEqual([
      [500, 1250],
      [1000, 1250],
      [1250, 1250],
    ]);
    expect(yields).toBe(3);
    expect(readProgress(e.db)).toEqual({ state: 'idle', done: 0, total: 0 });
  });

  it('the folder tree lists folders only, and never the Tagged tree', async () => {
    await buildTree();
    await ensureTaggedFolder(e.api, e.db);
    const tree = await folderTree(e.api, e.db);
    const names = (n: { title: string; children: unknown[] }): string[] => [
      n.title,
      ...(n.children as never[]).flatMap(names),
    ];
    const all = tree.flatMap(names);
    expect(all).toContain('Deep');
    expect(all).not.toContain('Tagged');
    expect(all).not.toContain('Alpha');
  });
});

describe('the Tagged tree is never adopted', () => {
  it('folder ids that are the Tagged folder, the Shelf folder or inside the tree are ignored', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const shelf = await ensureShelfFolder(e.api, e.db);
    const inner = await mk(tagged, 'Inner');
    await mk(tagged, 'Saved', 'https://saved.test/');
    await mk(shelf, 'Shelved', 'https://shelved.test/');
    await mk(inner.id, 'Deep', 'https://deep.test/');
    const reading = await mk('1', 'Reading');
    await mk(reading.id, 'R', 'https://r.test/');
    const { selection } = await setAdoption(deps(), {
      all: false,
      folderIds: [tagged, shelf, inner.id, reading.id],
    });
    expect(selection.folderIds).toEqual([reading.id]);
    expect((await loadSelection(e.api, e.db)).folderIds).toEqual([reading.id]);
    expect(await e.db.pages.count()).toBe(1);
    expect(await page('https://r.test/')).toMatchObject({ source: 'adopted' });
    expect(await page('https://saved.test/')).toBeUndefined();
  });

  it('a stored Shelf folder id is ignored even when that folder is not under the Tagged folder', async () => {
    await ensureTaggedFolder(e.api, e.db);
    const odd = await mk('1', 'Odd shelf');
    await mk(odd.id, 'O', 'https://odd.test/');
    await e.db.meta.put({ key: 'shelfFolderId', value: odd.id });
    const { selection } = await setAdoption(deps(), { all: false, folderIds: [odd.id] });
    expect(selection.folderIds).toEqual([]);
    expect(await page('https://odd.test/')).toBeUndefined();
  });

  it('"All bookmarks" skips the Tagged tree', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const shelf = await ensureShelfFolder(e.api, e.db);
    await mk(tagged, 'Saved', 'https://saved.test/');
    await mk(shelf, 'Shelved', 'https://shelved.test/');
    const reading = await mk('1', 'Reading');
    await mk(reading.id, 'R', 'https://r.test/');
    await setAdoption(deps(), { all: true, folderIds: [] });
    expect((await e.db.pages.toArray()).map((p) => p.url)).toEqual(['https://r.test/']);
  });
});
