import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeEnv, taggedFolderChildren } from '../../test-support/env';
import { createBookmarkSync } from '../bookmarks/sync';
import { TITLES_LOCK } from '../bookmarks/title-sync';
import { UNDO_META_KEY } from '../bulk/close';
import { MERGE_UNDO_KEY, mergeDuplicates, readMergeUndos, undoMerge } from '../context/duplicates';
import { resetData } from '../data/reset';
import { GROUP_UNDO_META_KEY } from '../groups/arrange';
import { addToReading, removeFromReading, undoReading } from '../reading/store';
import { updateSection } from '../settings';
import { purgePrivateState } from '../sites/purge';
import { ROUTE_STATE_KEY } from '../sites/routing';
import { stashTabs } from '../stash/stash';
import { listTags, renameTag, setColor, tagPage, untagPage } from '../tags';
import { normalisedKey } from '../url-key';
import { saveWorkspace } from '../workspaces/store';
import type { Workspace } from '../workspaces/types';
import {
  IMPORT_BATCH,
  type ImporterDeps,
  importStatus,
  isUnfinishedImportBookmark,
  type PreviewRequest,
  previewImport,
  purgePrivateImport,
  startImport,
  stepImport,
  stopImport,
  undoImport,
} from './job';

let e: ReturnType<typeof makeEnv>;
let deps: ImporterDeps;
beforeEach(async () => {
  e = makeEnv();
  await e.sites.ready();
  deps = { api: e.api, db: e.db, locks: e.locks, now: e.now, sites: e.sites };
});
afterEach(() => {
  vi.restoreAllMocks();
  e.close();
});

const toby = (lists: Record<string, Array<[string, string]>>): PreviewRequest => ({
  mapping: 'tag',
  text: JSON.stringify({
    lists: Object.entries(lists).map(([title, cards]) => ({
      title,
      cards: cards.map(([url, t]) => ({ url, title: t })),
    })),
  }),
});
const many = (n: number): PreviewRequest =>
  toby({ many: Array.from({ length: n }, (_, i) => [`https://m.test/${i}`, `Page ${i}`]) });

async function start(request: PreviewRequest) {
  const out = await startImport(deps, request);
  if (!out.ok) throw new Error(out.error);
  return out.state.id;
}
async function finish(id: string) {
  for (let i = 0; i < 500; i += 1) {
    const state = await stepImport(deps, id);
    if (state?.status !== 'running') return state;
  }
  throw new Error('did not finish');
}
const run = async (request: PreviewRequest) => {
  const id = await start(request);
  return { id, state: await finish(id) };
};
async function undo(id: string) {
  for (let i = 0; i < 500; i += 1) {
    const out = await undoImport(deps, id);
    if (out.status !== 'undoing') return out;
  }
  throw new Error('did not finish');
}
const urls = async () => (await taggedFolderChildren(e)).flatMap((n) => (n.url ? [n.url] : []));
const pageAt = async (url: string) => e.db.pages.get(normalisedKey(url));
const namesOf = async (url: string) => {
  const page = await pageAt(url);
  return (await e.db.tags.bulkGet(page?.tagIds ?? [])).map((t) => t?.name).sort();
};
const everything = async () => ({
  pages: (await e.db.pages.toArray()).sort((a, b) => a.key.localeCompare(b.key)),
  tags: (await listTags(e.db)).map((t) => t.name),
  bookmarks: (await urls()).sort(),
  workspaces: (await e.db.workspaces.toArray()).map((w) => w.name),
});

/** An existing saved page with its own title, note and tag, bookmarked. */
async function existing(url = 'https://old.test/') {
  await tagPage(e.db, { url, title: 'My title' }, ['mine'], { now: e.now });
  await e.db.pages.update(normalisedKey(url), { note: 'my note' });
}

