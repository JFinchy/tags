import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../platform/chrome-api.fake';
import { createInMemoryLockManager } from '../platform/locks';
import { TaggedDb } from './db';
import { replayJournal } from './stash';
import { pagesForTags, tagPage } from './tags';

/**
 * v1 (M0b) databases hold live journal rows (§7.16 rule 1). The v2 upgrade (tags, pages) must
 * leave them, and `meta`, intact, and `replayJournal` must still work on them afterwards.
 */
describe('Dexie v1 to v2 upgrade', () => {
  async function v1Database() {
    const idb = new IDBFactory();
    const v1 = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    v1.version(1).stores({ pendingClose: 'key, status, normalisedUrl', meta: 'key' });
    const row = (n: number, url: string, extra: object) => ({
      key: `s1|${n}`,
      sessionId: 's1',
      tabId: n,
      normalisedUrl: url,
      url,
      title: `T${n}`,
      reason: 'stash',
      createdAt: 1,
      updatedAt: 1,
      ...extra,
    });
    await v1
      .table('pendingClose')
      .bulkAdd([
        row(1, 'https://a.com/', { status: 'pending' }),
        row(2, 'https://b.com/', { status: 'failed', error: 'x' }),
        row(3, 'https://c.com/', { status: 'bookmarked', bookmarkId: 'bm' }),
      ]);
    await v1.table('meta').put({ key: 'k', value: 7 });
    v1.close();
    return idb;
  }

  it('keeps journal rows, their indexes and meta', async () => {
    const idb = await v1Database();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect(await db.pendingClose.count()).toBe(3);
    expect((await db.pendingClose.get('s1|3'))?.bookmarkId).toBe('bm');
    expect((await db.meta.get('k'))?.value).toBe(7);
    expect(await db.pendingClose.where('status').equals('failed').count()).toBe(1);
    expect(await db.pendingClose.where('normalisedUrl').equals('https://a.com/').count()).toBe(1);
    expect(await db.tags.count()).toBe(0);
    expect(await db.pages.count()).toBe(0);
    db.close();
  });

  it('replayJournal still runs on the upgraded database and leaves unresolved rows visible', async () => {
    const idb = await v1Database();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    const api = createFakeChromeApi({ autoLoad: false });
    const result = await replayJournal(api, db, {
      now: () => 5,
      locks: createInMemoryLockManager(),
    });
    // No tab or bookmark backs any of the three rows, so all three end up needing attention,
    // and none is deleted: a row is never dropped without proof.
    expect(result.needsAttention.map((r) => r.key).sort()).toEqual(['s1|1', 's1|2', 's1|3']);
    expect(result.completed + result.retried + result.adopted).toBe(0);
    expect(await db.pendingClose.count()).toBe(3);
    expect(await db.pendingClose.get('s1|2')).toMatchObject({ status: 'failed' });
    db.close();
  });

  it('the new tables work on the upgraded database', async () => {
    const idb = await v1Database();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    await tagPage(db, { url: 'https://a.com/' }, ['x'], { now: () => 9 });
    expect((await pagesForTags(db, ['x'])).map((p) => p.url)).toEqual(['https://a.com/']);
    expect(await db.pendingClose.count()).toBe(3);
    db.close();
  });
});

describe('Dexie v1 -> v2 -> v3 upgrade', () => {
  async function v2Database() {
    const idb = new IDBFactory();
    const d1 = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    d1.version(1).stores({ pendingClose: 'key, status, normalisedUrl', meta: 'key' });
    await d1.table('pendingClose').add({
      key: 's1|1',
      sessionId: 's1',
      tabId: 1,
      normalisedUrl: 'https://pending.example/',
      url: 'https://pending.example/',
      title: 'Pending',
      reason: 'stash',
      status: 'pending',
      createdAt: 1,
      updatedAt: 1,
    });
    await d1.table('meta').put({ key: 'taggedFolderId', value: 'folder-42' });
    d1.close();

    const d2 = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    d2.version(1).stores({ pendingClose: 'key, status, normalisedUrl', meta: 'key' });
    d2.version(2).stores({
      tags: 'id, &key',
      pages: 'key, *tagIds, bookmarkId, updatedAt',
    });
    await d2.table('tags').add({
      id: 'tag-1',
      name: 'Auth',
      key: 'auth',
      color: 'purple',
      createdAt: 10,
    });
    await d2.table('pages').add({
      key: 'https://saved.example/doc',
      url: 'https://saved.example/doc',
      title: 'Saved doc',
      tagIds: ['tag-1'],
      bookmarkId: 'bm-1',
      createdAt: 10,
      updatedAt: 20,
      retrievals: 2,
    });
    d2.close();
    return idb;
  }

  it('preserves all v1 and v2 rows and indexes untouched and initializes stashedGroups', async () => {
    const idb = await v2Database();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });

    expect(await db.pendingClose.count()).toBe(1);
    expect(await db.pendingClose.get('s1|1')).toMatchObject({
      normalisedUrl: 'https://pending.example/',
      status: 'pending',
    });
    expect((await db.meta.get('taggedFolderId'))?.value).toBe('folder-42');
    expect(await db.tags.where('key').equals('auth').first()).toMatchObject({
      id: 'tag-1',
      name: 'Auth',
      color: 'purple',
    });
    expect(await db.pages.where('tagIds').equals('tag-1').toArray()).toMatchObject([
      {
        key: 'https://saved.example/doc',
        bookmarkId: 'bm-1',
        retrievals: 2,
      },
    ]);

    expect(await db.stashedGroups.count()).toBe(0);
    await db.stashedGroups.put({
      id: 'grp-1',
      title: 'Auth work',
      color: 'purple',
      pageKeys: ['https://saved.example/doc'],
      stashedAt: 500,
    });
    expect(await db.stashedGroups.orderBy('stashedAt').reverse().toArray()).toMatchObject([
      { id: 'grp-1', title: 'Auth work', color: 'purple' },
    ]);
    db.close();
  });
});

