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

describe('Dexie v4 to v5 upgrade (M2-3 snapshots)', () => {
  async function v4Database() {
    const idb = new IDBFactory();
    const d = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    d.version(1).stores({ pendingClose: 'key, status, normalisedUrl', meta: 'key' });
    d.version(2).stores({ tags: 'id, &key', pages: 'key, *tagIds, bookmarkId, updatedAt' });
    d.version(3).stores({ stashedGroups: 'id, title, stashedAt' });
    d.version(4).stores({ shelfLog: 'id, shelvedAt, bookmarkId' });
    await d.table('pendingClose').add({
      key: 's1|1',
      sessionId: 's1',
      tabId: 1,
      normalisedUrl: 'https://pending.example/',
      url: 'https://pending.example/',
      title: 'Pending',
      reason: 'shelf',
      status: 'bookmarked',
      bookmarkId: 'bm-9',
      createdAt: 1,
      updatedAt: 1,
    });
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
    await d.table('shelfLog').add({
      id: 'sl1',
      sessionId: 's1',
      url: 'https://x.example/',
      title: 'X',
      bookmarkId: 'bm-2',
      windowId: 1,
      index: 0,
      shelvedAt: 100,
    });
    d.close();
    return idb;
  }

  it('keeps every older table and its indexes, and adds an empty usable snapshots table', async () => {
    const idb = await v4Database();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect(await db.pendingClose.get('s1|1')).toMatchObject({
      status: 'bookmarked',
      reason: 'shelf',
    });
    expect(await db.pendingClose.where('status').equals('bookmarked').count()).toBe(1);
    expect((await db.meta.get('taggedFolderId'))?.value).toBe('folder-42');
    expect(await db.tags.where('key').equals('auth').count()).toBe(1);
    expect(await db.pages.where('tagIds').equals('t1').count()).toBe(1);
    expect(await db.stashedGroups.get('g1')).toMatchObject({ title: 'Grp' });
    expect(await db.shelfLog.where('bookmarkId').equals('bm-2').count()).toBe(1);

    expect(await db.snapshots.count()).toBe(0);
    await db.snapshots.bulkPut([
      {
        id: 'a',
        takenAt: 5,
        reason: 'alarm',
        windows: [],
        tabCount: 0,
        hash: 'h',
        bytes: 2,
        seq: 1,
        restorable: 0,
      },
      {
        id: 'b',
        takenAt: 9,
        reason: 'manual',
        windows: [],
        tabCount: 0,
        hash: 'h2',
        bytes: 2,
        seq: 2,
        restorable: 0,
      },
    ]);
    expect((await db.snapshots.orderBy('takenAt').reverse().toArray()).map((s) => s.id)).toEqual([
      'b',
      'a',
    ]);
    db.close();
  });

  it('journal replay still works on the upgraded database', async () => {
    const idb = await v4Database();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    const api = createFakeChromeApi({ autoLoad: false });
    const result = await replayJournal(api, db, {
      now: () => 5,
      locks: createInMemoryLockManager(),
    });
    expect(result.needsAttention.map((r) => r.key)).toEqual(['s1|1']);
    expect(await db.pendingClose.count()).toBe(1);
    db.close();
  });
});