// Batches of 100 take a while on a busy machine.
describe('import', { timeout: 60_000 }, () => {
  it('previews without writing anything', async () => {
    await existing();
    const before = await everything();
    const out = await previewImport(
      deps,
      toby({
        L: [
          ['https://old.test/', 'Other'],
          ['https://new.test/', 'N'],
          ['chrome://x', 'c'],
        ],
      })
    );
    expect(out).toMatchObject({
      ok: true,
      format: 'toby',
      newPages: 1,
      alreadySaved: 1,
      toUpdate: 1,
      newTags: 1,
      tagNames: ['L'],
      sample: ['Other', 'N'],
    });
    expect(out.ok && out.skipped.browser).toBe(1);
    expect(await everything()).toEqual(before);
    expect(await importStatus(deps)).toBeNull();
  });

  it('saves bookmarked, tagged pages; existing ones keep title and note and only gain tags', async () => {
    await existing();
    const { state } = await run(
      toby({
        L: [
          ['https://old.test/', 'Other'],
          ['https://new.test/', 'N'],
        ],
      })
    );
    expect(state).toMatchObject({ status: 'done', counts: { added: 1, updated: 1 } });
    expect(await pageAt('https://old.test/')).toMatchObject({
      title: 'My title',
      note: 'my note',
    });
    expect(await namesOf('https://old.test/')).toEqual(['L', 'mine']);
    const added = await pageAt('https://new.test/');
    expect((await e.api.bookmarks.get(added?.bookmarkId as string)).url).toBe('https://new.test/');
    expect((await urls()).sort()).toEqual(['https://new.test/', 'https://old.test/']);
  });

  it('adds nothing the second time, and keeps the first Undo', async () => {
    const request = toby({ L: [['https://new.test/', 'N']] });
    const { id } = await run(request);
    const before = await everything();
    expect(await startImport(deps, request)).toMatchObject({ ok: false, error: 'nothing' });
    expect(await everything()).toEqual(before);
    expect((await importStatus(deps))?.id).toBe(id);
  });

  it('never stores a private site', async () => {
    await e.sites.create({ pattern: 'bank.test', private: true });
    await run(
      toby({ Secrets: [['https://bank.test/a', 'Money']], L: [['https://ok.test/', 'o']] })
    );
    const stored = JSON.stringify([await e.db.meta.toArray(), await everything()]);
    expect(stored).not.toContain('bank.test');
    expect(stored).not.toContain('Secrets');
  });

  it('skips a site that turns private between batches, and forgets its addresses', async () => {
    const request = toby({
      L: [
        ...Array.from(
          { length: IMPORT_BATCH },
          (_, i) => [`https://m.test/${i}`, 't'] as [string, string]
        ),
        ['https://late.test/', 'late'],
      ],
    });
    const id = await start(request);
    await stepImport(deps, id);
    await e.sites.create({ pattern: 'late.test', private: true });
    const state = await finish(id);
    expect(state?.counts).toMatchObject({ added: IMPORT_BATCH, private: 1 });
    expect(await urls()).not.toContain('https://late.test/');
  });

  it('drops a newly private address from the pending items and the Undo record', async () => {
    const id = await start(many(IMPORT_BATCH + 5));
    await stepImport(deps, id);
    await purgePrivateImport(deps, (url) => url.startsWith('https://m.test/'));
    expect(JSON.stringify(await e.db.meta.toArray())).not.toContain('m.test');
  });

  it('works in batches and stops between them, keeping what is in', async () => {
    const id = await start(many(IMPORT_BATCH * 2 + 1));
    expect(await stepImport(deps, id)).toMatchObject({ done: IMPORT_BATCH, status: 'running' });
    expect(await startImport(deps, many(3))).toMatchObject({ ok: false, error: 'unfinished' });
    expect(await stopImport(deps, id)).toMatchObject({ status: 'stopped', done: IMPORT_BATCH });
    expect(await stepImport(deps, id)).toMatchObject({ done: IMPORT_BATCH });
    expect(await urls()).toHaveLength(IMPORT_BATCH);
    // Running it again takes the rest, once.
    await run(many(IMPORT_BATCH * 2 + 1));
    expect(new Set(await urls()).size).toBe(IMPORT_BATCH * 2 + 1);
    expect(await urls()).toHaveLength(IMPORT_BATCH * 2 + 1);
  });

  it('records a bookmark that failed as not imported, and takes it on the next run', async () => {
    e.api.fake.failNext('bookmarks.create', 'quota', { skip: 1 });
    // skip 1: the first create is the Tagged folder.
    const request = toby({
      L: [
        ['https://a.test/', 'a'],
        ['https://b.test/', 'b'],
      ],
    });
    const { state } = await run(request);
    expect(state?.counts).toMatchObject({ added: 1, failed: 1 });
    expect(await pageAt('https://a.test/')).toBeUndefined();
    await run(request);
    expect((await urls()).sort()).toEqual(['https://a.test/', 'https://b.test/']);
  });

  it('keeps hashtags in imported titles as text when tags are written into titles', async () => {
    await updateSection(e.api, 'tags', { titleTags: true } as never);
    await tagPage(e.db, { url: 'https://old.test/', title: 'Saved #clip' }, ['mine'], {
      now: e.now,
    });
    const id = await start(
      toby({
        L: [
          ['https://a.test/', 'Video #shorts'],
          ['https://old.test/', 'x'],
        ],
      })
    );
    // The bookmark observer can reach the new bookmarks before they are retitled.
    const real = e.locks.request;
    let titles = 0;
    const retitle = vi.spyOn(e.locks, 'request').mockImplementation((name, fn) => {
      if (name === TITLES_LOCK && titles++ > 0) return Promise.reject(new Error('not yet'));
      return real(name, fn);
    });
    await expect(stepImport(deps, id)).rejects.toThrow();
    retitle.mockRestore();
    await createBookmarkSync({ ...deps }).reconcile();
    expect(await namesOf('https://a.test/')).toEqual(['L']);
    expect(await namesOf('https://old.test/')).toEqual(['L', 'mine']);
    expect((await pageAt('https://old.test/'))?.title).toBe('Saved #clip');
  });

  it('makes workspaces when asked, without touching one with that name', async () => {
    const mine = await saveWorkspace(
      e.db,
      { name: 'Taken', color: 'red', include: ['z'], exclude: [] },
      1
    );
    const request: PreviewRequest = {
      ...toby({ Taken: [['https://a.test/', 'a']], Fresh: [['https://b.test/', 'b']] }),
      mapping: 'workspace',
    };
    const { id } = await run(request);
    expect(await e.db.workspaces.get(mine.id)).toEqual(mine);
    expect((await e.db.workspaces.toArray()).map((w) => [w.name, w.include]).sort()).toEqual([
      ['Fresh', ['Fresh']],
      ['Taken', ['z']],
    ]);
    await undo(id);
    expect((await e.db.workspaces.toArray()).map((w) => w.name)).toEqual(['Taken']);
  });

  it('makes workspaces for pages that are all saved and tagged already', async () => {
    const request = toby({ Fresh: [['https://b.test/', 'b']] });
    await run(request);
    await run({ ...request, mapping: 'workspace' });
    expect((await e.db.workspaces.toArray()).map((w) => w.name)).toEqual(['Fresh']);
  });
});

/** Runs one step in a worker that dies after `creates` bookmarks, or at its final write. */
async function dieDuringStep(id: string, creates: number) {
  const real = e.api.bookmarks.create.bind(e.api.bookmarks);
  let made = 0;
  let dead = false;
  const create = vi.spyOn(e.api.bookmarks, 'create').mockImplementation(async (props) => {
    if (props.url !== undefined && made++ >= creates) dead = true;
    if (dead) throw new Error('dead');
    return real(props);
  });
  const commit = vi.spyOn(e.db, 'transaction').mockImplementation((() => {
    throw new Error('dead');
  }) as never);
  await expect(stepImport(deps, id)).rejects.toThrow();
  create.mockRestore();
  commit.mockRestore();
}

