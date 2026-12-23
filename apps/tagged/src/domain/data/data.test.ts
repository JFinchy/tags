import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { writeSelection } from '../bookmarks/scope';
import { type PageMeta, TAG_COLORS, TaggedDb } from '../db';
import { RETRIEVAL_META_KEY } from '../retrieval/counter';
import {
  HOUR_MS,
  readSection,
  readShelfSettings,
  updateSection,
  updateShelfSettings,
} from '../settings';
import { ensureShelfFolder, ensureTaggedFolder } from '../stash/folder';
import { colorForName, tagKey } from '../tags/names';
import { normalisedKey } from '../url-key';
import { MAX_IMPORT_CHARS } from './format';
import { buildExport, importExport, mergeIntoDb, parseExport, resetData } from './index';

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.close());

const deps = () => ({ api: e.api, db: e.db, locks: e.locks, now: e.now, sites: e.sites });
const exportOf = async (db = e.db) =>
  (
    await buildExport(e.api, db, {
      now: () => Date.UTC(2026, 11, 16, 12),
      appVersion: '0.0.1',
      sites: e.sites,
    })
  ).json;

/** A second, empty world: its own db handle on a fresh IndexedDB. */
function emptyDb() {
  return new TaggedDb(`t-${Math.random()}`, { indexedDB: new IDBFactory(), IDBKeyRange });
}

async function snapshot(db: TaggedDb) {
  const tags = await db.tags.toArray();
  const names = new Map(tags.map((t) => [t.id, t.name]));
  return {
    tags: tags.map((t) => ({ ...t })).sort((a, b) => a.key.localeCompare(b.key)),
    pages: (await db.pages.toArray())
      .map((p) => ({ ...p, bookmarkId: undefined, tagNames: p.tagIds.map((id) => names.get(id)) }))
      .sort((a, b) => a.key.localeCompare(b.key)),
    groups: (await db.stashedGroups.toArray()).sort((a, b) => a.id.localeCompare(b.id)),
  };
}

// ---- arbitrary valid states -----------------------------------------------------------------
const tagName = fc.stringMatching(/^[a-zA-Z][a-zA-Z0-9-]{0,7}$/);
const stateArb = fc
  .record({
    tags: fc.uniqueArray(tagName, { selector: tagKey, maxLength: 6 }),
    pages: fc.uniqueArray(
      fc.record({
        n: fc.integer({ min: 0, max: 40 }),
        title: fc.string({ minLength: 1, maxLength: 30 }).filter((s) => s.trim() === s && s !== ''),
        pick: fc.array(fc.nat(5), { maxLength: 4 }),
        note: fc.option(
          fc.string({ minLength: 1, maxLength: 20 }).filter((s) => s.trim() !== ''),
          { nil: undefined }
        ),
        retrievals: fc.nat(20),
        createdAt: fc.integer({ min: 1, max: 1_000_000 }),
        span: fc.nat(1000),
        adopted: fc.boolean(),
      }),
      { selector: (p) => p.n, maxLength: 10 }
    ),
  })
  .map((s) => s);
type State =
  ReturnType<(typeof stateArb)['generate']> extends never
    ? never
    : {
        tags: string[];
        pages: Array<{
          n: number;
          title: string;
          pick: number[];
          note?: string;
          retrievals: number;
          createdAt: number;
          span: number;
          adopted: boolean;
        }>;
      };

async function load(db: TaggedDb, s: State, prefix = 'https://s.test/') {
  const tags = s.tags.map((name, i) => ({
    id: `${prefix}tag${i}`,
    name,
    key: tagKey(name),
    color: colorForName(name),
    createdAt: 5 + i,
  }));
  await db.tags.bulkPut(tags);
  for (const p of s.pages) {
    const url = `${prefix}${p.n}`;
    const ids = [
      ...new Set(
        p.pick.map((i) => tags[i % Math.max(tags.length, 1)]?.id).filter((x): x is string => !!x)
      ),
    ];
    const rec: PageMeta = {
      key: normalisedKey(url),
      url,
      title: p.title,
      tagIds: ids,
      retrievals: p.retrievals,
      createdAt: p.createdAt,
      updatedAt: p.createdAt + p.span,
      bookmarkId: `bm${p.n}`,
      ...(p.note ? { note: p.note } : {}),
      // An adopted record with nothing on it is not exported (re-derived), so give it a retrieval.
      ...(p.adopted ? { source: 'adopted' as const, retrievals: Math.max(1, p.retrievals) } : {}),
    };
    await db.pages.put(rec);
  }
}

