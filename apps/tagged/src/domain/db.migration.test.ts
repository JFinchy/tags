import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createFakeChromeApi } from '../platform/chrome-api.fake';
import { createInMemoryLockManager } from '../platform/locks';
import { TaggedDb } from './db';
import { replayJournal } from './stash';
import { pagesForTags, tagPage } from './tags';
import { tagCovers } from './tags/match';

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

describe('Dexie v8 to v9 upgrade (M3 dev environments, presets, profiles)', () => {
  async function v8Database() {
    const idb = new IDBFactory();
    const d = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    d.version(1).stores({ pendingClose: 'key, status, normalisedUrl', meta: 'key' });
    d.version(2).stores({ tags: 'id, &key', pages: 'key, *tagIds, bookmarkId, updatedAt' });
    d.version(3).stores({ stashedGroups: 'id, title, stashedAt' });
    d.version(4).stores({ shelfLog: 'id, shelvedAt, bookmarkId' });
    d.version(5).stores({ snapshots: 'id, takenAt, bytes' });
    d.version(6).stores({ snapshots: 'id, takenAt, bytes, seq, restorable' });
    d.version(7).stores({ siteNotes: 'id' });
    d.version(8).stores({ snoozes: 'id, wakeAt, status' });
    await d.table('tags').add({
      id: 'tag-1',
      name: 'Auth',
      key: 'auth',
      color: 'purple',
      createdAt: 10,
    });
    await d.table('snoozes').put({
      id: 'z1',
      wakeAt: 300,
      createdAt: 1,
      items: [],
      sessionId: 's',
      status: 'sleeping',
    });
    await d.table('meta').put({ key: 'k', value: 'v' });
    d.close();
    return idb;
  }

  it('adds empty dev tables and leaves every earlier table untouched', async () => {
    const idb = await v8Database();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect(await db.devEnvironments.count()).toBe(0);
    expect(await db.queryPresets.count()).toBe(0);
    expect(await db.authProfiles.count()).toBe(0);
    expect((await db.tags.get('tag-1'))?.name).toBe('Auth');
    expect((await db.snoozes.get('z1'))?.wakeAt).toBe(300);
    expect((await db.meta.get('k'))?.value).toBe('v');
    db.close();
  });

  it('the new tables are usable and survive a reopen', async () => {
    const idb = await v8Database();
    const first = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    await first.devEnvironments.put({
      id: 'e1',
      label: 'local',
      origin: 'http://localhost:3000',
      createdAt: 1,
    });
    await first.queryPresets.put({ id: 'p1', name: 'debug', params: { debug: '1' }, createdAt: 1 });
    await first.authProfiles.put({
      id: 'a1',
      name: 'admin',
      pattern: 'http://localhost/*',
      createdAt: 1,
    });
    first.close();
    const again = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect((await again.devEnvironments.get('e1'))?.origin).toBe('http://localhost:3000');
    expect((await again.queryPresets.get('p1'))?.params).toEqual({ debug: '1' });
    expect((await again.authProfiles.get('a1'))?.pattern).toBe('http://localhost/*');
    expect(await again.devEnvironments.where('label').equals('local').count()).toBe(1);
    again.close();
  });
});

describe('Dexie v9 to v10 upgrade (M4-1 workspaces)', () => {
  it('keeps existing data and adds an empty workspaces table with a unique name key', async () => {
    const idb = new IDBFactory();
    const old = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    old.version(9).stores({
      tags: 'id, &key',
      pages: 'key, *tagIds, bookmarkId, updatedAt',
      meta: 'key',
    });
    await old.open();
    await old.table('tags').put({ id: 't', name: 'Auth', key: 'auth', color: 'red', createdAt: 1 });
    await old.table('meta').put({ key: 'k', value: 'v' });
    old.close();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect((await db.tags.get('t'))?.name).toBe('Auth');
    expect((await db.meta.get('k'))?.value).toBe('v');
    expect(await db.workspaces.count()).toBe(0);
    const row = {
      id: 'a',
      name: 'W',
      key: 'w',
      color: 'red' as const,
      include: [],
      exclude: [],
      createdAt: 1,
      updatedAt: 1,
    };
    await db.workspaces.add(row);
    await expect(db.workspaces.add({ ...row, id: 'b' })).rejects.toThrow();
    db.close();
  });
});

