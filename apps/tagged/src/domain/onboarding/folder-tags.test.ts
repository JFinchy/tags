import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv, OTHER_BOOKMARKS } from '../../test-support/env';
import { setAdoption } from '../bookmarks/adopt';
import { mergeDuplicates, undoMerge } from '../context/duplicates';
import { startImport, stepImport, undoImport } from '../import/job';
import { addToReading, readReadingUndo, removeFromReading, undoReading } from '../reading/store';
import { renameTag, tagPage, untagPage } from '../tags';
import { normalisedKey } from '../url-key';
import {
  continueFolderTags,
  FOLDER_BATCH,
  folderTagsStatus,
  previewFolderTags,
  purgePrivateFolderTags,
  startFolderTags,
  stepFolderTags,
  stopFolderTags,
  undoFolderTags,
} from './folder-tags';
import { isGenericFolderName } from './generic-folders';

let e: ReturnType<typeof makeEnv>;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.close());

const reading = () => ({ db: e.db, now: e.now, isPrivate: () => false });
const health = () => ({ ...reading(), api: e.api, locks: e.locks });
const deps = (db = e.db) => ({
  api: e.api,
  db,
  locks: e.locks,
  now: e.now,
  sites: e.sites,
});

const folder = async (title: string, parentId = OTHER_BOOKMARKS) =>
  (await e.api.bookmarks.create({ parentId, title })).id;
const mark = async (parentId: string, path: string) => {
  const url = `https://a.test/${path}`;
  await e.api.bookmarks.create({ parentId, title: path, url });
  return url;
};
const adoptAll = () => setAdoption(deps(), { all: true, folderIds: [] });
const tagsOf = async (url: string) => {
  const page = await e.db.pages.get(normalisedKey(url));
  const tags = await e.db.tags.bulkGet(page?.tagIds ?? []);
  return tags.map((t) => t?.name).sort();
};
const tagNames = async () => (await e.db.tags.toArray()).map((t) => t.name).sort();

/** What setup would apply if the person changed nothing. */
const ticked = async () =>
  (await previewFolderTags(deps())).filter((r) => r.ticked).map((r) => ({ ...r }));
const apply = async (choices?: Array<{ folderId: string; tag: string }>) => {
  const started = await startFolderTags(deps(), choices ?? (await ticked()));
  if (!started.ok) throw new Error(started.error);
  let state = started.state;
  while (state.status === 'running') {
    state = (await stepFolderTags(deps(), state.id)) as typeof state;
  }
  return state;
};
const undo = async () => {
  const id = (await folderTagsStatus(deps()))?.id as string;
  for (;;) {
    const out = await undoFolderTags(deps(), id);
    if (out.status !== 'undoing') return out;
  }
};

describe('generic folder names', () => {
  it.each([
    'Bookmarks bar',
    'Other Bookmarks',
    'Mobile bookmarks',
    'New folder',
    'New Folder (2)',
    'Untitled',
    'Imported',
    'Imported from Safari',
    '2024',
    '2024-01-31',
    '1/2/2024',
    'March 2023',
    'Jan 5',
    'a',
    '★',
    '  ',
  ])('%s says nothing', (name) => expect(isGenericFolderName(name)).toBe(true));
  it.each([
    'Recipes',
    'Go',
    'Marketing',
    'Mayfair',
    'Project 2024',
    'Important',
  ])('%s is a real name', (name) => expect(isGenericFolderName(name)).toBe(false));
});

describe('preview', () => {
  it('nests folders, leaves generic parents out, rolls deep ones into the third level', async () => {
    const work = await folder('Work');
    const fresh = await folder('New folder', work);
    const api = await folder('API Docs', fresh);
    const deep = await folder('Deeper', await folder('Old', api));
    for (const [i, id] of [work, fresh, api, deep].entries()) await mark(id, `${i}`);
    await mark(OTHER_BOOKMARKS, 'loose');
    await adoptAll();
    const rows = await previewFolderTags(deps());
    expect(rows.map((r) => [r.folder, r.tag, r.pages, r.ticked])).toEqual([
      ['Other bookmarks', 'Other-bookmarks', 1, false],
      ['Other bookmarks / Work', 'Work', 1, true],
      ['Other bookmarks / Work / New folder', 'Work/New-folder', 1, false],
      ['Other bookmarks / Work / New folder / API Docs', 'Work/API-Docs', 1, true],
      [
        'Other bookmarks / Work / New folder / API Docs / Old / Deeper',
        'Work/API-Docs/Old',
        1,
        true,
      ],
    ]);
  });

  it('lists only folders that are searchable, never private pages, and writes no tag', async () => {
    await e.sites.create({ pattern: 'secret.test', private: true });
    const work = await folder('Work');
    const home = await folder('Home');
    await mark(work, 'w');
    await mark(home, 'h');
    const hidden = await folder('Hidden');
    await e.api.bookmarks.create({ parentId: hidden, title: 's', url: 'https://secret.test/' });
    expect(await previewFolderTags(deps())).toEqual([]);
    await setAdoption(deps(), { all: false, folderIds: [work, hidden] });
    expect((await previewFolderTags(deps())).map((r) => r.folder)).toEqual([
      'Other bookmarks / Work',
    ]);
    expect(await e.db.tags.count()).toBe(0);
  });
});

