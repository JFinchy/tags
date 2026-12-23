import { describe, expect, it, vi } from 'vitest';
import { makeEnv } from '../../test-support/env';
import { UNDO_META_KEY } from '../bulk/close';
import type { Snapshot, SnapshotWindow } from '../db';
import { MRU_LOCAL_KEY } from '../mru';
import { SEEN_LOCAL_KEY, saveActivity } from '../shelf/activity';
import { countRestorable, estimateBytes, hashWindows } from '../snapshots/capture';
import { MEMORY_CLAIMS_KEY } from './memory';
import { purgePrivateState, registerPrivatePurge } from './purge';

const deps = (env: ReturnType<typeof makeEnv>) => ({
  api: env.api,
  sites: env.sites,
  mru: env.mru,
  db: env.db,
  locks: env.locks,
});

const URL_PRIVATE = 'https://secret.example/inbox';
const URL_PUBLIC = 'https://public.example/a';

async function localUrls(env: ReturnType<typeof makeEnv>) {
  const local = await env.api.storage.local.get([MRU_LOCAL_KEY, SEEN_LOCAL_KEY]);
  return JSON.stringify(local);
}

describe('private URLs never reach storage.local', () => {
  it('the MRU copy leaves a private tab out, and a site turning private purges it', async () => {
    const env = makeEnv();
    try {
      await env.sites.ready();
      const a = env.api.fake.addTab({ url: URL_PRIVATE, active: true });
      const b = env.api.fake.addTab({ url: URL_PUBLIC, active: false });
      await env.api.tabs.update(b.id, { active: true });
      await env.api.tabs.update(a.id, { active: true });
      await env.mru.flush();
      // Not private yet: the saved copy has both URLs.
      expect(await localUrls(env)).toContain('secret.example');
      await env.sites.create({ pattern: 'secret.example', private: true });
      await purgePrivateState(deps(env));
      expect(await localUrls(env)).not.toContain('secret.example');
      expect(await localUrls(env)).toContain('public.example');
      // The tab id is still in the (session) order: previous-tab keeps working.
      expect(await env.mru.order()).toContain(a.id);
      // Later writes keep it out.
      await env.mru.flush();
      expect(await localUrls(env)).not.toContain('secret.example');
    } finally {
      env.close();
    }
  });

  it('a very long private URL saved before the fix is purged', async () => {
    const env = makeEnv();
    try {
      await env.sites.ready();
      const long = `${URL_PRIVATE}?q=${'a'.repeat(9_000)}`;
      const a = env.api.fake.addTab({ url: long, active: false });
      await saveActivity(env.api, 's', [a], new Map([[a.id, 5000]]), () => false);
      expect(await localUrls(env)).toContain('secret.example');
      await env.sites.create({ pattern: 'secret.example', private: true });
      await purgePrivateState(deps(env));
      expect(await localUrls(env)).not.toContain('secret.example');
    } finally {
      env.close();
    }
  });

  it('the Shelf activity ledger: saving skips private tabs and a rule change purges old entries', async () => {
    const env = makeEnv();
    try {
      await env.sites.ready();
      const a = env.api.fake.addTab({ url: URL_PRIVATE, active: false });
      const b = env.api.fake.addTab({ url: URL_PUBLIC, active: false });
      const times = new Map([
        [a.id, 5000],
        [b.id, 6000],
      ]);
      await saveActivity(env.api, 's', [a, b], times, () => false);
      expect(await localUrls(env)).toContain('secret.example');
      // A rule change purges the stored entry.
      const off = registerPrivatePurge(deps(env));
      await env.sites.create({ pattern: 'secret.example', private: true });
      await vi.waitFor(async () => expect(await localUrls(env)).not.toContain('secret.example'));
      off();
      expect(await localUrls(env)).toContain('public.example');
      // And a save through the guard never writes it.
      await saveActivity(env.api, 's', [a, b], times, (u) => env.sites.isPrivateUrl(u));
      expect(await localUrls(env)).not.toContain('secret.example');
      expect(await localUrls(env)).toContain('public.example');
    } finally {
      env.close();
    }
  });

  it('the keep-loaded claims copy loses private hosts and keeps public ones', async () => {
    const env = makeEnv();
    try {
      await env.sites.ready();
      await env.api.storage.local.set({
        [MEMORY_CLAIMS_KEY]: [
          [1, 'secret.example'],
          [2, 'public.example'],
        ],
      });
      await env.sites.create({ pattern: 'secret.example', private: true });
      await purgePrivateState(deps(env));
      const claims = (await env.api.storage.local.get(MEMORY_CLAIMS_KEY))[MEMORY_CLAIMS_KEY];
      expect(claims).toEqual([[2, 'public.example']]);
      // Nothing left: the key itself goes.
      await env.sites.create({ pattern: 'public.example', private: true });
      await purgePrivateState(deps(env));
      expect(
        (await env.api.storage.local.get(MEMORY_CLAIMS_KEY))[MEMORY_CLAIMS_KEY]
      ).toBeUndefined();
    } finally {
      env.close();
    }
  });

  describe('stored snapshots and the bulk Undo record', () => {
    const tab = (url: string, index: number, groupId?: number) => ({
      url,
      title: url,
      pinned: false,
      index,
      active: false,
      ...(groupId === undefined ? {} : { groupId }),
    });
    const row = (seq: number, urls: string[], groupId?: number): Snapshot => {
      const windows: SnapshotWindow[] = [
        {
          windowId: 1,
          focused: true,
          state: 'normal',
          tabs: urls.map((u, i) => tab(u, i, i === 0 ? groupId : undefined)),
          groups:
            groupId === undefined
              ? []
              : [{ id: groupId, title: 'Secret plans', color: 'red', collapsed: false }],
        },
      ];
      return {
        id: `s${seq}`,
        takenAt: 1_000 * seq,
        reason: 'alarm',
        windows,
        tabCount: urls.length,
        hash: hashWindows(windows),
        bytes: estimateBytes(windows),
        seq,
        restorable: countRestorable(windows),
      };
    };

    it('removes the private tabs from every row, recomputing count, hash, bytes and restorable', async () => {
      const env = makeEnv();
      try {
        await env.sites.ready();
        await env.db.snapshots.bulkPut([
          row(1, [URL_PRIVATE, URL_PUBLIC], 7),
          row(2, [URL_PUBLIC]),
          row(3, [URL_PUBLIC]),
          row(4, [URL_PUBLIC]),
        ]);
        await env.sites.create({ pattern: 'secret.example', private: true });
        await purgePrivateState(deps(env));
        const after = await env.db.snapshots.get('s1');
        expect(after?.windows[0]?.tabs.map((t) => t.url)).toEqual([URL_PUBLIC]);
        expect(after?.tabCount).toBe(1);
        expect(after?.restorable).toBe(1);
        expect(after?.hash).toBe(hashWindows(after?.windows ?? []));
        expect(after?.bytes).toBe(estimateBytes(after?.windows ?? []));
        // The group held only the private tab, so its title is gone too.
        expect(JSON.stringify(after)).not.toContain('Secret plans');
        // A row without a private tab is untouched.
        expect(await env.db.snapshots.get('s2')).toEqual(row(2, [URL_PUBLIC]));
      } finally {
        env.close();
      }
    });

    it('deletes a row left with no tabs, but never one of the newest 3', async () => {
      const env = makeEnv();
      try {
        await env.sites.ready();
        await env.db.snapshots.bulkPut([
          row(1, [URL_PRIVATE]),
          row(2, [URL_PRIVATE]),
          row(3, [URL_PRIVATE]),
          row(4, [URL_PRIVATE]),
          row(5, [URL_PUBLIC]),
        ]);
        await env.sites.create({ pattern: 'secret.example', private: true });
        await purgePrivateState(deps(env));
        // Emptied and not among the newest 3 (s3, s4, s5): deleted.
        expect(await env.db.snapshots.get('s1')).toBeUndefined();
        expect(await env.db.snapshots.get('s2')).toBeUndefined();
        for (const id of ['s3', 's4']) {
          const r = await env.db.snapshots.get(id);
          expect(r?.tabCount).toBe(0); // kept (newest 3 by seq), but no private URL
          expect(JSON.stringify(r)).not.toContain('secret.example');
        }
        expect((await env.db.snapshots.get('s5'))?.tabCount).toBe(1);
      } finally {
        env.close();
      }
    });

    it('removes the private entries from the bulk Undo record, and the record when none is left', async () => {
      const env = makeEnv();
      try {
        await env.sites.ready();
        const closed = (url: string, index: number) => ({ url, title: url, windowId: 1, index });
        await env.db.meta.put({
          key: UNDO_META_KEY,
          value: {
            id: 'u',
            closedAt: 1,
            snapshotId: 's1',
            tabs: [closed(URL_PRIVATE, 0), closed(URL_PUBLIC, 1)],
          },
        });
        await env.sites.create({ pattern: 'secret.example', private: true });
        await purgePrivateState(deps(env));
        const rec = (await env.db.meta.get(UNDO_META_KEY))?.value as { tabs: { url: string }[] };
        expect(rec.tabs.map((t) => t.url)).toEqual([URL_PUBLIC]);
        await env.sites.create({ pattern: 'public.example', private: true });
        await purgePrivateState(deps(env));
        expect(await env.db.meta.get(UNDO_META_KEY)).toBeUndefined();
      } finally {
        env.close();
      }
    });
  });
});