describe('Dexie v9 to v11 upgrade (M4-2 meaning search)', () => {
  it('adds empty derived tables and keeps the existing data', async () => {
    const idb = new IDBFactory();
    const d = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    d.version(1).stores({ pendingClose: 'key, status, normalisedUrl', meta: 'key' });
    d.version(2).stores({ tags: 'id, &key', pages: 'key, *tagIds, bookmarkId, updatedAt' });
    d.version(3).stores({ stashedGroups: 'id, title, stashedAt' });
    d.version(4).stores({ shelfLog: 'id, shelvedAt, bookmarkId' });
    d.version(5).stores({ snapshots: 'id, takenAt, bytes' });
    d.version(6).stores({ snapshots: 'id, takenAt, bytes, seq, restorable' });
    d.version(7).stores({ siteNotes: 'id' });
    d.version(8).stores({ snoozes: 'id, wakeAt, status' });
    d.version(9).stores({
      devEnvironments: 'id, &label, createdAt',
      queryPresets: 'id, &name, createdAt',
      authProfiles: 'id, &name, createdAt',
    });
    await d.table('pages').put({ key: 'https://a.example/', title: 'A', tagIds: [], updatedAt: 1 });
    await d.table('queryPresets').put({ id: 'p1', name: 'debug', params: {}, createdAt: 1 });
    d.close();

    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect(await db.embeddings.count()).toBe(0);
    expect(await db.excerpts.count()).toBe(0);
    expect((await db.pages.get('https://a.example/'))?.title).toBe('A');
    expect((await db.queryPresets.get('p1'))?.name).toBe('debug');
    await db.excerpts.put({ key: 'https://a.example/', text: 'x', capturedAt: 1 });
    await db.pages.delete('https://a.example/');
    await vi.waitFor(async () => expect(await db.excerpts.count()).toBe(0));
    db.close();
  });
});

describe('Dexie v10 to v11 upgrade (M4-2 over M4-1)', () => {
  it('keeps workspaces and adds empty derived tables', async () => {
    const idb = new IDBFactory();
    const old = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    old
      .version(10)
      .stores({ pages: 'key, *tagIds, bookmarkId, updatedAt', workspaces: 'id, &key' });
    await old.table('workspaces').put({ id: 'w', name: 'W', key: 'w' });
    await old.table('pages').put({ key: 'https://a.example/', title: 'A', tagIds: [] });
    old.close();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect((await db.workspaces.get('w'))?.name).toBe('W');
    expect((await db.pages.get('https://a.example/'))?.title).toBe('A');
    expect(await db.embeddings.count()).toBe(0);
    expect(await db.excerpts.count()).toBe(0);
    db.close();
  });
});

describe('Dexie v11 to v12 upgrade (M4-3a summaries)', () => {
  it('keeps the derived rows and adds an empty summaries table', async () => {
    const idb = new IDBFactory();
    const old = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    old.version(11).stores({
      pages: 'key, *tagIds, bookmarkId, updatedAt',
      meta: 'key',
      embeddings: 'key',
      excerpts: 'key',
    });
    await old.table('pages').put({ key: 'https://a.example/', title: 'A', tagIds: [] });
    await old.table('excerpts').put({ key: 'https://a.example/', text: 'x', capturedAt: 1 });
    old.close();
    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect((await db.excerpts.get('https://a.example/'))?.text).toBe('x');
    expect(await db.summaries.count()).toBe(0);
    await db.summaries.put({ key: 'https://a.example/', text: 's', hash: 'h', createdAt: 1 });
    await db.pages.delete('https://a.example/');
    await vi.waitFor(async () => expect(await db.summaries.count()).toBe(0));
    db.close();
  });
});