describe('apply', () => {
  it('tags pages, uses an existing tag, and gives a page in two folders both tags', async () => {
    const work = await folder('Work');
    const read = await folder('Read later');
    const url = await mark(work, 'both');
    await mark(read, 'both');
    await tagPage(e.db, { url: 'https://other.test/' }, ['work'], e);
    await adoptAll();
    const state = await apply();
    expect(await tagsOf(url)).toEqual(['Read-later', 'work']);
    expect(await tagNames()).toEqual(['Read-later', 'work']);
    expect(state).toMatchObject({ status: 'done', done: 1, total: 1 });
    expect(state.counts).toMatchObject({ tagged: 1, added: 2 });
  });

  it('gives two folders of the same name one tag', async () => {
    const a = await folder('Recipes', await folder('2024'));
    const b = await folder('Recipes', await folder('2023'));
    const one = await mark(a, 'one');
    const two = await mark(b, 'two');
    await adoptAll();
    await apply();
    expect(await tagsOf(one)).toEqual(['Recipes']);
    expect(await tagsOf(two)).toEqual(['Recipes']);
    expect(await e.db.tags.count()).toBe(1);
  });

  it('keeps the name the person typed, cleaned, even if the folder was renamed since', async () => {
    const work = await folder('Work');
    const url = await mark(work, 'x');
    await adoptAll();
    const rows = await ticked();
    await e.api.bookmarks.update(work, { title: 'Job' });
    await apply(rows.map((r) => ({ folderId: r.folderId, tag: ' #My stuff // a/b/c ' })));
    expect(await tagsOf(url)).toEqual(['My-stuff/a/b']);
  });

  it('skips a folder that is gone, and says when there is nothing to do', async () => {
    const work = await folder('Work');
    await mark(work, 'x');
    await adoptAll();
    const rows = await ticked();
    expect(await startFolderTags(deps(), [{ folderId: 'gone', tag: 'x' }])).toMatchObject({
      ok: false,
      error: 'nothing',
    });
    expect(await startFolderTags(deps(), [{ folderId: work, tag: ' # / ' }])).toMatchObject({
      ok: false,
      error: 'nothing',
    });
    await apply(rows);
    expect(await startFolderTags(deps(), rows)).toMatchObject({ ok: false, error: 'nothing' });
  });

  it('never takes a page past 20 tags', async () => {
    const work = await folder('Work');
    const url = await mark(work, 'x');
    await adoptAll();
    const full = Array.from({ length: 20 }, (_, i) => `t${i}`);
    await tagPage(e.db, { url }, full, e);
    expect(await startFolderTags(deps(), await ticked())).toMatchObject({ error: 'nothing' });
    await untagPage(e.db, url, 't0', e);
    await apply();
    expect((await tagsOf(url)).length).toBe(20);
  });

  it('gives a page with room for one of two folder tags just one, and says so', async () => {
    const url = await mark(await folder('Work'), 'x');
    await mark(await folder('Home'), 'x');
    await adoptAll();
    const almost = Array.from({ length: 19 }, (_, i) => `t${i}`);
    await tagPage(e.db, { url }, almost, e);
    const state = await apply();
    expect((await tagsOf(url)).length).toBe(20);
    expect(state.counts).toMatchObject({ added: 1, full: 1 });
    expect(await e.db.tags.count()).toBe(20);
  });

  it('works in batches over more than 10,000 bookmarks, and Stop keeps what was done', async () => {
    const big = await folder('Big');
    for (let i = 0; i < 10_050; i += 1) await mark(big, `${i}`);
    await adoptAll();
    const started = await startFolderTags(deps(), await ticked());
    if (!started.ok) throw new Error('did not start');
    expect(started.state.total).toBe(10_050);
    const one = await stepFolderTags(deps(), started.state.id);
    expect(one).toMatchObject({ status: 'running', done: FOLDER_BATCH });
    const stopped = await stopFolderTags(deps(), started.state.id);
    expect(stopped).toMatchObject({ status: 'stopped', done: FOLDER_BATCH });
    expect(await stepFolderTags(deps(), started.state.id)).toMatchObject({ status: 'stopped' });
    const tag = await e.db.tags.toCollection().first();
    expect(
      await e.db.pages
        .where('tagIds')
        .equals(tag?.id ?? '')
        .count()
    ).toBe(FOLDER_BATCH);
    await undo();
    expect(await e.db.tags.count()).toBe(0);
  }, 60_000);

  it('a killed worker carries on from the last whole batch, and one Undo takes it all', async () => {
    const big = await folder('Big');
    for (let i = 0; i < FOLDER_BATCH + 5; i += 1) await mark(big, `${i}`);
    await adoptAll();
    const started = await startFolderTags(deps(), await ticked());
    if (!started.ok) throw new Error('did not start');
    await stepFolderTags(deps(), started.state.id);
    const reborn = deps(e.openDb());
    expect(await folderTagsStatus(reborn)).toMatchObject({ status: 'running' });
    expect(await startFolderTags(reborn, await ticked())).toMatchObject({ error: 'unfinished' });
    expect(await stepFolderTags(reborn, started.state.id)).toMatchObject({
      status: 'done',
      done: FOLDER_BATCH + 5,
    });
    expect((await undo()).status).toBe('undone');
    expect(await e.db.tags.count()).toBe(0);
    expect(await e.db.pages.filter((p) => p.tagIds.length > 0).count()).toBe(0);
    expect(await e.db.meta.where('key').startsWith('folderTags.').count()).toBe(0);
  });

  it('never writes a bookmark', async () => {
    const work = await folder('Work');
    await mark(work, 'x');
    await adoptAll();
    e.api.fake.clearLog();
    await apply();
    await undo();
    expect(
      e.api.fake.ops().filter((o) => /^bookmarks\.(create|update|move|remove)/.test(o))
    ).toEqual([]);
  });
});