describe('export then import', () => {
  it('into an empty database reproduces the state (modulo bookmark ids)', async () => {
    await fc.assert(
      fc.asyncProperty(stateArb as never, async (s: State) => {
        const a = emptyDb();
        const b = emptyDb();
        await load(a, s);
        const json = await exportOf(a);
        const r = await importExport({ ...deps(), db: b }, json, { includeSettings: false });
        expect(r.ok).toBe(true);
        expect(await snapshot(b)).toEqual(await snapshot(a));
        a.close();
        b.close();
      }),
      { numRuns: 40 }
    );
  });

  it('importing into the very state it came from changes nothing, twice over', async () => {
    await fc.assert(
      fc.asyncProperty(stateArb as never, async (s: State) => {
        const a = emptyDb();
        await load(a, s);
        const before = await snapshot(a);
        const json = await exportOf(a);
        await importExport({ ...deps(), db: a }, json, { includeSettings: false });
        await importExport({ ...deps(), db: a }, json, { includeSettings: false });
        expect(await snapshot(a)).toEqual(before);
        a.close();
      }),
      { numRuns: 40 }
    );
  });

  it('into a different state is a merge: union of pages and tags, local text kept, max/min/max rules', async () => {
    await fc.assert(
      fc.asyncProperty(stateArb as never, stateArb as never, async (s: State, t: State) => {
        const a = emptyDb();
        const b = emptyDb();
        await load(a, s);
        await load(b, t);
        const local = await snapshot(b);
        const incoming = await snapshot(a);
        await importExport({ ...deps(), db: b }, await exportOf(a), { includeSettings: false });
        const after = await snapshot(b);
        const keys = new Set(
          [...local.pages, ...incoming.pages]
            .filter(
              (p) =>
                !(p.source === 'adopted' && p.tagIds.length === 0 && !p.note && p.retrievals === 0)
            )
            .map((p) => p.key)
        );
        expect(new Set(after.pages.map((p) => p.key))).toEqual(keys);
        for (const p of after.pages) {
          const l = local.pages.find((x) => x.key === p.key);
          const i = incoming.pages.find((x) => x.key === p.key);
          if (l && i) {
            expect(p.retrievals).toBe(Math.max(l.retrievals, i.retrievals));
            expect(p.createdAt).toBe(Math.min(l.createdAt, i.createdAt));
            expect(p.updatedAt).toBe(Math.max(l.updatedAt, i.updatedAt));
            expect(p.note).toBe(l.note ?? i.note);
            expect(p.title).toBe(l.title);
            const names = new Set([
              ...(l.tagNames as string[]).map(tagKey),
              ...(i.tagNames as string[]).map(tagKey),
            ]);
            expect(new Set((p.tagNames as string[]).map(tagKey))).toEqual(names);
          }
        }
        // Local tag colours win.
        for (const lt of local.tags)
          expect(after.tags.find((x) => x.key === lt.key)?.color).toBe(lt.color);
        a.close();
        b.close();
      }),
      { numRuns: 30 }
    );
  });

  it('carries retrieval weeks (max per week), stashed groups and tag names; leaves out bookmark ids and the journal', async () => {
    await e.db.meta.put({
      key: RETRIEVAL_META_KEY,
      value: { v: 1, weeks: { '2026-12-14': 4 }, recent: { x: 1 } },
    });
    await e.db.stashedGroups.put({
      id: 'g1',
      title: 'G',
      color: 'blue',
      pageKeys: ['https://a.test/'],
      stashedAt: 3,
    });
    await e.db.pendingClose.put({
      key: 's|1',
      sessionId: 's',
      tabId: 1,
      normalisedUrl: 'u',
      url: 'https://j.test/',
      title: 'J',
      reason: 'stash',
      status: 'pending',
      createdAt: 1,
      updatedAt: 1,
    });
    await load(e.db, {
      tags: ['x'],
      pages: [
        { n: 1, title: 'One', pick: [0], retrievals: 2, createdAt: 10, span: 1, adopted: false },
      ],
    });
    const json = await exportOf();
    expect(json).not.toContain('bm1');
    expect(json).not.toContain('https://j.test/');
    expect(json).not.toContain('"recent"');
    const file = JSON.parse(json);
    expect(file).toMatchObject({
      format: 'tagged-export',
      version: 1,
      retrievalWeeks: { '2026-12-14': 4 },
    });
    expect(file.pages[0].tags).toEqual(['x']);
    const b = emptyDb();
    await b.meta.put({
      key: RETRIEVAL_META_KEY,
      value: { v: 1, weeks: { '2026-12-14': 9 }, recent: {} },
    });
    await importExport({ ...deps(), db: b }, json, { includeSettings: false });
    expect(
      ((await b.meta.get(RETRIEVAL_META_KEY))?.value as { weeks: Record<string, number> }).weeks[
        '2026-12-14'
      ]
    ).toBe(9);
    expect(await b.stashedGroups.count()).toBe(1);
    b.close();
  });

  it("leaves out adopted pages that hold nothing of the user's", async () => {
    await e.db.pages.put({
      key: 'https://a.test/',
      url: 'https://a.test/',
      title: 'A',
      tagIds: [],
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
      source: 'adopted',
      bookmarkId: '9',
    });
    expect(JSON.parse(await exportOf()).pages).toEqual([]);
  });
});