describe('a crash', () => {
  const request = toby({
    L: [
      ['https://a.test/', 'a'],
      ['https://b.test/', 'b'],
      ['https://old.test/', 'x'],
    ],
  });

  for (const creates of [0, 1, 2, 3]) {
    it(`after ${creates} bookmarks loses nothing, makes nothing twice and can still be undone`, async () => {
      await existing();
      const before = await everything();
      const id = await start(request);
      await dieDuringStep(id, creates);
      const state = await finish(id);
      expect(state?.counts).toMatchObject({ added: 2, updated: 1, failed: 0 });
      expect((await urls()).sort()).toEqual([
        'https://a.test/',
        'https://b.test/',
        'https://old.test/',
      ]);
      await undo(id);
      const after = await everything();
      expect(after.bookmarks).toEqual(before.bookmarks);
      expect(after.tags).toEqual(before.tags);
      expect(after.pages.map((p) => [p.url, p.title, p.note, p.tagIds])).toEqual(
        before.pages.map((p) => [p.url, p.title, p.note, p.tagIds])
      );
    });
  }

  it('claims its own bookmarks even after the observer indexed them', async () => {
    const id = await start(request);
    await dieDuringStep(id, 3);
    const sync = createBookmarkSync({
      api: e.api,
      db: e.db,
      locks: e.locks,
      now: e.now,
      sites: e.sites,
    });
    await sync.reconcile();
    await finish(id);
    for (const page of await e.db.pages.toArray()) expect(page.bookmarkId).toBeDefined();
    await undo(id);
    expect(await urls()).toEqual([]);
    expect(await e.db.pages.count()).toBe(0);
  });

  it('during Undo leaves nothing behind once Undo is run again', async () => {
    await existing();
    const before = await everything();
    const id = await start(request);
    await finish(id);
    const commit = vi.spyOn(e.db, 'transaction').mockImplementation((() => {
      throw new Error('dead');
    }) as never);
    await expect(undoImport(deps, id)).rejects.toThrow();
    commit.mockRestore();
    await undo(id);
    const after = await everything();
    expect(after.bookmarks).toEqual(before.bookmarks);
    expect(after.pages.map((p) => [p.url, p.tagIds])).toEqual(
      before.pages.map((p) => [p.url, p.tagIds])
    );
  });

  it('Undo on a half-done batch takes all of it back', async () => {
    const id = await start(request);
    await dieDuringStep(id, 1);
    await undo(id);
    expect(await urls()).toEqual([]);
    expect(await e.db.pages.count()).toBe(0);
    expect(await e.db.tags.count()).toBe(0);
  });
});

describe('Undo', { timeout: 60_000 }, () => {
  const request = toby({
    L: [
      ['https://a.test/', 'a'],
      ['https://b.test/', 'b'],
      ['https://c.test/', 'c'],
      ['https://d.test/', 'd'],
      ['https://old.test/', 'x'],
    ],
  });

  it('removes only what the import added and nobody changed', async () => {
    await existing();
    const { id } = await run(request);
    await tagPage(e.db, { url: 'https://a.test/' }, ['kept'], { now: e.now });
    await e.db.pages.update(normalisedKey('https://b.test/'), { note: 'mine now' });
    const c = (await pageAt('https://c.test/'))?.bookmarkId as string;
    await e.api.bookmarks.update(c, { title: 'renamed' });
    await tagPage(e.db, { url: 'https://old.test/' }, ['later'], { now: e.now });
    const out = await undo(id);
    expect(out).toMatchObject({ status: 'undone', counts: { removed: 1, kept: 4 } });
    expect((await urls()).sort()).toEqual([
      'https://a.test/',
      'https://b.test/',
      'https://c.test/',
      'https://old.test/',
    ]);
    expect(await pageAt('https://d.test/')).toBeUndefined();
    expect(await namesOf('https://a.test/')).toEqual(['L', 'kept']);
    expect(await namesOf('https://old.test/')).toEqual(['L', 'later', 'mine']);
    expect(await pageAt('https://old.test/')).toMatchObject({ title: 'My title', note: 'my note' });
    expect(await undoImport(deps, id)).toEqual({ status: 'expired' });
  });

  it('keeps a page whose tag was taken off and nothing else was left of the import', async () => {
    const { id } = await run(toby({ L: [['https://a.test/', 'a']] }));
    await untagPage(e.db, 'https://a.test/', 'L', { now: e.now });
    await undo(id);
    expect(await pageAt('https://a.test/')).toBeDefined();
  });

  it('keeps a page whose tag was renamed since', async () => {
    const { id } = await run(toby({ L: [['https://a.test/', 'a']] }));
    await renameTag(e.db, 'L', 'Mine', { now: () => 1 });
    await e.db.pages.update(normalisedKey('https://a.test/'), {
      updatedAt: (await pageAt('https://a.test/'))?.updatedAt,
    });
    await undo(id);
    expect(await namesOf('https://a.test/')).toEqual(['Mine']);
    expect(await urls()).toEqual(['https://a.test/']);
  });

  it('leaves a bookmark that was moved out of the Tagged folder', async () => {
    const { id } = await run(toby({ L: [['https://a.test/', 'a']] }));
    const bookmarkId = (await pageAt('https://a.test/'))?.bookmarkId as string;
    await e.api.bookmarks.move(bookmarkId, { parentId: '1' });
    await undo(id);
    expect((await e.api.bookmarks.get(bookmarkId)).parentId).toBe('1');
    expect(await pageAt('https://a.test/')).toBeDefined();
  });

  it('takes back a large import batch by batch', async () => {
    const { id } = await run(many(IMPORT_BATCH * 2 + 1));
    expect(await undoImport(deps, id)).toMatchObject({ status: 'undoing' });
    await undo(id);
    expect(await urls()).toEqual([]);
    expect(await e.db.pages.count()).toBe(0);
    expect(await e.db.tags.count()).toBe(0);
    expect(await e.db.meta.where('key').startsWith('importers.').count()).toBe(0);
  });

  it('is forgotten on reset', async () => {
    await run(many(2));
    await resetData({ api: e.api, db: e.db, locks: e.locks });
    expect(await importStatus(deps)).toBeNull();
  });
});

