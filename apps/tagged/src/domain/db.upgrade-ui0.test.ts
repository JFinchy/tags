import Dexie from 'dexie';
import { IDBDatabase, IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaggedDb } from './db';

/** The schema as it was before the UI-0 fields (version 18), written out so it cannot drift. */
const V18 = {
  pendingClose: 'key, status, normalisedUrl',
  meta: 'key',
  tags: 'id, &key',
  pages: 'key, *tagIds, bookmarkId, updatedAt',
  stashedGroups: 'id, title, stashedAt',
  shelfLog: 'id, shelvedAt, bookmarkId',
  snapshots: 'id, takenAt, bytes, seq, restorable',
  siteNotes: 'id',
  snoozes: 'id, wakeAt, status',
  devEnvironments: 'id, &label, createdAt',
  queryPresets: 'id, &name, createdAt',
  authProfiles: 'id, &name, createdAt',
  workspaces: 'id, &key',
  embeddings: 'key',
  excerpts: 'key',
  summaries: 'key',
  learned: 'id',
  githubItems: 'key',
  splitPairs: 'id, *keys, partnerTabId, at',
  reading: 'key',
};

const PAGES = 10_000;
const url = (i: number) => `https://site${i % 97}.example/page/${i}`;

/** Every table of the old database with rows in it, in the shapes version 18 wrote. */
const OLD: Record<keyof typeof V18, object[]> = {
  pendingClose: [
    { key: 's|1', sessionId: 's', tabId: 1, normalisedUrl: url(1), url: url(1), status: 'failed' },
  ],
  meta: [{ key: 'taggedFolderId', value: '42' }],
  tags: [
    { id: 't1', name: 'work', key: 'work', color: 'blue', colorSet: true, createdAt: 1 },
    { id: 't2', name: 'work/x', key: 'work/x', color: 'red', inherits: true, createdAt: 2 },
  ],
  pages: Array.from({ length: PAGES }, (_, i) => ({
    key: url(i),
    url: url(i),
    title: `Page ${i}`,
    tagIds: i % 2 ? ['t1'] : ['t1', 't2'],
    createdAt: i,
    updatedAt: i,
    retrievals: i % 5,
    ...(i % 3 ? {} : { note: `note ${i}` }),
    ...(i % 4 ? {} : { bookmarkId: `b${i}` }),
    ...(i % 11 ? {} : { source: 'adopted' }),
  })),
  stashedGroups: [{ id: 'g', title: 'G', color: 'red', pageKeys: [url(1)], stashedAt: 3 }],
  shelfLog: [{ id: 'l', url: url(1), shelvedAt: 1, bookmarkId: 'b' }],
  snapshots: [{ id: 'n', takenAt: 1, bytes: 1, seq: 1, restorable: 0, windows: [] }],
  siteNotes: [{ id: 'r', description: 'd', updatedAt: 1 }],
  snoozes: [{ id: 'z', wakeAt: 9, status: 'sleeping', items: [] }],
  devEnvironments: [
    { id: 'e1', label: 'local', origin: 'http://localhost:3000', createdAt: 1 },
    { id: 'e2', label: 'staging', origin: 'https://staging.example.com', createdAt: 2 },
    { id: 'e3', label: 'prod', origin: 'https://example.com', createdAt: 3 },
  ],
  queryPresets: [{ id: 'q', name: 'debug', params: { debug: '1' }, createdAt: 1 }],
  authProfiles: [
    {
      id: 'a',
      name: 'admin',
      pattern: 'http://localhost/*',
      localStorage: { k: 'v' },
      createdAt: 1,
    },
  ],
  workspaces: [
    { id: 'w', name: 'Client', key: 'client', color: 'blue', include: ['work'], exclude: [] },
  ],
  embeddings: [{ key: url(1), vector: [0.5] }],
  excerpts: [{ key: url(1), text: 'x', capturedAt: 1 }],
  summaries: [{ key: url(1), text: 's', hash: 'h', createdAt: 1 }],
  learned: [{ id: 'tag|x', kind: 'tag', value: 'work' }],
  githubItems: [{ key: 'gh', state: 'open' }],
  splitPairs: [{ id: 'p', keys: [url(1)], at: 1 }],
  reading: [{ key: url(2), status: 'reading', addedAt: 4, progress: 0.3 }],
};

const open: Dexie[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const db of open.splice(0)) db.close();
});

function oldDatabase(idb: IDBFactory) {
  const db = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
  db.version(18).stores(V18);
  open.push(db);
  return db;
}

async function seeded() {
  const idb = new IDBFactory();
  const db = oldDatabase(idb);
  for (const [name, rows] of Object.entries(OLD)) await db.table(name).bulkAdd(rows);
  db.close();
  return idb;
}

function upgraded(idb: IDBFactory) {
  const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
  open.push(db);
  return db;
}

/** Every old row is there, byte for byte, and nothing was added to the old tables. */
async function expectAllKept(db: Dexie) {
  for (const [name, rows] of Object.entries(OLD)) {
    const got = await db.table(name).toArray();
    expect(got.length, name).toBe(rows.length);
    const sort = (list: object[]) => list.map((r) => JSON.stringify(r)).sort();
    expect(sort(got), name).toEqual(sort(rows));
  }
}

describe('upgrade from version 18 (UI-0 fields)', () => {
  it('keeps every row of every table, with 10,000 pages', async () => {
    const db = upgraded(await seeded());
    await db.open();
    await expectAllKept(db);
    expect(await db.pages.where('tagIds').equals('t2').count()).toBe(PAGES / 2);
    expect(await db.refusals.count()).toBe(0);
    expect(await db.savedPaths.count()).toBe(0);
    expect(await db.history.count()).toBe(0);
  }, 60_000);

  it('interrupted halfway leaves the old database whole, and the next start finishes', async () => {
    const idb = await seeded();
    const real = IDBDatabase.prototype.createObjectStore;
    let made = 0;
    const spy = vi.spyOn(IDBDatabase.prototype, 'createObjectStore').mockImplementation(function (
      this: IDBDatabase,
      ...args: Parameters<typeof real>
    ) {
      made += 1;
      if (made === 2) throw new Error('the browser quit');
      return real.apply(this, args);
    });
    await expect(upgraded(idb).open()).rejects.toThrow();
    expect(made).toBe(2); // one new store was already made when it stopped
    spy.mockRestore();
    for (const db of open.splice(0)) db.close();

    const still = oldDatabase(idb);
    await still.open();
    expect(still.verno).toBe(18);
    await expectAllKept(still);
    still.close();

    const db = upgraded(idb);
    await db.open();
    await expectAllKept(db);
    expect(await db.history.count()).toBe(0);
  }, 60_000);

  it('lets two sites use the same address name once upgraded', async () => {
    const db = upgraded(await seeded());
    await db.devEnvironments.add({
      id: 'e4',
      label: 'staging',
      site: 'other.example',
      origin: 'https://staging.other.example',
      createdAt: 4,
    });
    expect(await db.devEnvironments.count()).toBe(4);
  }, 60_000);
});
