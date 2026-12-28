import type { ChromeApi } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import type { HistoryRow } from '../history/types';
import type { Change } from './change';

/**
 * What Undo needs of a changed stored value. Only in `storage.session`: in memory, never on disk,
 * gone when Chrome restarts. History (which is in the database) knows the site and nothing else.
 */
export const STORED_UNDO_PREFIX = 'tagged.storedUndo.';
/** `storage.session` holds 10 MB for everything Tagged keeps in it. */
const MOST = 5 * 1024 * 1024;

/** Taken around a change, and around its Undo: before `HISTORY_LOCK`. */
export const STORED_LOCK = 'tagged:stored';

export interface Kept {
  origin: string;
  /** Where it was done: `sessionStorage` belongs to one tab. */
  tabId: number;
  at: number;
  changes: Change[];
}

const keyOf = (id: string) => `${STORED_UNDO_PREFIX}${id}`;
/** JSON, for the reason in `page.ts`. */
const parse = (text: unknown): Kept | undefined => {
  if (typeof text !== 'string') return undefined;
  try {
    return JSON.parse(text) as Kept;
  } catch {
    return undefined;
  }
};

async function all(api: ChromeApi): Promise<Array<{ id: string; size: number; kept?: Kept }>> {
  return Object.entries(await api.storage.session.get())
    .filter(([key]) => key.startsWith(STORED_UNDO_PREFIX))
    .map(([key, text]) => {
      const kept = parse(text);
      return {
        id: key.slice(STORED_UNDO_PREFIX.length),
        size: typeof text === 'string' ? text.length : 0,
        ...(kept ? { kept } : {}),
      };
    });
}

export async function readKept(api: ChromeApi, id: string): Promise<Kept | undefined> {
  const key = keyOf(id);
  return parse((await api.storage.session.get(key))[key]);
}

export async function forgetKept(api: ChromeApi, ids: readonly string[]): Promise<void> {
  if (ids.length) await api.storage.session.remove(ids.map(keyOf));
}

/** Keeps one step, letting go of the oldest when there is no room. `false`: it does not fit. */
export async function keep(api: ChromeApi, db: TaggedDb, id: string, kept: Kept): Promise<boolean> {
  const text = JSON.stringify(kept);
  if (text.length > MOST) return false;
  await dropKept(api, db);
  const others = (await all(api)).sort((a, b) => (a.kept?.at ?? 0) - (b.kept?.at ?? 0));
  let size = others.reduce((sum, o) => sum + o.size, text.length);
  while (size > MOST) {
    const oldest = others.shift();
    if (!oldest) break;
    await forgetKept(api, [oldest.id]);
    size -= oldest.size;
  }
  try {
    await api.storage.session.set({ [keyOf(id)]: text });
    return true;
  } catch {
    return false;
  }
}

/** Lets go of what no step in History needs any more, and of a site's when it is named. */
export async function dropKept(
  api: ChromeApi,
  db: TaggedDb,
  drop: (origin: string) => boolean = () => false
): Promise<void> {
  const steps = await all(api);
  const rows = await db.history.bulkGet(steps.map((s) => s.id));
  await forgetKept(
    api,
    steps.filter((s, i) => !rows[i] || !s.kept || drop(s.kept.origin)).map((s) => s.id)
  );
}

/** For a site that turned private. */
export async function purgePrivateKept(api: ChromeApi, isPrivate: (url: string) => boolean) {
  const steps = await all(api);
  await forgetKept(
    api,
    steps.filter((s) => !s.kept || isPrivate(`${s.kept.origin}/`)).map((s) => s.id)
  );
}

/** Steps of these that can never be undone: cleared data, and values gone with a restart. */
export async function cannotUndo(
  api: ChromeApi,
  rows: readonly HistoryRow[]
): Promise<ReadonlySet<string>> {
  const changed = rows.filter((r) => r.kind === 'stored.change').map((r) => r.id);
  const held = changed.length ? await api.storage.session.get(changed.map(keyOf)) : {};
  return new Set([
    ...rows.filter((r) => r.kind === 'site.storage').map((r) => r.id),
    ...changed.filter((id) => !(keyOf(id) in held)),
  ]);
}
