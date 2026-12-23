import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { TaggedDb } from '../domain/db';
import { createMruTracker } from '../domain/mru';
import { createSiteRegistry } from '../domain/sites';
import {
  createFakeChromeApi,
  type FakeChromeApi,
  type LogEntry,
} from '../platform/chrome-api.fake';
import { createInMemoryLockManager } from '../platform/locks';

/** A fake browser plus a fake-indexeddb world. `openDb()` returns a fresh handle on the same data. */
export function makeEnv() {
  const api = createFakeChromeApi({ autoLoad: false });
  // One lock manager shared by every db handle, like Web Locks across extension contexts.
  const locks = createInMemoryLockManager();
  const idb = new IDBFactory();
  const handles: TaggedDb[] = [];
  const openDb = () => {
    const db = new TaggedDb('tagged-test', { indexedDB: idb, IDBKeyRange });
    handles.push(db);
    return db;
  };
  let clock = 1_000;
  const now = () => {
    clock += 1;
    return clock;
  };
  const db = openDb();
  const sites = createSiteRegistry({ api, db, locks, now });
  const mru = createMruTracker(api, { now, sites });
  return {
    api,
    sites,
    locks,
    mru,
    openDb,
    now,
    runtimeUrl: (path: string) => `chrome-extension://tagged.test${path}`,
    db,
    close: () => {
      mru.stop();
      for (const h of handles) h.close();
    },
  };
}

export type Env = ReturnType<typeof makeEnv>;

export const OTHER_BOOKMARKS = '2';

/** Index of the first successful log entry for `op` matching `where`, or -1. */
export function indexOfOp(
  api: FakeChromeApi,
  op: string,
  where: (e: LogEntry) => boolean = () => true,
  from = 0
): number {
  return api.fake.log.findIndex(
    (e, i) => i >= from && e.op === op && e.outcome === 'ok' && where(e)
  );
}

export async function taggedFolderChildren(env: Env) {
  const folder = (await env.api.bookmarks.getChildren(OTHER_BOOKMARKS)).find(
    (n) => n.title === 'Tagged'
  );
  return folder ? env.api.bookmarks.getChildren(folder.id) : [];
}

export async function tabExists(api: FakeChromeApi, id: number) {
  return api.tabs.get(id).then(
    () => true,
    () => false
  );
}