describe('Undo', () => {
  async function setup(n = 1) {
    const work = await folder('Work');
    const urls: string[] = [];
    for (let i = 0; i < n; i += 1) urls.push(await mark(work, `p${i}`));
    await adoptAll();
    return { work, urls };
  }

  it('takes back exactly what it added and leaves the page as it was', async () => {
    const { urls } = await setup(2);
    const [had, fresh] = urls as [string, string];
    await tagPage(e.db, { url: had }, ['work', 'mine'], e);
    const before = await e.db.pages.get(normalisedKey(fresh));
    await tagPage(e.db, { url: had }, ['mine'], e);
    await apply();
    const out = await undo();
    expect(out).toMatchObject({ status: 'undone', counts: { removed: 1, kept: 0 } });
    expect(await tagsOf(had)).toEqual(['mine', 'work']);
    expect(await e.db.pages.get(normalisedKey(fresh))).toEqual(before);
    expect(await tagNames()).toEqual(['mine', 'work']);
  });

  it('keeps pages the person used since: tagged, untagged, or opened', async () => {
    const { urls } = await setup(3);
    const [added, opened, plain] = urls as [string, string, string];
    await apply();
    await tagPage(e.db, { url: added }, ['later'], e);
    await e.db.pages.update(normalisedKey(opened), { retrievals: 1 });
    expect(await undo()).toMatchObject({ counts: { removed: 1, kept: 2 } });
    expect(await tagsOf(added)).toEqual(['Work', 'later']);
    expect(await tagsOf(opened)).toEqual(['Work']);
    expect(await tagsOf(plain)).toEqual([]);
    expect(await tagNames()).toEqual(['Work', 'later']);
  });

  it('keeps a page put into Reading since', async () => {
    const { urls } = await setup();
    await apply();
    await addToReading(reading(), [{ url: urls[0] as string }]);
    expect(await undo()).toMatchObject({ counts: { removed: 0, kept: 1 } });
  });

  it('keeps a tag the person renamed or recoloured', async () => {
    const { urls } = await setup();
    await apply();
    await renameTag(e.db, 'Work', 'Job', e);
    expect(await undo()).toMatchObject({ counts: { removed: 0, kept: 1 } });
    expect(await tagsOf(urls[0] as string)).toEqual(['Job']);
  });

  it('one Undo covers two runs, and a page counts once', async () => {
    const { work, urls } = await setup(2);
    await apply();
    await apply([{ folderId: work, tag: 'second' }]);
    await tagPage(e.db, { url: urls[0] as string }, ['mine'], e);
    expect(await undo()).toMatchObject({ counts: { removed: 1, kept: 1 } });
    expect(await tagsOf(urls[1] as string)).toEqual([]);
    expect(await tagsOf(urls[0] as string)).toEqual(['Work', 'mine', 'second']);
  });

  it('keeps the tag for a page a merge Undo can bring back', async () => {
    const work = await folder('Work');
    const clean = await mark(work, 'm');
    const tracked = await mark(work, 'm?utm_source=x');
    // Saved by Tagged as well as bookmarked, so the two may be merged.
    await tagPage(e.db, { url: clean }, ['mine'], e);
    await tagPage(e.db, { url: tracked }, ['mine'], e);
    await adoptAll();
    await apply();
    const merged = await mergeDuplicates(health(), [clean, tracked].map(normalisedKey));
    expect(merged.status).toBe('merged');
    expect(await e.db.pages.count()).toBe(1);
    expect(await undo()).toMatchObject({ counts: { removed: 0, kept: 2 } });
    expect(await tagNames()).toEqual(['Work', 'mine']);
  });

  it('keeps the tag while a Reading removal can put its page back', async () => {
    const { urls } = await setup();
    const key = normalisedKey(urls[0] as string);
    await addToReading(reading(), [{ url: urls[0] as string }]);
    await apply();
    await removeFromReading(reading(), [key], true);
    expect(await e.db.pages.get(key)).toBeUndefined();
    expect(await undo()).toMatchObject({ counts: { removed: 0, kept: 1 } });
    const held = (await readReadingUndo(e.db))?.id as string;
    await undoReading(reading(), held);
    expect(await tagsOf(urls[0] as string)).toEqual(['Work']);
  });

  it.each([
    'folder tags first',
    'import first',
  ])('leaves an import Undo able to finish its own work (%s undone)', async (order) => {
    const url = 'https://a.test/x';
    const started = await startImport(deps(), { text: `${url} | X`, mapping: 'tag' });
    if (!started.ok) throw new Error('no import');
    await stepImport(deps(), started.state.id);
    const work = await folder('Work');
    await mark(work, 'x');
    await adoptAll();
    await apply();
    const undoTheImport = async () => {
      while ((await undoImport(deps(), started.state.id)).status === 'undoing');
    };
    if (order === 'folder tags first') {
      await undo();
      // The page is exactly as the import left it, so the import can still take it away.
      await undoTheImport();
      expect(await e.db.pages.get(normalisedKey(url))).toBeUndefined();
    } else {
      // The page was written since the import, so the import keeps it, its own tag included.
      await undoTheImport();
      expect(await tagsOf(url)).toEqual(['Work', 'onetab']);
      expect(await undo()).toMatchObject({ counts: { removed: 1, kept: 0 } });
      expect(await tagsOf(url)).toEqual(['onetab']);
    }
    expect(await tagNames()).toEqual(order === 'folder tags first' ? [] : ['onetab']);
  });

  it('forgets a site that turned private, and says how many pages it left', async () => {
    const work = await folder('Work');
    await mark(work, 'x');
    await e.api.bookmarks.create({ parentId: work, title: 's', url: 'https://secret.test/' });
    await adoptAll();
    await apply();
    await e.sites.create({ pattern: 'secret.test', private: true });
    await purgePrivateFolderTags(deps(), (url) => e.sites.isPrivateUrl(url));
    const stored = await e.db.meta.where('key').startsWith('folderTags.').toArray();
    expect(JSON.stringify(stored)).not.toContain('secret.test');
    expect(await undo()).toMatchObject({ counts: { removed: 1, left: 1 } });
  });

  it('an expired id does nothing', async () => {
    await setup();
    await apply();
    expect(await undoFolderTags(deps(), 'other')).toEqual({ status: 'expired' });
    expect(await e.db.tags.count()).toBe(1);
  });
});