describe('import validation happens before any write', () => {
  const file = (over: object = {}) =>
    JSON.stringify({
      format: 'tagged-export',
      version: 1,
      tags: [],
      pages: [],
      stashedGroups: [],
      ...over,
    });

  it('rejects a wrong format, a newer version, an unknown version, junk and an oversize file, writing nothing', async () => {
    await load(e.db, { tags: ['x'], pages: [] });
    const before = await snapshot(e.db);
    const cases: Array<[unknown, string]> = [
      ['nope', 'not-json'],
      [JSON.stringify({ format: 'other', version: 1 }), 'not-a-tagged-export'],
      [JSON.stringify([1, 2]), 'not-a-tagged-export'],
      [file({ version: 2 }), 'newer-version'],
      [file({ version: 0 }), 'unsupported-version'],
      [file({ version: '1' }), 'unsupported-version'],
      [file({ pages: 'x' }), 'malformed'],
      ['x'.repeat(MAX_IMPORT_CHARS + 1), 'too-large'],
      [42, 'not-json'],
      [null, 'not-json'],
    ];
    for (const [text, error] of cases) {
      const r = await importExport(deps(), text, { includeSettings: true });
      expect(r, String(error)).toMatchObject({ ok: false, error });
    }
    expect(await snapshot(e.db)).toEqual(before);
    expect(
      await importExport(deps(), file({ version: 2 }), { includeSettings: false })
    ).toMatchObject({ message: expect.stringContaining('newer Tagged') });
  });

  it('counts invalid rows and imports the valid ones', async () => {
    const r = await importExport(
      deps(),
      file({
        tags: [
          { id: 't1', name: 'Good', color: 'nonsense', createdAt: 1 },
          5,
          { id: 'x' },
          { id: 't2', name: '   ' },
        ],
        pages: [
          {
            url: 'https://ok.test/',
            title: 'ok',
            tags: ['Good', '  ', 7],
            createdAt: -5,
            updatedAt: 'x',
            retrievals: 1e99,
          },
          { url: 'javascript:alert(1)', title: 'bad' },
          { url: 'https://nolonger'.padEnd(9000, 'x') },
          'junk',
          { title: 'no url' },
          { url: 'https://ok.test/', title: 'dup', retrievals: 3, tags: ['Other'] },
        ],
        stashedGroups: [
          { id: 'g' },
          'x',
          { id: 'g2', title: 'T', pageKeys: ['https://ok.test/'], color: 'blue', stashedAt: 5 },
        ],
      }),
      { includeSettings: false }
    );
    expect(r).toMatchObject({ ok: true, pagesAdded: 1, groupsAdded: 1 });
    if (!r.ok) return;
    expect(r.rejected).toMatchObject({ tags: 3, pages: 4, groups: 2, mergedDuplicates: 1 });
    const p = await e.db.pages.get(normalisedKey('https://ok.test/'));
    expect(p?.createdAt).toBe(0); // clamped
    expect(p?.retrievals).toBe(1_000_000_000);
    const tags = (await e.db.tags.toArray()).map((t) => t.name).sort();
    expect(tags).toEqual(['Good', 'Other']);
    expect((await e.db.tags.where('key').equals('good').first())?.color).toBe(colorForName('Good')); // bad colour fell back
  });

  it('never assigns __proto__, constructor or prototype keys from the file', async () => {
    const evil = `{"format":"tagged-export","version":1,"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},
      "tags":[{"id":"t","name":"__proto__","color":"red","createdAt":1,"__proto__":{"polluted":1}}],
      "pages":[{"url":"https://p.test/","title":"p","tags":["constructor","prototype"],"__proto__":{"polluted":1},"constructor":"x"}],
      "retrievalWeeks":{"__proto__":5,"constructor":5,"2026-12-14":2},
      "settings":{"__proto__":{"polluted":1},"tags":{"__proto__":{"polluted":1},"titleTags":true}}}`;
    const r = await importExport(deps(), evil, { includeSettings: true });
    expect(r.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
    const weeks = ((await e.db.meta.get(RETRIEVAL_META_KEY))?.value as { weeks: object }).weeks;
    expect(Object.keys(weeks)).toEqual(['2026-12-14']);
    expect((await e.db.tags.toArray()).map((t) => t.name).sort()).toEqual([
      '__proto__',
      'constructor',
      'prototype',
    ]);
  });

  it('random JSON never throws, and junk is rejected without any write', async () => {
    await load(e.db, { tags: ['x'], pages: [] });
    const before = await snapshot(e.db);
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.json(),
          fc.string(),
          fc.jsonValue().map((v) => JSON.stringify(v))
        ),
        async (text) => {
          const r = parseExport(text, colorForName);
          if (!r.ok) {
            const out = await importExport(deps(), text, { includeSettings: true });
            expect(out.ok).toBe(false);
          }
        }
      ),
      { numRuns: 300 }
    );
    expect(await snapshot(e.db)).toEqual(before);
  });

  it('structured near-valid garbage never throws', () => {
    const junk = fc.jsonValue();
    fc.assert(
      fc.property(junk, junk, junk, junk, (tags, pages, groups, settings) => {
        const text = JSON.stringify({
          format: 'tagged-export',
          version: 1,
          tags,
          pages,
          stashedGroups: groups,
          settings,
          retrievalWeeks: settings,
        });
        expect(() => parseExport(text, colorForName)).not.toThrow();
      }),
      { numRuns: 300 }
    );
  });

  it('is one transaction: a failure part-way leaves nothing imported', async () => {
    const good = file({
      tags: [{ id: 't', name: 'New', color: 'red', createdAt: 1 }],
      pages: [{ url: 'https://p.test/', title: 'p', tags: ['New'] }],
      retrievalWeeks: { '2026-12-14': 3 },
    });
    const parsed = parseExport(good, colorForName);
    if (!parsed.ok) throw new Error('setup');
    const orig = e.db.meta.put.bind(e.db.meta);
    (e.db.meta as unknown as { put: unknown }).put = () => Promise.reject(new Error('disk full'));
    await expect(mergeIntoDb(e.db, parsed.data)).rejects.toThrow('disk full');
    (e.db.meta as unknown as { put: unknown }).put = orig;
    expect(await e.db.tags.count()).toBe(0);
    expect(await e.db.pages.count()).toBe(0);
  });
});