describe('Dexie v5 to v6 upgrade (snapshot seq and restorable)', () => {
  it('backfills seq (from takenAt) and restorable on rows the v5 build wrote, and indexes them', async () => {
    const idb = new IDBFactory();
    const d = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    d.version(1).stores({ pendingClose: 'key, status, normalisedUrl', meta: 'key' });
    d.version(2).stores({ tags: 'id, &key', pages: 'key, *tagIds, bookmarkId, updatedAt' });
    d.version(3).stores({ stashedGroups: 'id, title, stashedAt' });
    d.version(4).stores({ shelfLog: 'id, shelvedAt, bookmarkId' });
    d.version(5).stores({ snapshots: 'id, takenAt, bytes' });
    const tab = (url: string) => ({ url, title: '', pinned: false, index: 0, active: false });
    const win = (urls: string[]) => ({
      windowId: 1,
      focused: true,
      state: 'normal',
      groups: [],
      tabs: urls.map(tab),
    });
    await d.table('snapshots').bulkPut([
      {
        id: 'old',
        takenAt: 100,
        reason: 'alarm',
        windows: [win(['https://a.test/', 'chrome://settings/', 'about:blank'])],
        tabCount: 3,
        hash: 'h1',
        bytes: 10,
      },
      {
        id: 'new',
        takenAt: 200,
        reason: 'manual',
        windows: [win(['file:///x'])],
        tabCount: 1,
        hash: 'h2',
        bytes: 10,
      },
    ]);
    d.close();

    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect((await db.snapshots.orderBy('seq').reverse().toArray()).map((s) => s.id)).toEqual([
      'new',
      'old',
    ]);
    expect(await db.snapshots.get('old')).toMatchObject({ seq: 100, restorable: 2 });
    expect(await db.snapshots.get('new')).toMatchObject({ seq: 200, restorable: 0 });
    expect(await db.snapshots.where('restorable').aboveOrEqual(1).count()).toBe(1);
    db.close();
  });
  it('a corrupt v5 row (no windows, or a window without tabs) never stops the database opening', async () => {
    const idb = new IDBFactory();
    const d = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    d.version(1).stores({ pendingClose: 'key, status, normalisedUrl', meta: 'key' });
    d.version(2).stores({ tags: 'id, &key', pages: 'key, *tagIds, bookmarkId, updatedAt' });
    d.version(3).stores({ stashedGroups: 'id, title, stashedAt' });
    d.version(4).stores({ shelfLog: 'id, shelvedAt, bookmarkId' });
    d.version(5).stores({ snapshots: 'id, takenAt, bytes' });
    const good = {
      windowId: 1,
      focused: true,
      state: 'normal',
      groups: [],
      tabs: [{ url: 'https://a.test/', title: '', pinned: false, index: 0, active: false }],
    };
    const base = { reason: 'alarm', tabCount: 1, hash: 'h', bytes: 10 };
    await d.table('snapshots').bulkPut([
      { ...base, id: 'no-windows', takenAt: 100 },
      { ...base, id: 'null-windows', takenAt: 110, windows: null },
      { ...base, id: 'no-tabs', takenAt: 120, windows: [{ windowId: 1 }] },
      { ...base, id: 'good', takenAt: 130, windows: [good] },
    ]);
    d.close();

    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect(await db.snapshots.count()).toBe(4);
    expect(await db.snapshots.get('no-windows')).toMatchObject({ seq: 100, restorable: 0 });
    expect(await db.snapshots.get('no-tabs')).toMatchObject({ seq: 120, restorable: 0 });
    expect(await db.snapshots.get('good')).toMatchObject({ seq: 130, restorable: 1 });
    db.close();
  });
});

describe('Dexie v6 to v7 upgrade (M2b-1 site notes)', () => {
  async function v6Database() {
    const idb = new IDBFactory();
    const d = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    d.version(1).stores({ pendingClose: 'key, status, normalisedUrl', meta: 'key' });
    d.version(2).stores({ tags: 'id, &key', pages: 'key, *tagIds, bookmarkId, updatedAt' });
    d.version(3).stores({ stashedGroups: 'id, title, stashedAt' });
    d.version(4).stores({ shelfLog: 'id, shelvedAt, bookmarkId' });
    d.version(5).stores({ snapshots: 'id, takenAt, bytes' });
    d.version(6).stores({ snapshots: 'id, takenAt, bytes, seq, restorable' });
    await d.table('pendingClose').put({
      key: 's|1',
      sessionId: 's',
      tabId: 1,
      normalisedUrl: 'https://a.com',
      url: 'https://a.com/',
      title: 'A',
      reason: 'stash',
      status: 'bookmarked',
      bookmarkId: 'bm',
      createdAt: 1,
      updatedAt: 1,
    });
    await d.table('pages').put({
      key: 'https://a.com',
      url: 'https://a.com/',
      title: 'A',
      tagIds: ['t1'],
      createdAt: 1,
      updatedAt: 1,
      retrievals: 2,
    });
    await d.table('snapshots').put({
      id: 'snap',
      takenAt: 5,
      reason: 'manual',
      windows: [],
      tabCount: 0,
      hash: 'h',
      bytes: 2,
      seq: 1,
      restorable: 0,
    });
    await d.table('meta').put({ key: 'k', value: 'v' });
    d.close();
    return idb;
  }

  it('adds an empty siteNotes table and leaves every earlier table untouched', async () => {
    const idb = await v6Database();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect(await db.siteNotes.count()).toBe(0);
    expect((await db.pendingClose.get('s|1'))?.bookmarkId).toBe('bm');
    expect((await db.pages.get('https://a.com'))?.retrievals).toBe(2);
    expect((await db.snapshots.get('snap'))?.seq).toBe(1);
    expect((await db.meta.get('k'))?.value).toBe('v');
    expect(await db.snapshots.where('restorable').equals(0).count()).toBe(1);
    await db.siteNotes.put({ id: 'r1', description: 'work docs', updatedAt: 3 });
    expect((await db.siteNotes.get('r1'))?.description).toBe('work docs');
    db.close();
  });

  it('a database that already is at v7 reopens with its notes', async () => {
    const idb = await v6Database();
    const first = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    await first.siteNotes.put({ id: 'r1', description: 'kept', updatedAt: 1 });
    first.close();
    const again = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect((await again.siteNotes.get('r1'))?.description).toBe('kept');
    again.close();
  });
});