describe('after review R1', () => {
  const two = async (n = FOLDER_BATCH + 5) => {
    const big = await folder('Big');
    for (let i = 0; i < n; i += 1) await mark(big, `${i}`);
    await adoptAll();
    const started = await startFolderTags(deps(), await ticked());
    if (!started.ok) throw new Error('did not start');
    await stepFolderTags(deps(), started.state.id);
    return started.state.id;
  };

  it('a stopped run can be continued from where it was', async () => {
    const id = await two();
    await stopFolderTags(deps(), id);
    expect(await continueFolderTags(deps(), id)).toMatchObject({
      status: 'running',
      done: FOLDER_BATCH,
    });
    expect(await stepFolderTags(deps(), id)).toMatchObject({
      status: 'done',
      done: FOLDER_BATCH + 5,
    });
    expect(await continueFolderTags(deps(), id)).toMatchObject({ status: 'done' });
    expect((await undo()).status).toBe('undone');
    expect(await e.db.tags.count()).toBe(0);
  });

  it('reads the tag list once per batch, not once per page', async () => {
    const big = await folder('Big');
    for (let i = 0; i < 20; i += 1) await mark(big, `${i}`);
    await adoptAll();
    const started = await startFolderTags(deps(), await ticked());
    if (!started.ok) throw new Error('did not start');
    let reads = 0;
    const count = <T>(x: T) => {
      reads += 1;
      return x;
    };
    e.db.tags.hook('reading', count);
    await stepFolderTags(deps(), started.state.id);
    e.db.tags.hook('reading').unsubscribe(count);
    expect(reads).toBeLessThan(40);
  });

  it('a page tagged by two runs counts once', async () => {
    const work = await folder('Work');
    await mark(work, 'x');
    await adoptAll();
    await apply();
    const rows = await previewFolderTags(deps());
    const state = await apply(
      rows.filter((r) => r.tag === 'Work').map((r) => ({ ...r, tag: 'Job' }))
    );
    expect(state.counts).toMatchObject({ tagged: 1, added: 2 });
  });

  it('counts a page whose bookmark got another address as kept', async () => {
    const work = await folder('Work');
    const url = await mark(work, 'x');
    await adoptAll();
    await apply();
    const from = await e.db.pages.get(normalisedKey(url));
    if (!from) throw new Error('no page');
    // What the bookmark sync does with an edited address: the record moves to the new key.
    await e.db.pages.delete(from.key);
    await e.db.pages.put({ ...from, key: 'https://a.test/y', url: 'https://a.test/y' });
    expect(await undo()).toMatchObject({ counts: { removed: 0, kept: 1 } });
    expect(await tagNames()).toEqual(['Work']);
  });

  it('does not tick a top folder, whatever Chrome calls it', async () => {
    await mark(OTHER_BOOKMARKS, 'loose');
    await adoptAll();
    const real = e.api.bookmarks.getChildren.bind(e.api.bookmarks);
    e.api.bookmarks.getChildren = async (id) =>
      (await real(id)).map((n) =>
        n.id === OTHER_BOOKMARKS ? { ...n, title: 'Autres favoris' } : n
      );
    const [row] = await previewFolderTags(deps());
    expect(row).toMatchObject({ tag: 'Autres-favoris', ticked: false });
  });

  it('a site turned private leaves the planned pages', async () => {
    const big = await folder('Big');
    await mark(big, 'x');
    await e.api.bookmarks.create({ parentId: big, title: 's', url: 'https://secret.test/' });
    await adoptAll();
    await startFolderTags(deps(), await ticked());
    await purgePrivateFolderTags(deps(), (url) => url.includes('secret.test'));
    const stored = await e.db.meta.where('key').startsWith('folderTags.').toArray();
    expect(JSON.stringify(stored)).not.toContain('secret.test');
  });

  it('a batch leaves alone a site turned private after the start', async () => {
    const big = await folder('Big');
    await e.api.bookmarks.create({ parentId: big, title: 's', url: 'https://secret.test/' });
    await adoptAll();
    const started = await startFolderTags(deps(), await ticked());
    if (!started.ok) throw new Error('did not start');
    await e.sites.create({ pattern: 'secret.test', private: true });
    await stepFolderTags(deps(), started.state.id);
    expect(await tagsOf('https://secret.test/')).toEqual([]);
  });

  it('Undo does not write the page of a site now private', async () => {
    const big = await folder('Big');
    await e.api.bookmarks.create({ parentId: big, title: 's', url: 'https://secret.test/' });
    await adoptAll();
    await apply();
    await e.sites.create({ pattern: 'secret.test', private: true });
    const before = await e.db.pages.get(normalisedKey('https://secret.test/'));
    expect(await undo()).toMatchObject({ counts: { removed: 0, left: 1 } });
    expect(await e.db.pages.get(normalisedKey('https://secret.test/'))).toEqual(before);
  });

  it('keeps a tag a workspace now names', async () => {
    const work = await folder('Work');
    await mark(work, 'x');
    await adoptAll();
    await apply();
    await e.db.workspaces.add({
      id: 'w',
      key: 'w',
      name: 'w',
      include: ['Work'],
      exclude: [],
    } as never);
    await undo();
    expect(await tagNames()).toEqual(['Work']);
  });
});