/** Runs one step in a worker that makes its bookmarks and dies before the final write. */
const dieAtCommit = (id: string) => dieDuringStep(id, Number.POSITIVE_INFINITY);

const observe = () =>
  createBookmarkSync({
    api: e.api,
    db: e.db,
    locks: e.locks,
    now: e.now,
    sites: e.sites,
  }).reconcile();

async function stash(url: string, title: string) {
  const tab = e.api.fake.addTab({ url, title });
  e.api.fake.addTab({ url: 'https://stays.test/', title: 'stays' });
  const out = await stashTabs(e.api, e.db, [tab], { locks: e.locks, now: e.now });
  expect(out).toMatchObject({ stashed: 1, alreadySaved: 1 });
}

/** A page written after the batch started is someone else's, with its bookmark (B1). */
describe('a page written since an interrupted batch', () => {
  const url = 'https://a.test/';
  const request = toby({ L: [[url, 'Export title']] });
  const after = {
    step: async (id: string) => void (await finish(id)),
    stop: async (id: string) => void (await stopImport(deps, id)),
    undo: async () => undefined,
  };

  for (const title of ['Export title', 'Live tab title']) {
    for (const [name, resume] of Object.entries(after)) {
      it(`keeps the bookmark of a stashed tab: ${title}, then ${name}, then Undo`, async () => {
        const id = await start(request);
        await dieAtCommit(id);
        await stash(url, title);
        await resume(id);
        expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 1 } });
        expect(await urls()).toEqual([url]);
        const page = await pageAt(url);
        expect(page?.title).toBe(title);
        expect((await e.api.bookmarks.get(page?.bookmarkId as string)).url).toBe(url);
      });
    }
  }

  it('keeps the bookmark a saved page got back by being stashed', async () => {
    await existing(url);
    const id = await start(request);
    await dieAtCommit(id);
    await stash(url, 'Live tab title');
    await undo(id);
    expect(await urls()).toEqual([url]);
  });

  it('keeps the bookmark of a tab whose stash is still in the journal', async () => {
    const id = await start(request);
    await dieAtCommit(id);
    await e.db.pendingClose.put({
      key: 's|1',
      sessionId: 's',
      tabId: 1,
      normalisedUrl: normalisedKey(url),
      url,
      title: 'Export title',
      reason: 'stash',
      status: 'bookmarked',
      createdAt: e.now(),
      updatedAt: e.now(),
    });
    await undo(id);
    expect(await urls()).toEqual([url]);
  });

  it('keeps one stashed after the import ended, even if its record was never written', async () => {
    const { id } = await run(request);
    await e.db.pendingClose.put({
      key: 's|1',
      sessionId: 's',
      tabId: 1,
      normalisedUrl: normalisedKey(url),
      url,
      title: 'Export title',
      reason: 'stash',
      status: 'bookmarked',
      createdAt: e.now(),
      updatedAt: e.now(),
    });
    expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 1 } });
    expect(await urls()).toEqual([url]);
  });

  it('keeps a page whose stash was journalled at commit, even once the journal is clear', async () => {
    const id = await start(request);
    await dieAtCommit(id);
    await e.db.pendingClose.put({
      key: 's|1',
      sessionId: 's',
      tabId: 1,
      normalisedUrl: normalisedKey(url),
      url,
      title: 'Export title',
      reason: 'stash',
      status: 'bookmarked',
      createdAt: e.now(),
      updatedAt: e.now(),
    });
    await finish(id);
    await e.db.pendingClose.clear();
    expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 1 } });
    expect(await urls()).toEqual([url]);
  });

  it('does not claim someone else’s bookmark of the same address with another title', async () => {
    const id = await start(request);
    await dieDuringStep(id, 0);
    const folder = (await e.api.bookmarks.getChildren('2')).find((n) => n.title === 'Tagged');
    await e.api.bookmarks.create({ parentId: folder?.id as string, title: 'Theirs', url });
    await finish(id);
    // Not claimed: only the page record the import wrote goes.
    expect(await undo(id)).toMatchObject({ counts: { removed: 1, kept: 0 } });
    expect((await taggedFolderChildren(e)).map((n) => n.title)).toEqual(['Theirs']);
  });

  it('knows its own bookmark by the saved id even if it was renamed meanwhile', async () => {
    const id = await start(request);
    await dieAtCommit(id);
    const [made] = await taggedFolderChildren(e);
    await e.api.bookmarks.update(made?.id as string, { title: 'renamed' });
    await finish(id);
    expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 1 } });
    expect((await taggedFolderChildren(e)).map((n) => n.title)).toEqual(['renamed']);
  });

  /** The worker dies right after making the first bookmark, before its id is saved. */
  async function dieBeforeSavingId(id: string) {
    const real = e.db.meta.put.bind(e.db.meta);
    let creating = false;
    const create = e.api.bookmarks.create.bind(e.api.bookmarks);
    const made = vi.spyOn(e.api.bookmarks, 'create').mockImplementation(async (props) => {
      const node = await create(props);
      creating = props.url !== undefined;
      return node;
    });
    const put = vi.spyOn(e.db.meta, 'put').mockImplementation(((row: never) => {
      if (creating) throw new Error('dead');
      return real(row);
    }) as never);
    await expect(stepImport(deps, id)).rejects.toThrow();
    put.mockRestore();
    made.mockRestore();
  }

  it('claims its own bookmark when the worker died before saving the id', async () => {
    const id = await start(request);
    await dieBeforeSavingId(id);
    expect(await urls()).toEqual([url]);
    await finish(id);
    await undo(id);
    expect(await urls()).toEqual([]);
  });

  it('saves a claimed id at once, so that dying again does not lose it', async () => {
    const id = await start(many(3));
    await dieBeforeSavingId(id);
    const [own] = await taggedFolderChildren(e);
    // Dies again before the next row is begun, so no later write carries the claimed id along.
    const real = e.db.meta.put.bind(e.db.meta);
    const put = vi.spyOn(e.db.meta, 'put').mockImplementation(((row: { key: string }) => {
      if (row.key === 'importers.next') throw new Error('dead');
      return real(row as never);
    }) as never);
    await expect(stepImport(deps, id)).rejects.toThrow();
    put.mockRestore();
    const saved = (await e.db.meta.get('importers.made'))?.value as { ids: object };
    expect(Object.values(saved.ids)).toContain(own?.id);
    await undo(id);
    expect(await urls()).toEqual([]);
  });

  for (const creates of ['no', 'one'] as const) {
    it(`does not claim a hand-made bookmark for a row not reached (${creates} row begun)`, async () => {
      const id = await start(
        toby({
          L: [
            [url, 'Export title'],
            ['https://b.test/', 'B'],
          ],
        })
      );
      if (creates === 'one') {
        // Dies inside the first create: nothing at all is written after that.
        const real = e.db.meta.put.bind(e.db.meta);
        let dead = false;
        const made = e.api.bookmarks.create.bind(e.api.bookmarks);
        const create = vi.spyOn(e.api.bookmarks, 'create').mockImplementation(async (props) => {
          if (props.url === undefined) return made(props);
          dead = true;
          throw new Error('dead');
        });
        const put = vi.spyOn(e.db.meta, 'put').mockImplementation(((row: never) => {
          if (dead) throw new Error('dead');
          return real(row);
        }) as never);
        await expect(stepImport(deps, id)).rejects.toThrow();
        put.mockRestore();
        create.mockRestore();
      } else {
        // Dies with the batch recorded and nothing begun.
        const real = e.api.bookmarks.getChildren.bind(e.api.bookmarks);
        const dead = vi.spyOn(e.api.bookmarks, 'getChildren').mockImplementation(async (x) => {
          if (await e.db.meta.get('importers.batch.0')) throw new Error('dead');
          return real(x);
        });
        await expect(stepImport(deps, id)).rejects.toThrow();
        dead.mockRestore();
      }
      const folder =
        (await e.api.bookmarks.getChildren('2')).find((n) => n.title === 'Tagged') ??
        (await e.api.bookmarks.create({ parentId: '2', title: 'Tagged' }));
      await e.db.meta.put({ key: 'taggedFolderId', value: folder.id });
      const theirs =
        creates === 'one' ? { url: 'https://b.test/', title: 'B' } : { url, title: 'Export title' };
      const mine = await e.api.bookmarks.create({ parentId: folder.id, ...theirs });
      // Not one of the import's: the observer may index it as usual.
      expect(await isUnfinishedImportBookmark(e.db, mine)).toBe(false);
      await finish(id);
      await undo(id);
      expect(await urls()).toEqual([theirs.url]);
    });
  }

  it('remembers each bookmark id the moment it is made', async () => {
    const id = await start(many(3));
    await dieDuringStep(id, 2);
    const ids = (await taggedFolderChildren(e)).map((n) => n.id);
    const saved = (await e.db.meta.get('importers.made'))?.value as { ids: object };
    expect(Object.values(saved.ids)).toEqual(ids);
  });
});