describe('import: settings, bookmarks', () => {
  const withSettings = JSON.stringify({
    format: 'tagged-export',
    version: 1,
    tags: [],
    pages: [],
    stashedGroups: [],
    settings: {
      tags: { titleTags: true, domainSuggestions: 'junk' },
      search: { retrievalCounter: false },
      shelf: { enabled: true, untaggedIdleMs: 12 * HOUR_MS, warnLeadMs: 5 },
    },
  });

  it('settings are only applied when asked; Shelf on/off is never imported; invalid fields are skipped', async () => {
    await importExport(deps(), withSettings, { includeSettings: false });
    expect((await readSection(e.api, 'tags')).titleTags).toBe(false);
    const r = await importExport(deps(), withSettings, { includeSettings: true });
    expect(r.ok && r.settingsApplied.sort()).toEqual([
      'search.retrievalCounter',
      'shelf.untaggedIdleMs',
      'tags.titleTags',
    ]);
    expect(await readSection(e.api, 'tags')).toEqual({ domainSuggestions: true, titleTags: true });
    expect((await readSection(e.api, 'search')).retrievalCounter).toBe(false);
    const shelf = (await readShelfSettings(e.api)).settings;
    expect(shelf.enabled).toBe(false);
    expect(shelf.untaggedIdleMs).toBe(12 * HOUR_MS);
  });

  it('rebinds to existing bookmarks (Tagged tree first), and creates NO bookmark', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const inTagged = await e.api.bookmarks.create({
      parentId: tagged,
      title: 'x',
      url: 'https://r.test/',
    });
    const other = await e.api.bookmarks.create({ parentId: '1', title: 'Mine' });
    await e.api.bookmarks.create({ parentId: other.id, title: 'x', url: 'https://r.test/' });
    const adopted = await e.api.bookmarks.create({
      parentId: other.id,
      title: 'y',
      url: 'https://s.test/',
    });
    await writeSelection(e.api, { all: false, folderIds: [other.id] });
    e.api.fake.clearLog();
    const file = JSON.stringify({
      format: 'tagged-export',
      version: 1,
      pages: [
        { url: 'https://r.test/', title: 'r', tags: ['a'] },
        { url: 'https://s.test/', title: 's', tags: ['a'] },
        { url: 'https://nowhere.test/', title: 'n', tags: ['a'] },
      ],
    });
    const r = await importExport(deps(), file, { includeSettings: false });
    expect(r).toMatchObject({ ok: true, rebound: 2 });
    expect((await e.db.pages.get(normalisedKey('https://r.test/')))?.bookmarkId).toBe(inTagged.id);
    expect((await e.db.pages.get(normalisedKey('https://s.test/')))?.bookmarkId).toBe(adopted.id);
    expect(
      (await e.db.pages.get(normalisedKey('https://nowhere.test/')))?.bookmarkId
    ).toBeUndefined();
    expect(
      e.api.fake.ops().filter((o) => /^bookmarks\.(create|update|move|remove)/.test(o))
    ).toEqual([]);
  });
});

