import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createInMemoryLockManager } from '../../platform/locks';
import { makeEnv } from '../../test-support/env';
import { resetData } from '../data';
import { TaggedDb } from '../db';
import { tagPage } from '../tags/tags';
import { purgePrivateHistory } from './purge';
import {
  beginHistoryStep,
  finishHistoryStep,
  HISTORY_RETENTION_MS,
  type HistoryAdapter,
  listHistory,
  pruneHistory,
  recordHistoryInTx,
  redoHistoryStep,
  undoHistoryStep,
} from './store';
import { tagHistoryAdapter } from './tags-adapter';

describe('History log and undo (tags-r9jv)', () => {
  it('writes ahead, trims afterwards, and undoes/redoes tag changes across a simulated restart', async () => {
    const idb = new IDBFactory();
    const db1 = new TaggedDb('hist-restart', { indexedDB: idb, IDBKeyRange });
    const locks = createInMemoryLockManager();
    try {
      const page = await tagPage(db1, { url: 'https://example.com/a', title: 'A' }, ['work'], {
        now: () => 1_000,
      });
      const tag = (await db1.tags.toArray())[0];
      expect(tag).toBeDefined();

      const pending = await beginHistoryStep(db1, {
        kind: 'tags.change',
        label: 'Added #work',
        place: 'dialog',
        at: 1_000,
        urls: [page.url],
        parts: [
          {
            id: 'p1',
            payload: {
              pageKey: page.key,
              url: page.url,
              tagId: tag!.id,
              tagName: 'work',
              action: 'add',
            },
          },
          { id: 'p2', payload: { unused: true } },
        ],
      });
      expect(pending?.status).toBe('pending');
      const done = await finishHistoryStep(db1, pending!.id, ['p1']);
      expect(done?.status).toBe('done');
      expect(done?.parts).toHaveLength(1);
      db1.close();

      // Reopen DB to simulate browser restart.
      const db2 = new TaggedDb('hist-restart', { indexedDB: idb, IDBKeyRange });
      try {
        const deps = {
          db: db2,
          locks,
          now: () => 2_000,
          adapters: { 'tags.change': tagHistoryAdapter },
        };
        const undone = await undoHistoryStep(deps, done!.id, 'dialog');
        expect(undone.ok).toBe(true);
        expect(undone.status).toBe('undone');
        expect((await db2.pages.get(page.key))?.tagIds).toEqual([]);

        const redone = await redoHistoryStep(deps, done!.id, 'dialog');
        expect(redone.ok).toBe(true);
        expect(redone.status).toBe('done');
        expect((await db2.pages.get(page.key))?.tagIds).toEqual([tag!.id]);
      } finally {
        db2.close();
      }
    } finally {
      db1.close();
    }
  });

  it('retries only failed parts on Undo and serializes concurrent calls', async () => {
    const env = makeEnv();
    try {
      const calls: string[] = [];
      let failOnce = true;
      const flaky: HistoryAdapter = {
        async undoPart(part) {
          calls.push(part.id);
          if (part.id === 'p1' && failOnce) {
            failOnce = false;
            return { status: 'failed', note: 'temporary error' };
          }
          return { status: 'ok' };
        },
        async redoPart() {
          return { status: 'ok' };
        },
      };
      const row = await env.db.transaction('rw', env.db.history, () =>
        recordHistoryInTx(env.db, {
          kind: 'flaky',
          label: 'Two parts',
          place: 'page',
          at: 1_000,
          parts: [
            { id: 'p1', payload: {} },
            { id: 'p2', payload: {} },
          ],
        })
      );
      const deps = { db: env.db, locks: env.locks, now: () => 2_000, adapters: { flaky } };
      const first = await undoHistoryStep(deps, row!.id, 'page');
      expect(first.ok).toBe(false);
      expect(first.status).toBe('partial');
      expect(calls).toEqual(['p2', 'p1']);

      // Retrying Undo only runs p1, never repeating already-undone p2.
      const second = await undoHistoryStep(deps, row!.id, 'page');
      expect(second.ok).toBe(true);
      expect(second.status).toBe('undone');
      expect(calls).toEqual(['p2', 'p1', 'p1']);

      // Two concurrent calls on an already-undone entry stay idempotent.
      const [a, b] = await Promise.all([
        undoHistoryStep(deps, row!.id, 'page'),
        undoHistoryStep(deps, row!.id, 'page'),
      ]);
      expect(a.status).toBe('undone');
      expect(b.status).toBe('undone');
    } finally {
      env.close();
    }
  });

  it('enforces place permissions, 7-day retention, private purge, deleted-tag note, and reset', async () => {
    const env = makeEnv();
    try {
      const deps = {
        db: env.db,
        locks: env.locks,
        now: () => 1_000,
        adapters: { 'tags.change': tagHistoryAdapter },
      };
      const pageOnly = await recordHistoryInTx(env.db, {
        kind: 'tags.change',
        label: 'Page only',
        place: 'page',
        at: 1_000,
        parts: [{ id: 'p1', payload: {} }],
      });
      const privateSkipped = await recordHistoryInTx(env.db, {
        kind: 'tags.change',
        label: 'Private',
        place: 'dialog',
        at: 1_000,
        urls: ['https://secret.example/x'],
        isPrivate: (u) => u.includes('secret.example'),
        parts: [],
      });
      expect(privateSkipped).toBeUndefined();

      expect(await listHistory(env.db, 'dialog', 2_000)).toEqual([]);
      expect((await listHistory(env.db, 'page', 2_000)).map((r) => r.id)).toEqual([pageOnly!.id]);
      expect((await undoHistoryStep(deps, pageOnly!.id, 'dialog')).status).toBe('refused');

      // Deleted tag is skipped with a note.
      const p = await tagPage(env.db, { url: 'https://pub.example/1' }, ['temp'], {
        now: () => 1_000,
      });
      const t = (await env.db.tags.toArray())[0]!;
      const delEntry = await recordHistoryInTx(env.db, {
        kind: 'tags.change',
        label: 'Removed #temp',
        place: 'dialog',
        at: 1_500,
        urls: [p.url],
        parts: [
          {
            id: 'd1',
            payload: { pageKey: p.key, url: p.url, tagId: t.id, tagName: 'temp', action: 'remove' },
          },
        ],
      });
      await env.db.tags.delete(t.id);
      const skipped = await undoHistoryStep(deps, delEntry!.id, 'dialog');
      expect(skipped.status).toBe('undone');
      expect(skipped.notes[0]).toContain('#temp');

      // Private purge removes entries mentioning a site that turns private.
      await purgePrivateHistory(env.db, (u) => u.includes('pub.example'));
      expect(await env.db.history.get(delEntry!.id)).toBeUndefined();

      // 7-day retention pruning.
      expect(await pruneHistory(env.db, 1_000 + HISTORY_RETENTION_MS)).toBe(1);
      expect(await env.db.history.count()).toBe(0);

      // Reset clears history.
      await recordHistoryInTx(env.db, {
        kind: 'tags.change',
        label: 'Reset me',
        place: 'dialog',
        at: 2_000,
        parts: [],
      });
      await resetData({ api: env.api, db: env.db, locks: env.locks, now: () => 3_000 });
      expect(await env.db.history.count()).toBe(0);
    } finally {
      env.close();
    }
  });

  it('checkpoints each part on throw, refuses redo on pending, and never resurrects purged rows', async () => {
    const env = makeEnv();
    try {
      const pending = await beginHistoryStep(env.db, {
        kind: 'tags.change',
        label: 'Pending action',
        place: 'page',
        at: 1_000,
        parts: [{ id: 'p1', payload: {} }],
      });
      const redoPending = await redoHistoryStep(
        {
          db: env.db,
          locks: env.locks,
          now: () => 2_000,
          adapters: { 'tags.change': tagHistoryAdapter },
        },
        pending!.id,
        'page'
      );
      expect(redoPending.ok).toBe(false);
      expect(redoPending.status).toBe('pending');
      expect((await env.db.history.get(pending!.id))?.status).toBe('pending');

      // Throwing adapter still checkpoints already-completed part p2 so retry skips it.
      const calls: string[] = [];
      let throwOnce = true;
      const throwing: HistoryAdapter = {
        async undoPart(part) {
          calls.push(part.id);
          if (part.id === 'p1' && throwOnce) {
            throwOnce = false;
            throw new Error('boom');
          }
          return { status: 'ok' };
        },
        async redoPart() {
          return { status: 'ok' };
        },
      };
      const two = await recordHistoryInTx(env.db, {
        kind: 'throwing',
        label: 'Two parts',
        place: 'page',
        at: 2_000,
        parts: [
          { id: 'p1', payload: {} },
          { id: 'p2', payload: {} },
        ],
      });
      const first = await undoHistoryStep(
        { db: env.db, locks: env.locks, now: () => 3_000, adapters: { throwing } },
        two!.id,
        'page'
      );
      expect(first.ok).toBe(false);
      expect(first.status).toBe('partial');
      expect(first.notes).toContain('boom');
      expect(calls).toEqual(['p2', 'p1']);
      const afterFirst = await env.db.history.get(two!.id);
      expect(afterFirst?.parts.find((p) => p.id === 'p2')?.undone).toBe(true);

      const second = await undoHistoryStep(
        { db: env.db, locks: env.locks, now: () => 4_000, adapters: { throwing } },
        two!.id,
        'page'
      );
      expect(second.ok).toBe(true);
      expect(calls).toEqual(['p2', 'p1', 'p1']);

      // Concurrent purge during slow undo must not resurrect the deleted row.
      let release!: () => void;
      const gate = new Promise<void>((r) => {
        release = r;
      });
      const slow: HistoryAdapter = {
        async undoPart() {
          await gate;
          return { status: 'ok' };
        },
        async redoPart() {
          return { status: 'ok' };
        },
      };
      const doomed = await recordHistoryInTx(env.db, {
        kind: 'slow',
        label: 'Doomed',
        place: 'page',
        at: 5_000,
        urls: ['https://turn-private.example/a'],
        parts: [{ id: 's1', payload: { url: 'https://turn-private.example/a' } }],
      });
      const undoPromise = undoHistoryStep(
        { db: env.db, locks: env.locks, now: () => 6_000, adapters: { slow } },
        doomed!.id,
        'page'
      );
      await env.db.history.delete(doomed!.id);
      release();
      await undoPromise;
      expect(await env.db.history.get(doomed!.id)).toBeUndefined();
    } finally {
      env.close();
    }
  });
});