describe('the bookmark observer during an interrupted batch', () => {
  it('leaves the import’s own bookmarks to the import, hashtags and all (N3)', async () => {
    await updateSection(e.api, 'tags', { titleTags: true } as never);
    const id = await start(toby({ L: [['https://a.test/', 'Video #shorts']] }));
    await dieAtCommit(id);
    await observe();
    expect(await e.db.pages.count()).toBe(0);
    await finish(id);
    expect(await namesOf('https://a.test/')).toEqual(['L']);
    await undo(id);
    expect(await e.db.pages.count()).toBe(0);
    expect(await urls()).toEqual([]);
  });

  it('still indexes one of them once it was renamed, and Undo keeps it', async () => {
    const id = await start(toby({ L: [['https://a.test/', 'a']] }));
    await dieAtCommit(id);
    const [made] = await taggedFolderChildren(e);
    await e.api.bookmarks.update(made?.id as string, { title: 'mine' });
    await observe();
    expect((await pageAt('https://a.test/'))?.title).toBe('mine');
    await finish(id);
    await undo(id);
    expect(await urls()).toEqual(['https://a.test/']);
  });
});

describe('a bad row', () => {
  it('counts as failed and never blocks Step, Stop or Undo', async () => {
    const real = e.db.pages.put.bind(e.db.pages);
    vi.spyOn(e.db.pages, 'put').mockImplementation(((page: { url: string }) => {
      if (page.url === 'https://bad.test/') throw new Error('unwritable');
      return real(page as never);
    }) as never);
    const request = toby({
      L: [
        ['https://a.test/', 'a'],
        ['https://bad.test/', 'bad'],
      ],
    });
    const { id, state } = await run(request);
    expect(state).toMatchObject({ status: 'done', counts: { added: 1, failed: 1 } });
    expect(await undo(id)).toMatchObject({ status: 'undone', counts: { removed: 1 } });
  });

  it('a name with nothing in it does not wedge the job', async () => {
    const { id, state } = await run(toby({ '# #': [['https://a.test/', 'A']] }));
    expect(state).toMatchObject({ status: 'done', counts: { added: 1, failed: 0 } });
    await undo(id);
    expect(await urls()).toEqual([]);
  });
});