describe('Dexie v7 to v8 upgrade (M2b-2 snoozes)', () => {
  async function v7Database() {
    const idb = new IDBFactory();
    const d = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    d.version(1).stores({ pendingClose: 'key, status, normalisedUrl', meta: 'key' });
    d.version(2).stores({ tags: 'id, &key', pages: 'key, *tagIds, bookmarkId, updatedAt' });
    d.version(3).stores({ stashedGroups: 'id, title, stashedAt' });
    d.version(4).stores({ shelfLog: 'id, shelvedAt, bookmarkId' });
    d.version(5).stores({ snapshots: 'id, takenAt, bytes' });
    d.version(6).stores({ snapshots: 'id, takenAt, bytes, seq, restorable' });
    d.version(7).stores({ siteNotes: 'id' });
    await d.table('pendingClose').put({
      key: 's|1',
      sessionId: 's',
      tabId: 1,
      normalisedUrl: 'https://a.com',
      url: 'https://a.com/',
      title: 'A',
      reason: 'shelf',
      status: 'bookmarked',
      bookmarkId: 'bm',
      createdAt: 1,
      updatedAt: 1,
    });
    await d.table('stashedGroups').put({
      id: 'g1',
      title: 'Work',
      color: 'blue',
      pageKeys: ['https://a.com'],
      stashedAt: 4,
    });
    await d.table('shelfLog').put({
      id: 'l1',
      sessionId: 's',
      url: 'https://a.com/',
      title: 'A',
      bookmarkId: 'bm',
      windowId: 1,
      index: 0,
      shelvedAt: 9,
    });
    await d.table('siteNotes').put({ id: 'r1', description: 'docs', updatedAt: 2 });
    await d.table('meta').put({ key: 'k', value: 'v' });
    d.close();
    return idb;
  }

  it('adds an empty, indexed snoozes table and leaves every earlier table untouched', async () => {
    const idb = await v7Database();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect(await db.snoozes.count()).toBe(0);
    expect((await db.pendingClose.get('s|1'))?.reason).toBe('shelf');
    expect((await db.stashedGroups.get('g1'))?.shelf).toBeUndefined();
    expect((await db.shelfLog.get('l1'))?.groupStashId).toBeUndefined();
    expect((await db.siteNotes.get('r1'))?.description).toBe('docs');
    expect((await db.meta.get('k'))?.value).toBe('v');
    const base = {
      createdAt: 1,
      items: [{ url: 'https://a.com/', title: 'A', pinned: false, index: 0 }],
      sessionId: 's',
    };
    await db.snoozes.bulkPut([
      { ...base, id: 'a', wakeAt: 300, status: 'sleeping' },
      { ...base, id: 'b', wakeAt: 100, status: 'sleeping' },
      { ...base, id: 'c', wakeAt: 200, status: 'woken' },
    ]);
    const due = await db.snoozes.where('wakeAt').belowOrEqual(250).toArray();
    expect(due.map((r) => r.id).sort()).toEqual(['b', 'c']);
    expect(await db.snoozes.where('status').equals('sleeping').count()).toBe(2);
    db.close();
  });

  it('a database that already is at v8 reopens with its snoozes', async () => {
    const idb = await v7Database();
    const first = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    await first.snoozes.put({
      id: 'x',
      wakeAt: 5,
      createdAt: 1,
      items: [],
      sessionId: 's',
      status: 'sleeping',
    });
    first.close();
    const again = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect((await again.snoozes.get('x'))?.wakeAt).toBe(5);
    again.close();
  });

  it('journal replay still works on the upgraded database', async () => {
    const idb = await v7Database();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    const api = createFakeChromeApi({ autoLoad: false });
    const result = await replayJournal(api, db, {
      now: () => 5,
      locks: createInMemoryLockManager(),
    });
    expect(
      result.completed + result.completedUnproven + result.needsAttention.length
    ).toBeGreaterThan(0);
    db.close();
  });
});