describe('Dexie v3 to v4 upgrade (M2 shelfLog)', () => {
  async function v3Database() {
    const idb = new IDBFactory();
    const d = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    d.version(1).stores({ pendingClose: 'key, status, normalisedUrl', meta: 'key' });
    d.version(2).stores({ tags: 'id, &key', pages: 'key, *tagIds, bookmarkId, updatedAt' });
    d.version(3).stores({ stashedGroups: 'id, title, stashedAt' });
    await d.table('pendingClose').bulkAdd([
      {
        key: 's1|1',
        sessionId: 's1',
        tabId: 1,
        normalisedUrl: 'https://pending.example/',
        url: 'https://pending.example/',
        title: 'Pending',
        reason: 'stash',
        status: 'bookmarked',
        bookmarkId: 'bm-9',
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    await d.table('meta').put({ key: 'taggedFolderId', value: 'folder-42' });
    await d.table('tags').add({ id: 't1', name: 'Auth', key: 'auth', color: 'blue', createdAt: 1 });
    await d.table('pages').add({
      key: 'https://saved.example/doc',
      url: 'https://saved.example/doc',
      title: 'Saved',
      tagIds: ['t1'],
      bookmarkId: 'bm-1',
      createdAt: 1,
      updatedAt: 2,
      retrievals: 3,
    });
    await d.table('stashedGroups').add({
      id: 'g1',
      title: 'Grp',
      color: 'red',
      pageKeys: ['https://saved.example/doc'],
      stashedAt: 7,
    });
    d.close();
    return idb;
  }

  it('keeps journal, meta, tag, page and stashedGroups rows and adds an empty usable shelfLog', async () => {
    const idb = await v3Database();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect(await db.pendingClose.get('s1|1')).toMatchObject({
      status: 'bookmarked',
      bookmarkId: 'bm-9',
      reason: 'stash',
    });
    expect((await db.meta.get('taggedFolderId'))?.value).toBe('folder-42');
    expect(await db.tags.where('key').equals('auth').count()).toBe(1);
    expect(await db.pages.where('tagIds').equals('t1').count()).toBe(1);
    expect(await db.pages.where('bookmarkId').equals('bm-1').count()).toBe(1);
    expect(await db.stashedGroups.get('g1')).toMatchObject({ title: 'Grp', stashedAt: 7 });

    expect(await db.shelfLog.count()).toBe(0);
    await db.shelfLog.put({
      id: 'a',
      sessionId: 's1',
      url: 'https://x.example/',
      title: 'X',
      bookmarkId: 'bm-2',
      windowId: 1,
      index: 0,
      shelvedAt: 100,
    });
    expect((await db.shelfLog.orderBy('shelvedAt').toArray()).map((e) => e.id)).toEqual(['a']);
    expect(await db.shelfLog.where('bookmarkId').equals('bm-2').count()).toBe(1);
    db.close();
  });

  it('journal replay still works on the upgraded database', async () => {
    const idb = await v3Database();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    const api = createFakeChromeApi({ autoLoad: false });
    const result = await replayJournal(api, db, {
      now: () => 5,
      locks: createInMemoryLockManager(),
    });
    // The row's bookmark does not exist in this fake browser, so it needs attention, not deletion.
    expect(result.needsAttention.map((r) => r.key)).toEqual(['s1|1']);
    expect(await db.pendingClose.count()).toBe(1);
    db.close();
  });
});