describe('Undo on a page saved before the import (B4)', () => {
  const url = 'https://old.test/';
  const request = toby({ L: [[url, 'x']] });

  it('keeps every tag after the user merged their own tag into the imported one', async () => {
    await existing(url);
    const { id } = await run(request);
    await renameTag(e.db, 'mine', 'L', { now: e.now });
    expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 1 } });
    expect(await namesOf(url)).toEqual(['L']);
  });

  it('keeps a tag taken off and put back by hand', async () => {
    await existing(url);
    const { id } = await run(request);
    await untagPage(e.db, url, 'L', { now: e.now });
    await tagPage(e.db, { url }, ['L'], { now: e.now });
    expect(await undo(id)).toMatchObject({ counts: { kept: 1 } });
    expect(await namesOf(url)).toEqual(['L', 'mine']);
  });

  it('takes the tags off an unchanged page and counts nothing as kept', async () => {
    await existing(url);
    const { id } = await run(request);
    expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 0 } });
    expect(await namesOf(url)).toEqual(['mine']);
  });

  it('keeps an imported tag renamed without touching the page', async () => {
    await existing(url);
    const { id } = await run(request);
    const seen = (await pageAt(url))?.updatedAt as number;
    await renameTag(e.db, 'L', 'Theirs', { now: e.now });
    await e.db.pages.update(normalisedKey(url), { updatedAt: seen });
    expect(await undo(id)).toMatchObject({ counts: { kept: 1 } });
    expect(await namesOf(url)).toEqual(['Theirs', 'mine']);
  });
});

describe('Undo counts', () => {
  it('stay right wherever the worker dies (N5)', async () => {
    const request = toby({
      L: [
        ['https://a.test/', 'a'],
        ['https://b.test/', 'b'],
        ['https://old.test/', 'x'],
      ],
    });
    await existing();
    for (let dieAt = 1; dieAt <= 7; dieAt += 1) {
      const { id } = await run(request);
      const real = e.db.transaction.bind(e.db) as (...a: unknown[]) => never;
      let calls = 0;
      const spy = vi.spyOn(e.db, 'transaction').mockImplementation(((...args: unknown[]) => {
        calls += 1;
        if (calls >= dieAt) throw new Error('dead');
        return real(...args);
      }) as never);
      await undo(id).catch(() => undefined);
      spy.mockRestore();
      const out = await undo(id);
      if (out.status === 'undone') {
        expect(out.counts, `died at ${dieAt}`).toMatchObject({ removed: 2, kept: 0 });
      }
      expect(await urls()).toEqual([]);
      expect(await namesOf('https://old.test/')).toEqual(['mine']);
      expect(await e.db.pages.count()).toBe(1);
    }
  });

  it('say how many pages of now-private sites were left (N4)', async () => {
    const { id } = await run(
      toby({
        L: [
          ['https://a.test/', 'a'],
          ['https://late.test/x', 'x'],
          ['https://late.test/y', 'y'],
        ],
      })
    );
    await e.sites.create({ pattern: 'late.test', private: true });
    await purgePrivateImport(deps, (u) => e.sites.isPrivateUrl(u));
    expect(await undo(id)).toMatchObject({ counts: { removed: 1, left: 2 } });
    expect(await urls()).toHaveLength(2);
  });
});

describe('running the same file again (N1)', { timeout: 60_000 }, () => {
  const total = IMPORT_BATCH + 50;

  it('after Stop, one Undo still takes back both runs', async () => {
    const first = await start(many(total));
    await stepImport(deps, first);
    await stopImport(deps, first);
    const { id, state } = await run(many(total));
    expect(state?.counts).toMatchObject({ added: 50, unchanged: IMPORT_BATCH });
    expect(await undo(id)).toMatchObject({ counts: { removed: total, kept: 0 } });
    expect(await urls()).toEqual([]);
    expect(await e.db.pages.count()).toBe(0);
    expect(await e.db.tags.count()).toBe(0);
  });

  it('after a failed link, Undo still knows the first run and its workspaces', async () => {
    e.api.fake.failNext('bookmarks.create', 'quota', { skip: 1 });
    const request: PreviewRequest = {
      ...toby({
        L: [
          ['https://a.test/', 'a'],
          ['https://b.test/', 'b'],
        ],
      }),
      mapping: 'workspace',
    };
    await run(request);
    const { id } = await run(request);
    expect(await undo(id)).toMatchObject({ counts: { removed: 2 } });
    expect(await everything()).toEqual({ pages: [], tags: [], bookmarks: [], workspaces: [] });
  });

  it('counts a kept page once, however many runs touched it', async () => {
    const request = toby({
      L: [
        ['https://a.test/', 'A'],
        ['https://b.test/', 'B'],
      ],
    });
    await run(request);
    await untagPage(e.db, 'https://a.test/', 'L', { now: e.now });
    await run(request);
    await untagPage(e.db, 'https://a.test/', 'L', { now: e.now });
    const { id } = await run(request);
    await tagPage(e.db, { url: 'https://a.test/' }, ['own'], { now: e.now });
    expect(await undo(id)).toMatchObject({ counts: { removed: 1, kept: 1 } });
    expect((await e.db.pages.toArray()).map((p) => p.url)).toEqual(['https://a.test/']);
  });

  it('a different file replaces the Undo of the last one', async () => {
    await run(toby({ L: [['https://a.test/', 'a']] }));
    const { id } = await run(toby({ M: [['https://m.test/', 'm']] }));
    expect(await undo(id)).toMatchObject({ counts: { removed: 1 } });
    expect(await urls()).toEqual(['https://a.test/']);
  });
});