describe('import: rebinding never steals a live pointer', () => {
  const fileFor = (url: string) =>
    JSON.stringify({
      format: 'tagged-export',
      version: 1,
      pages: [{ url, title: 't', tags: ['a'] }],
    });

  it('a page whose bookmark still exists keeps it, whatever else matches', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const mine = await e.api.bookmarks.create({
      parentId: tagged,
      title: 'x',
      url: 'https://r.test/',
    });
    const dup = await e.api.bookmarks.create({
      parentId: tagged,
      title: 'x',
      url: 'https://r.test/',
    });
    await e.db.pages.put({
      key: normalisedKey('https://r.test/'),
      url: 'https://r.test/',
      title: 'x',
      tagIds: [],
      bookmarkId: dup.id,
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    });
    const r = await importExport(deps(), fileFor('https://r.test/'), { includeSettings: false });
    expect(r).toMatchObject({ ok: true, rebound: 0 });
    expect((await e.db.pages.get(normalisedKey('https://r.test/')))?.bookmarkId).toBe(dup.id);
    expect(mine.id).not.toBe(dup.id);
  });

  it('a transient bookmarks.get failure does not make a live pointer look gone', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const mine = await e.api.bookmarks.create({
      parentId: tagged,
      title: 'x',
      url: 'https://t.test/',
    });
    const other = await e.api.bookmarks.create({
      parentId: tagged,
      title: 'x',
      url: 'https://t.test/',
    });
    await e.db.pages.put({
      key: normalisedKey('https://t.test/'),
      url: 'https://t.test/',
      title: 'x',
      tagIds: [],
      bookmarkId: other.id,
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    });
    const api = {
      ...e.api,
      bookmarks: {
        ...e.api.bookmarks,
        get: async (id: string) => {
          if (id === other.id) throw new Error('The browser is busy. Try again.');
          return e.api.bookmarks.get(id);
        },
      },
    };
    await importExport({ ...deps(), api }, fileFor('https://t.test/'), {
      includeSettings: false,
    }).catch(() => undefined);
    expect((await e.db.pages.get(normalisedKey('https://t.test/')))?.bookmarkId).toBe(other.id);
    expect(other.id).not.toBe(mine.id);
  });

  it('a pointer to a bookmark that is gone is replaced by one that exists', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const live = await e.api.bookmarks.create({
      parentId: tagged,
      title: 'x',
      url: 'https://r.test/',
    });
    await e.db.pages.put({
      key: normalisedKey('https://r.test/'),
      url: 'https://r.test/',
      title: 'x',
      tagIds: [],
      bookmarkId: 'gone-123',
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    });
    await importExport(deps(), fileFor('https://r.test/'), { includeSettings: false });
    expect((await e.db.pages.get(normalisedKey('https://r.test/')))?.bookmarkId).toBe(live.id);
  });

  it('binds to the Tagged-tree bookmark even when an adopted one is found first', async () => {
    const other = await e.api.bookmarks.create({ parentId: '1', title: 'Mine' });
    await e.api.bookmarks.create({ parentId: other.id, title: 'x', url: 'https://r.test/' });
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const inTagged = await e.api.bookmarks.create({
      parentId: tagged,
      title: 'x',
      url: 'https://r.test/',
    });
    await writeSelection(e.api, { all: false, folderIds: [other.id] });
    await importExport(deps(), fileFor('https://r.test/'), { includeSettings: false });
    expect((await e.db.pages.get(normalisedKey('https://r.test/')))?.bookmarkId).toBe(inTagged.id);
  });
});

