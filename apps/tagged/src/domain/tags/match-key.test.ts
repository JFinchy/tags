import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../test-support/env';
import { buildExport, importExport, RESET_CONFIRM, resetData } from '../data';
import { TaggedDb } from '../db';
import { parse } from '../palette/parse';
import { ArchiveIndex, rank, resolveArchive } from '../palette/rank';
import { recordArchivedPage } from '../stash/stash';
import { combineNotes, normalisedKey } from '../url-key';
import { tagPage, untagPage } from './tags';

const WORK = {};
const PR = 'https://github.com/acme/tags/pull/482';

const open: Dexie[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

describe('tags-l5ci: matchKey write-side sub-page archive keying', () => {
  it('saves files, commits, and checks tabs of one PR as one record', async () => {
    const env = makeEnv();
    try {
      const clock = { now: () => 1000, work: WORK };
      const first = await tagPage(
        env.db,
        { url: `${PR}/files`, title: 'PR #482 files' },
        ['work'],
        clock
      );
      const second = await tagPage(
        env.db,
        { url: `${PR}/commits`, title: 'PR #482 commits' },
        ['review'],
        clock
      );
      const third = await tagPage(
        env.db,
        { url: `${PR}/checks`, title: 'PR #482 checks' },
        ['ci'],
        clock
      );

      expect(second.key).toBe(first.key);
      expect(third.key).toBe(first.key);
      expect(first.matchKey).toBeDefined();
      expect(await env.db.pages.count()).toBe(1);
      const tags = await env.db.tags.toArray();
      const stored = await env.db.pages.get(first.key);
      expect(stored?.tagIds.length).toBe(tags.length);
      expect(tags.map((t) => t.name).sort()).toEqual(['ci', 'review', 'work']);
    } finally {
      env.close();
    }
  });

  it('keeps two PRs with the same number in different repositories separate', async () => {
    const env = makeEnv();
    try {
      const clock = { now: () => 1000, work: WORK };
      const a = await tagPage(
        env.db,
        { url: 'https://github.com/acme/one/pull/42/files' },
        ['one'],
        clock
      );
      const b = await tagPage(
        env.db,
        { url: 'https://github.com/acme/two/pull/42/files' },
        ['two'],
        clock
      );
      expect(a.key).not.toBe(b.key);
      expect(a.matchKey).not.toBe(b.matchKey);
      expect(await env.db.pages.count()).toBe(2);
    } finally {
      env.close();
    }
  });

  it('joins duplicate matchKey records on v19->v20 upgrade without losing any tag or note, and round-trips notes through export/import', async () => {
    const idb = new IDBFactory();
    const v19 = new Dexie('tagged-l5ci', { indexedDB: idb, IDBKeyRange });
    v19.version(19).stores({
      pendingClose: 'key, status, normalisedUrl',
      meta: 'key',
      tags: 'id, &key',
      pages: 'key, *tagIds, bookmarkId, updatedAt',
      stashedGroups: 'id, title, stashedAt',
      shelfLog: 'id, shelvedAt, bookmarkId',
      snapshots: 'id, takenAt, bytes, seq, restorable',
      siteNotes: 'id',
      snoozes: 'id, wakeAt, status',
      devEnvironments: 'id, label, createdAt',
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
      savedPaths: 'id, site',
      refusals: 'key',
      history: 'id, at',
    });
    open.push(v19);
    const filesUrl = `${PR}/files`;
    const commitsUrl = `${PR}/commits`;
    const filesKey = normalisedKey(filesUrl);
    const commitsKey = normalisedKey(commitsUrl);

    await v19.table('tags').bulkAdd([
      { id: 't1', name: 'work', key: 'work', color: 'blue', createdAt: 1 },
      { id: 't2', name: 'review', key: 'review', color: 'green', createdAt: 2 },
    ]);
    await v19.table('pages').bulkAdd([
      {
        key: filesKey,
        url: filesUrl,
        title: 'PR 482 files',
        tagIds: ['t1'],
        note: 'Note from files tab',
        createdAt: 10,
        updatedAt: 20,
        retrievals: 1,
      },
      {
        key: commitsKey,
        url: commitsUrl,
        title: 'PR 482 commits',
        tagIds: ['t2'],
        note: 'Note from commits tab',
        createdAt: 15,
        updatedAt: 30,
        retrievals: 3,
      },
    ]);
    await v19.table('stashedGroups').add({
      id: 'g1',
      title: 'PRs',
      color: 'blue',
      pageKeys: [commitsKey],
      stashedAt: 50,
    });
    await v19.table('reading').add({
      key: commitsKey,
      status: 'unread',
      addedAt: 55,
    });
    v19.close();

    const upgraded = new TaggedDb('tagged-l5ci', { indexedDB: idb, IDBKeyRange });
    open.push(upgraded);
    const pages = await upgraded.pages.toArray();
    expect(pages).toHaveLength(1);
    const keeper = pages[0]!;
    expect(keeper.key).toBe(filesKey);
    expect(keeper.tagIds.sort()).toEqual(['t1', 't2']);
    expect(keeper.note).toContain('Note from files tab');
    expect(keeper.note).toContain('Note from commits tab');
    expect(keeper.retrievals).toBe(3);
    expect(keeper.matchKey).toBeDefined();

    const group = await upgraded.stashedGroups.get('g1');
    expect(group?.pageKeys).toEqual([filesKey]);
    const readingRow = await upgraded.reading.get(filesKey);
    expect(readingRow?.status).toBe('unread');
    expect(await upgraded.reading.get(commitsKey)).toBeUndefined();

    // Verify export -> reset -> import keeps both notes.
    const env = makeEnv();
    try {
      const exported = await buildExport(env.api, upgraded, {
        appVersion: '1.0.0',
        now: () => 100,
        sites: env.sites,
      });
      await resetData({ api: env.api, db: upgraded, locks: env.locks, now: () => 200 });
      await importExport(
        { api: env.api, db: upgraded, locks: env.locks, sites: env.sites, now: () => 300 },
        exported.json,
        { includeSettings: false }
      );
      expect(RESET_CONFIRM).toBeDefined();
      const reimported = await upgraded.pages.get(filesKey);
      expect(reimported?.note).toContain('Note from files tab');
      expect(reimported?.note).toContain('Note from commits tab');
    } finally {
      env.close();
    }
  });

  it('finds a sub-page archive record from the base PR tab and deduplicates in palette rank', async () => {
    const env = makeEnv();
    try {
      const saved = await tagPage(
        env.db,
        { url: `${PR}/files`, title: 'PR #482 files' },
        ['work'],
        { now: () => 1000, work: WORK }
      );
      const tags = await env.db.tags.toArray();
      const archive = new ArchiveIndex(resolveArchive([saved], tags));
      expect(archive.findForUrl(PR, WORK)?.input.tagNames).toEqual(['work']);

      const ranked = rank({
        query: parse(''),
        openTabs: [{ id: 1, windowId: 1, url: PR, title: 'PR #482' }],
        mruOrder: [1],
        archive,
        now: 2000,
        work: WORK,
      });
      expect(ranked).toHaveLength(1);
      expect(ranked[0]).toMatchObject({ kind: 'tab', archived: true, tagNames: ['work'] });
    } finally {
      env.close();
    }
  });

  it('combineNotes keeps distinct text and avoids duplicating identical notes', () => {
    expect(combineNotes('a', 'b')).toBe('a\n\nb');
    expect(combineNotes('same', 'same')).toBe('same');
    expect(combineNotes(undefined, 'only')).toBe('only');
    expect(combineNotes('only', undefined)).toBe('only');
    expect(combineNotes(undefined, undefined)).toBeUndefined();
  });

  it('dedupes recordArchivedPage and untagPage across sub-pages when work is supplied', async () => {
    const env = makeEnv();
    try {
      await recordArchivedPage(
        env.db,
        {
          key: normalisedKey(`${PR}/files`),
          url: `${PR}/files`,
          title: 'PR #482 files',
          bookmarkId: 'bm-1',
          at: 1000,
        },
        WORK
      );
      await recordArchivedPage(
        env.db,
        {
          key: normalisedKey(`${PR}/commits`),
          url: `${PR}/commits`,
          title: 'PR #482 commits',
          bookmarkId: 'bm-2',
          at: 2000,
        },
        WORK
      );
      expect(await env.db.pages.count()).toBe(1);
      await tagPage(env.db, { url: `${PR}/files` }, ['review'], { now: () => 2500, work: WORK });
      expect(await untagPage(env.db, PR, 'review', { now: () => 3000, work: WORK })).toBe(true);
      expect((await env.db.pages.toArray())[0]?.tagIds).toEqual([]);
    } finally {
      env.close();
    }
  });

  it('preserves Tagged-owned source: undefined during v19->v20 matchKey merge', async () => {
    const idb = new IDBFactory();
    const v19 = new Dexie('tagged-l5ci-source', { indexedDB: idb, IDBKeyRange });
    v19.version(19).stores({
      pendingClose: 'key, status, normalisedUrl',
      meta: 'key',
      tags: 'id, &key',
      pages: 'key, *tagIds, bookmarkId, updatedAt',
      stashedGroups: 'id, title, stashedAt',
      shelfLog: 'id, shelvedAt, bookmarkId',
      snapshots: 'id, takenAt, bytes, seq, restorable',
      siteNotes: 'id',
      snoozes: 'id, wakeAt, status',
      devEnvironments: 'id, label, createdAt',
      queryPresets: 'id, &name, createdAt',
      authProfiles: 'id, &name, createdAt',
      workspaces: 'id, &key',
      embeddings: 'key',
      excerpts: 'key',
      summaries: 'key',
      reading: 'key, state, rank',
      savedPaths: 'id',
      refusals: 'key, at',
      learned: 'id, domain, kind',
    });
    await v19.open();
    await v19.table('pages').bulkPut([
      {
        key: normalisedKey(PR),
        url: PR,
        title: 'PR #482',
        tagIds: [],
        bookmarkId: 'bm-tagged',
        createdAt: 1000,
        updatedAt: 1000,
        retrievals: 1,
      },
      {
        key: normalisedKey(`${PR}/files`),
        url: `${PR}/files`,
        title: 'PR #482 files',
        tagIds: [],
        bookmarkId: 'bm-adopted',
        source: 'adopted',
        createdAt: 2000,
        updatedAt: 2000,
        retrievals: 0,
      },
    ]);
    v19.close();

    const upgraded = new TaggedDb('tagged-l5ci-source', { indexedDB: idb, IDBKeyRange });
    open.push(upgraded);
    await upgraded.open();
    const rows = await upgraded.pages.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.bookmarkId).toBe('bm-tagged');
    expect(rows[0]?.source).toBeUndefined();
  });

  it('recomputes matchKey on import and merges sub-page imports keeping both notes', async () => {
    const env1 = makeEnv();
    const env2 = makeEnv();
    try {
      await tagPage(env1.db, { url: `${PR}/files`, title: 'Files' }, ['work'], {
        now: () => 1000,
        work: WORK,
      });
      await env1.db.pages.update(normalisedKey(`${PR}/files`), { note: 'note from files' });
      const exp1 = await buildExport(env1.api, env1.db, {
        appVersion: '1.0.0',
        now: () => 2000,
        sites: env1.sites,
      });

      const r1 = await importExport(
        { api: env2.api, db: env2.db, locks: env2.locks, sites: env2.sites, now: () => 3000 },
        exp1.json,
        { includeSettings: false }
      );
      expect(r1.ok).toBe(true);
      const imported = await env2.db.pages.get(normalisedKey(`${PR}/files`));
      expect(imported?.matchKey).toBeDefined();

      const env3 = makeEnv();
      try {
        await tagPage(env3.db, { url: `${PR}/commits`, title: 'Commits' }, ['review'], {
          now: () => 1500,
          work: WORK,
        });
        await env3.db.pages.update(normalisedKey(`${PR}/commits`), { note: 'note from commits' });
        const exp2 = await buildExport(env3.api, env3.db, {
          appVersion: '1.0.0',
          now: () => 2500,
          sites: env3.sites,
        });
        const r2 = await importExport(
          { api: env2.api, db: env2.db, locks: env2.locks, sites: env2.sites, now: () => 4000 },
          exp2.json,
          { includeSettings: false }
        );
        expect(r2.ok).toBe(true);
        const rows = await env2.db.pages.toArray();
        expect(rows).toHaveLength(1);
        expect(rows[0]?.note).toContain('note from files');
        expect(rows[0]?.note).toContain('note from commits');
      } finally {
        env3.close();
      }
    } finally {
      env1.close();
      env2.close();
    }
  });

  it('keeps sub-page note and tags when base key appears later in the same import chunk', async () => {
    const env = makeEnv();
    try {
      await tagPage(env.db, { url: PR, title: 'Base PR' }, ['local'], {
        now: () => 1000,
        work: WORK,
      });
      await env.db.pages.update(normalisedKey(PR), { note: 'local note' });

      const exported = await buildExport(env.api, env.db, {
        appVersion: '1.0.0',
        now: () => 2000,
        sites: env.sites,
      });
      const parsed = JSON.parse(exported.json) as { pages: Array<Record<string, unknown>> };
      parsed.pages = [
        {
          key: normalisedKey(`${PR}/files`),
          url: `${PR}/files`,
          title: 'PR files',
          tags: ['from-files'],
          note: 'files note',
          createdAt: 1100,
          updatedAt: 1100,
          retrievals: 0,
        },
        {
          key: normalisedKey(PR),
          url: PR,
          title: 'Base PR',
          tags: ['from-base'],
          note: 'base note',
          createdAt: 1200,
          updatedAt: 1200,
          retrievals: 0,
        },
      ];
      const payload = JSON.stringify(parsed);
      const r = await importExport(
        { api: env.api, db: env.db, locks: env.locks, sites: env.sites, now: () => 3000 },
        payload,
        { includeSettings: false }
      );
      expect(r.ok).toBe(true);
      const rows = await env.db.pages.toArray();
      expect(rows).toHaveLength(1);
      const tags = (await env.db.tags.toArray()).map((t) => t.name).sort();
      expect(tags).toEqual(['from-base', 'from-files', 'local']);
      expect(rows[0]?.note).toContain('local note');
      expect(rows[0]?.note).toContain('files note');
      expect(rows[0]?.note).toContain('base note');
    } finally {
      env.close();
    }
  });
});