/** Each of these is the only thing that says the person has touched something. */
describe('Undo keeps what was used or edited', () => {
  const url = 'https://a.test/';
  const request = toby({ L: [[url, 'a']] });

  it('a page opened from Tagged since (retrievals do not touch updatedAt)', async () => {
    const { id } = await run(request);
    await e.db.pages.update(normalisedKey(url), { retrievals: 1 });
    expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 1 } });
    expect(await urls()).toEqual([url]);
  });

  it('a page the person had summarised, which writes nothing to the page', async () => {
    const { id } = await run(toby({ L: [['https://a.test/', 'A']] }));
    const key = normalisedKey('https://a.test/');
    await e.db.summaries.put({ key, text: 'About A', hash: 'h', createdAt: e.now() } as never);
    expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 1 } });
    expect(await pageAt('https://a.test/')).toBeDefined();
    expect(await urls()).toEqual(['https://a.test/']);
  });

  describe('what the person put in Reading', () => {
    const url = 'https://a.test/';
    const key = normalisedKey(url);
    const reading = () => ({ db: e.db, now: e.now, isPrivate: () => false });

    it('a page queued since, with its bookmark and tag', async () => {
      const { id } = await run(request);
      await addToReading(reading(), [{ url }]);
      expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 1 } });
      expect(await namesOf(url)).toEqual(['L']);
      expect(await e.db.reading.get(key)).toBeDefined();
      expect(await urls()).toEqual([url]);
    });

    it('a page queued while its bookmark was being taken back', async () => {
      const { id } = await run(request);
      const remove = e.api.bookmarks.remove.bind(e.api.bookmarks);
      vi.spyOn(e.api.bookmarks, 'remove').mockImplementation(async (node) => {
        await remove(node);
        await addToReading(reading(), [{ url }]);
      });
      expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 1 } });
      expect(await pageAt(url)).toBeDefined();
    });

    it('a page deleted from Reading, whose Undo can bring it back whole', async () => {
      const { id } = await run(request);
      await addToReading(reading(), [{ url }]);
      const removed = await removeFromReading(reading(), [key], true);
      expect(await pageAt(url)).toBeUndefined();
      expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 1 } });
      expect(await urls()).toEqual([url]);
      await undoReading(reading(), removed.undoId as string);
      expect(await namesOf(url)).toEqual(['L']);
      expect(await e.db.reading.get(key)).toBeDefined();
    });
  });

  it('a tag the person coloured', async () => {
    const { id } = await run(request);
    await setColor(e.db, 'L', 'red');
    await undo(id);
    expect((await listTags(e.db)).map((t) => t.name)).toEqual(['L']);
  });

  it('a workspace the person edited', async () => {
    const { id } = await run({ ...request, mapping: 'workspace' });
    const [made] = await e.db.workspaces.toArray();
    const { id: workspaceId, name, include, exclude } = made as Workspace;
    await saveWorkspace(e.db, { name, include, exclude, color: 'pink' }, e.now(), workspaceId);
    await undo(id);
    expect((await e.db.workspaces.toArray()).map((w) => w.name)).toEqual(['L']);
  });
});

describe('guards', () => {
  const url = 'https://a.test/';

  it('keeps hashtags of a new page’s title as text when titles carry tags', async () => {
    await updateSection(e.api, 'tags', { titleTags: true } as never);
    await run(toby({ L: [[url, 'Video #shorts']] }));
    expect(await pageAt(url)).toMatchObject({ titleBase: 'Video #shorts' });
  });

  it('does the same for a page that gets no tag at all', async () => {
    await updateSection(e.api, 'tags', { titleTags: true } as never);
    const text = JSON.stringify({ links: [{ url, title: 'Video #shorts' }] });
    await run({ mapping: 'tag', text });
    await createBookmarkSync({ ...deps }).reconcile();
    expect(await namesOf(url)).toEqual([]);
  });

  it('counts a page only once its bookmark has been read back', async () => {
    const real = e.api.bookmarks.get.bind(e.api.bookmarks);
    const create = e.api.bookmarks.create.bind(e.api.bookmarks);
    let made: string | undefined;
    vi.spyOn(e.api.bookmarks, 'create').mockImplementation(async (props) => {
      const node = await create(props);
      if (props.url !== undefined) made = node.id;
      return node;
    });
    vi.spyOn(e.api.bookmarks, 'get').mockImplementation(async (id) => {
      const node = await real(id);
      return id === made ? { ...node, url: 'https://other.test/' } : node;
    });
    const { state } = await run(toby({ L: [[url, 'a']] }));
    expect(state?.counts).toMatchObject({ added: 0, failed: 1 });
    expect(await pageAt(url)).toBeUndefined();
  });

  it('never stores a site made private between a crash and the resume', async () => {
    const id = await start(toby({ L: [[url, 'a']] }));
    await dieDuringStep(id, 0);
    await e.sites.create({ pattern: 'a.test', private: true });
    await finish(id);
    expect(await urls()).toEqual([]);
    expect(await e.db.pages.count()).toBe(0);
  });

  it('refuses a new import while an Undo is unfinished, and keeps its record', async () => {
    const { id } = await run(many(IMPORT_BATCH + 1));
    expect(await undoImport(deps, id)).toMatchObject({ status: 'undoing' });
    expect(await startImport(deps, many(3))).toMatchObject({ ok: false, error: 'unfinished' });
    await undo(id);
    expect(await urls()).toEqual([]);
  });
});

// What `main` added since the importers were written, met by an import.
describe('Undo races and leftovers', () => {
  const url = 'https://a.test/';

  it('keeps the bookmark of a page a stash still has in its journal, unwritten', async () => {
    await tagPage(e.db, { url, title: 'A' }, ['mine'], { now: e.now });
    const { id } = await run(toby({ L: [[url, 'A']] }));
    // What a stash that died leaves behind, whatever order it writes in: the page is as it was.
    await e.db.pendingClose.put({ key: 'k', normalisedUrl: normalisedKey(url) } as never);
    expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 1 } });
    expect(await urls()).toEqual([url]);
  });

  for (const already of [false, true]) {
    const which = already ? 'saved before' : 'the import made';
    it(`keeps a tag put on a page ${which} while Undo was at it`, async () => {
      if (already) await tagPage(e.db, { url, title: 'A' }, ['mine'], { now: e.now });
      const { id } = await run(toby({ L: [[url, 'A']] }));
      const real = e.api.bookmarks.remove.bind(e.api.bookmarks);
      // The popup tags the page after Undo has decided on it.
      vi.spyOn(e.api.bookmarks, 'remove').mockImplementation(async (node) => {
        await tagPage(e.db, { url }, ['late'], { now: e.now });
        await real(node);
      });
      expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 1 } });
      expect(await namesOf(url)).toContain('late');
      expect(await namesOf(url)).toContain('L');
    });
  }

  it('says in the preview how much of the file could not be read', async () => {
    const text = JSON.stringify({
      lists: [{ title: 'ok', cards: [{ url, title: 'A' }] }, { title: 'no cards' }],
    });
    expect(await previewImport(deps, { mapping: 'tag', text })).toMatchObject({
      skipped: { unreadable: 1 },
    });
  });
});