describe('Dexie upgrade to v13 (M4-3b learned rules)', () => {
  const v11 = (d: Dexie) => {
    d.version(10).stores({
      pages: 'key, *tagIds, bookmarkId, updatedAt',
      tags: 'id, &key',
      meta: 'key',
      workspaces: 'id, &key',
    });
    d.version(11).stores({ embeddings: 'key', excerpts: 'key' });
  };

  it.each([
    ['v11', v11],
    [
      'v12 (M4-3a summaries)',
      (d: Dexie) => {
        v11(d);
        d.version(12).stores({ summaries: 'key' });
      },
    ],
  ])('adds the learned table to %s and keeps the data', async (_n, declare) => {
    const idb = new IDBFactory();
    const old = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    declare(old);
    await old.table('pages').put({ key: 'https://a.example/', title: 'A', tagIds: ['t'] });
    await old.table('tags').put({ id: 't', key: 'x', name: 'x' });
    await old.table('workspaces').put({ id: 'w', name: 'W', key: 'w' });
    await old.table('meta').put({ key: 'm', value: 1 });
    await old.table('excerpts').put({ key: 'https://a.example/', text: 'x', capturedAt: 1 });
    old.close();

    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    expect(await db.learned.count()).toBe(0);
    expect((await db.pages.get('https://a.example/'))?.tagIds).toEqual(['t']);
    expect((await db.tags.get('t'))?.name).toBe('x');
    expect((await db.workspaces.get('w'))?.name).toBe('W');
    expect((await db.meta.get('m'))?.value).toBe(1);
    expect(await db.excerpts.count()).toBe(1);
    db.close();
  });
});

describe('upgrade from v9, v11, v13, v16 and v17 to the latest, with every older table filled', () => {
  /** The full schema as it stood at v9; v10 and v11 add to it. */
  const V9 = {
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
  };
  const V11 = { ...V9, workspaces: 'id, &key', embeddings: 'key', excerpts: 'key' };
  const V13 = { ...V11, summaries: 'key', learned: 'id' };
  const V16 = { ...V13, githubItems: 'key' };
  const V17 = { ...V16, splitPairs: 'id, *keys, partnerTabId, at' };
  const row = (table: string) => ({
    id: `${table}-id`,
    key: `${table}-key`,
    name: table,
    label: table,
    tagIds: [],
    seq: 1,
  });

  it.each([
    [9, V9],
    [11, V11],
    [13, V13],
    [16, V16],
    [17, V17],
  ])('keeps every row from v%i', async (version, stores) => {
    const idb = new IDBFactory();
    const old = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    old.version(version).stores(stores);
    for (const table of Object.keys(stores)) await old.table(table).put(row(table));
    old.close();

    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    await db.open();
    expect(db.verno).toBe(19);
    for (const table of db.tables.map((t) => t.name)) {
      const rows = await db.table(table).toArray();
      if (table in stores) expect(rows, table).toEqual([row(table)]);
      else expect(rows, table).toEqual([]);
    }
    db.close();
  });

  it('keeps nested tags and what they cover from v13', async () => {
    const idb = new IDBFactory();
    const old = new Dexie('tagged', { indexedDB: idb, IDBKeyRange });
    old.version(13).stores(V13);
    const tags = ['work', 'work/client-a', 'home/garden', 'workshop'].map((name) => ({
      id: name,
      key: name,
      name,
      color: 'blue',
    }));
    const pages = tags.map((t) => ({ key: `https://${t.id.length}.example/`, tagIds: [t.id] }));
    await old.table('tags').bulkPut(tags);
    await old.table('pages').bulkPut(pages);
    old.close();

    const db = new TaggedDb('tagged', { indexedDB: idb, IDBKeyRange });
    await db.open();
    expect(db.verno).toBe(19);
    expect(await db.tags.orderBy('key').toArray()).toEqual(
      [...tags].sort((a, b) => (a.key < b.key ? -1 : 1))
    );
    const covered = async (term: string) =>
      db.pages
        .where('tagIds')
        .anyOf((await db.tags.toArray()).filter((t) => tagCovers(term, t.name)).map((t) => t.id))
        .count();
    expect(await covered('work')).toBe(2);
    expect(await covered('=#work')).toBe(1);
    expect(await covered('home')).toBe(1);
    expect(await db.githubItems.count()).toBe(0);
    db.close();
  });
});