describe('import: "Also import settings" goes through the titleTags toggle path', () => {
  const file = (titleTags: boolean) =>
    JSON.stringify({
      format: 'tagged-export',
      version: 1,
      pages: [{ url: 'https://d.test/', title: 'Doc', tags: ['a'] }],
      settings: { tags: { titleTags } },
    });
  const titleOf = async (id: string) => (await e.api.bookmarks.get(id)).title;

  it('turning it on rewrites the Tagged-tree titles; turning it off strips them', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const bm = await e.api.bookmarks.create({
      parentId: tagged,
      title: 'Doc',
      url: 'https://d.test/',
    });
    // A page that is NOT in the import, but has a tag: the toggle path rewrites it too.
    const other = await e.api.bookmarks.create({
      parentId: tagged,
      title: 'Other',
      url: 'https://o.test/',
    });
    await load(e.db, { tags: ['z'], pages: [] });
    const z = await e.db.tags.toArray();
    await e.db.pages.put({
      key: normalisedKey('https://o.test/'),
      url: 'https://o.test/',
      title: 'Other',
      tagIds: [z[0]?.id as string],
      bookmarkId: other.id,
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    });
    await importExport(deps(), file(true), { includeSettings: true });
    expect(await titleOf(bm.id)).toBe('Doc #a');
    expect(await titleOf(other.id)).toBe('Other #z');
    await importExport(deps(), file(false), { includeSettings: true });
    expect(await titleOf(bm.id)).toBe('Doc');
    expect(await titleOf(other.id)).toBe('Other');
  });
});