describe('with duplicate-page merges, private sites and Reset', { timeout: 60_000 }, () => {
  const theirs = 'https://www.dup.test/';
  const imported = 'https://dup.test/';
  const request = toby({ L: [[imported, 'Imported']] });
  const health = () => ({ ...deps, isPrivate: () => false });

  /** The person's saved page, with a bookmark of their own. */
  async function saved(url: string) {
    await existing(url);
    const node = await e.api.bookmarks.create({ parentId: '1', title: 'My title', url });
    await e.db.pages.update(normalisedKey(url), { bookmarkId: node.id });
  }
  async function merge() {
    const out = await mergeDuplicates(health(), [normalisedKey(theirs), normalisedKey(imported)]);
    if (out.status !== 'merged') throw new Error(out.summary);
    return out;
  }
  /** Nothing the person had is gone, and nothing points at a tag that is not there. */
  async function intact() {
    expect(await namesOf(theirs)).toContain('mine');
    expect(await pageAt(theirs)).toMatchObject({ title: 'My title', note: 'my note' });
    const mine = (await pageAt(theirs))?.bookmarkId as string;
    expect((await e.api.bookmarks.get(mine)).url).toBe(theirs);
    const known = new Set((await e.db.tags.toArray()).map((t) => t.id));
    const held = (await readMergeUndos(e.db)).flatMap((u) => [...u.losers, u.keeperBefore]);
    for (const page of [...(await e.db.pages.toArray()), ...held]) {
      expect(page.tagIds.filter((id) => !known.has(id))).toEqual([]);
    }
  }

  for (const first of ['import', 'merge'] as const) {
    it(`undoing the ${first} first, then the other, loses nothing`, async () => {
      await saved(theirs);
      const { id } = await run(request);
      const { undoId } = await merge();
      const undos = {
        import: () => undo(id),
        merge: () => undoMerge(health(), undoId),
      };
      await undos[first]();
      // Folded into the other page or not, their tag is still on a page.
      const mine = (await listTags(e.db)).find((t) => t.name === 'mine')?.id as string;
      expect(await e.db.pages.where('tagIds').equals(mine).count()).toBeGreaterThan(0);
      await undos[first === 'import' ? 'merge' : 'import']();
      await intact();
    });

    it(`keeps a tag the import added to their page, ${first} Undo first`, async () => {
      await saved(theirs);
      await saved(imported);
      const { id } = await run(request);
      const { undoId } = await merge();
      const undos = {
        import: () => undo(id),
        merge: () => undoMerge(health(), undoId),
      };
      await undos[first]();
      await undos[first === 'import' ? 'merge' : 'import']();
      await intact();
      expect(await namesOf(imported)).toContain('mine');
    });
  }

  for (const first of ['import', 'merge'] as const) {
    it(`counts the imported page a merge folded away as kept, ${first} Undo first`, async () => {
      await saved(theirs);
      const { id } = await run(request);
      // Touched last, so theirs is the one the merge keeps.
      await tagPage(e.db, { url: theirs }, ['later'], { now: e.now });
      const { undoId } = await merge();
      if (first === 'merge') await undoMerge(health(), undoId);
      expect(await undo(id)).toMatchObject({ counts: { removed: 0, kept: 1 } });
    });
  }

  it('keeps an imported tag that only a merge Undo still holds', async () => {
    await saved(theirs);
    const { id } = await run(request);
    // Touched last, so theirs is the one the merge keeps.
    await tagPage(e.db, { url: theirs }, ['later'], { now: e.now });
    const { undoId, keptKey } = await merge();
    // The imported page was folded into theirs, and they took its tag off the result.
    expect(keptKey).toBe(normalisedKey(theirs));
    await untagPage(e.db, theirs, 'L', { now: e.now });
    await undo(id);
    await intact();
    await undoMerge(health(), undoId);
    await intact();
    expect(await namesOf(imported)).toEqual(['L']);
  });

  it('purges import records and routing’s record when a site turns private before Undo', async () => {
    const id = await start(
      toby({
        L: [
          ...Array.from({ length: IMPORT_BATCH }, (_, i): [string, string] => [
            `https://${i % 2 ? 'secret' : 'open'}.test/${i}`,
            'p',
          ]),
          ['https://secret.test/waiting', 'w'],
        ],
      })
    );
    await stepImport(deps, id);
    await e.api.storage.session.set({ [ROUTE_STATE_KEY]: { mark: 'before', seen: {} } });
    const records = async () =>
      JSON.stringify(await e.db.meta.where('key').startsWith('importers.').toArray());
    expect(await records()).toContain('secret.test/waiting');
    await e.sites.create({ pattern: 'secret.test', private: true });
    await purgePrivateState({ ...deps, mru: e.mru });

    expect(await records()).not.toContain('secret.test');
    expect(await e.api.storage.session.get(ROUTE_STATE_KEY)).toEqual({});
    await finish(id);
    const out = await undo(id);
    expect(out).toMatchObject({ counts: { left: IMPORT_BATCH / 2 } });
    // Hidden, not lost: the pages of the now private site stay.
    expect((await e.db.pages.toArray()).every((p) => p.url.includes('secret.test'))).toBe(true);
    expect(await e.db.pages.count()).toBe(IMPORT_BATCH / 2);
  });

  it('Reset forgets a half-undone import along with every other Undo record', async () => {
    const { id } = await run(many(IMPORT_BATCH + 1));
    expect(await undoImport(deps, id)).toMatchObject({ status: 'undoing' });
    const undos = [MERGE_UNDO_KEY, UNDO_META_KEY, GROUP_UNDO_META_KEY];
    for (const key of undos) await e.db.meta.put({ key, value: [] });
    await resetData({ api: e.api, db: e.db, locks: e.locks });
    const left = (await e.db.meta.toArray()).map((r) => r.key);
    expect(left.filter((k) => k.startsWith('importers.') || undos.includes(k))).toEqual([]);
  });
});