describe('reset', () => {
  async function populate() {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const bm = await e.api.bookmarks.create({
      parentId: tagged,
      title: 'Kept',
      url: 'https://k.test/',
    });
    await load(e.db, {
      tags: ['x'],
      pages: [
        { n: 1, title: 'One', pick: [0], retrievals: 2, createdAt: 10, span: 1, adopted: false },
      ],
    });
    await e.db.stashedGroups.put({
      id: 'g',
      title: 'G',
      color: 'blue',
      pageKeys: [],
      stashedAt: 1,
    });
    await e.db.meta.put({
      key: RETRIEVAL_META_KEY,
      value: { v: 1, weeks: { '2026-12-14': 1 }, recent: {} },
    });
    await updateSection(e.api, 'tags', { titleTags: false, domainSuggestions: false });
    await updateShelfSettings(e.api, { enabled: true });
    await writeSelection(e.api, { all: true, folderIds: [] });
    return { tagged, bm };
  }

  it('clears the data and settings, keeps every bookmark, leaves Shelf off', async () => {
    const { tagged, bm } = await populate();
    e.api.fake.clearLog();
    const r = await resetData(deps());
    expect(r).toMatchObject({ status: 'reset' });
    expect(await e.db.tags.count()).toBe(0);
    expect(await e.db.stashedGroups.count()).toBe(0);
    expect(await e.db.shelfLog.count()).toBe(0);
    expect(await e.db.meta.get(RETRIEVAL_META_KEY)).toBeUndefined();
    expect((await readShelfSettings(e.api)).settings.enabled).toBe(false);
    expect((await readSection(e.api, 'tags')).domainSuggestions).toBe(true);
    expect((await e.api.storage.local.get('tagged.adopted'))['tagged.adopted']).toBeUndefined();
    // No bookmark was deleted, moved or renamed.
    expect(e.api.fake.ops().filter((o) => /^bookmarks\.(update|move|remove)/.test(o))).toEqual([]);
    expect((await e.api.bookmarks.getChildren(tagged)).map((n) => n.id)).toEqual([bm.id]);
    // The Tagged folder is re-adopted and its page is findable again as a plain record.
    expect((await e.db.pages.get(normalisedKey('https://k.test/')))?.bookmarkId).toBe(bm.id);
  });

  it('keeps the Tagged and Shelf folder-id rows and re-indexes from the stored id, not by name', async () => {
    const { tagged, bm } = await populate();
    const shelf = await ensureShelfFolder(e.api, e.db);
    // A look-alike: a folder named "Tagged" that is the user's own (it holds only bookmarks).
    const decoy = await e.api.bookmarks.create({ parentId: '2', title: 'Tagged' });
    await e.api.bookmarks.create({ parentId: decoy.id, title: 'D', url: 'https://decoy.test/' });
    await resetData(deps());
    expect((await e.db.meta.get('taggedFolderId'))?.value).toBe(tagged);
    expect((await e.db.meta.get('shelfFolderId'))?.value).toBe(shelf);
    expect((await e.db.pages.get(normalisedKey('https://k.test/')))?.bookmarkId).toBe(bm.id);
    expect(await e.db.pages.get(normalisedKey('https://decoy.test/'))).toBeUndefined();
  });

  it('never adopts a folder just because it is called Tagged', async () => {
    const decoy = await e.api.bookmarks.create({ parentId: '2', title: 'Tagged' });
    await e.api.bookmarks.create({ parentId: decoy.id, title: 'D', url: 'https://decoy.test/' });
    await resetData(deps());
    expect(await e.db.meta.get('taggedFolderId')).toBeUndefined();
    expect(await e.db.pages.count()).toBe(0);
  });

  it('is refused while the close journal has a row, and changes nothing', async () => {
    await populate();
    await e.db.pendingClose.put({
      key: 's|1',
      sessionId: 's',
      tabId: 1,
      normalisedUrl: 'u',
      url: 'https://j.test/',
      title: 'J',
      reason: 'stash',
      status: 'bookmarked',
      bookmarkId: '9',
      createdAt: 1,
      updatedAt: 1,
    });
    const before = await snapshot(e.db);
    const r = await resetData(deps());
    expect(r).toMatchObject({ status: 'blocked', reason: 'close-in-progress' });
    expect(await snapshot(e.db)).toEqual(before);
    expect(await e.db.pendingClose.count()).toBe(1);
    expect((await readShelfSettings(e.api)).settings.enabled).toBe(true);
  });

  it('takes the stash lock: it waits for a stash or sweep that holds it', async () => {
    await populate();
    let release!: () => void;
    const held = e.locks.request(
      'tagged-stash',
      () =>
        new Promise<void>((r) => {
          release = r;
        })
    );
    let done = false;
    const reset = resetData(deps()).then((r) => {
      done = true;
      return r;
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(done).toBe(false);
    expect(await e.db.tags.count()).toBe(1);
    release();
    await held;
    expect((await reset).status).toBe('reset');
  });

  it('with #tags on, strips the suffixes it wrote from Tagged-tree titles first', async () => {
    const tagged = await ensureTaggedFolder(e.api, e.db);
    const bm = await e.api.bookmarks.create({
      parentId: tagged,
      title: 'One #x',
      url: 'https://t.test/',
    });
    await updateSection(e.api, 'tags', { titleTags: true });
    await e.db.tags.put({ id: 'tx', name: 'x', key: 'x', color: 'red', createdAt: 1 });
    await e.db.pages.put({
      key: normalisedKey('https://t.test/'),
      url: 'https://t.test/',
      title: 'One',
      tagIds: ['tx'],
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
      bookmarkId: bm.id,
    });
    await resetData(deps());
    expect((await e.api.bookmarks.get(bm.id)).title).toBe('One');
  });
});

void TAG_COLORS;
