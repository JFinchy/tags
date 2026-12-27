/** History's half of the reading queue: doing an undone change again. Only the worker loads it. */
import type { PageMeta, Tag, TaggedDb } from '../db';
import { type ReadingDeps, type ReadingUndo, readReadingUndo, stateOf, writeTx } from './store';
import type { ReadingRow } from './types';

/** What an add or a tagging left behind, so that it can be done again after an Undo. */
export interface ReadingAfter {
  rows: ReadingRow[];
  pages: PageMeta[];
  tags: Tag[];
}

export interface ReadingStep {
  undo: ReadingUndo;
  after: ReadingAfter;
}

/** The change with this id as History keeps it. Call it once the change is sealed. */
export async function readingStep(db: TaggedDb, id: string): Promise<ReadingStep | undefined> {
  const undo = await readReadingUndo(db);
  if (!undo || undo.id !== id) return undefined;
  const keys = [...new Set([...undo.rows.map(([key]) => key), ...undo.tagged.map((t) => t.key)])];
  const there = <T>(list: Array<T | undefined>) => list.filter((x): x is T => x !== undefined);
  return {
    undo,
    after: {
      rows: there(await db.reading.bulkGet(undo.rows.map(([key]) => key))),
      pages: there(await db.pages.bulkGet(keys)),
      tags: there(await db.tags.bulkGet(undo.newTags)),
    },
  };
}

/** Does an undone add or tagging again. What changed since stays as it is. */
export function doAgain(
  deps: ReadingDeps,
  { undo, after }: ReadingStep
): Promise<{ keys: string[]; left: number }> {
  const { db } = deps;
  return writeTx(db, async () => {
    // A tag this made may exist again under another id: then that one is used.
    const ids = new Map<string, string>();
    for (const tag of after.tags) {
      const now =
        (await db.tags.get(tag.id)) ?? (await db.tags.where('key').equals(tag.key).first());
      if (!now) await db.tags.put(tag);
      ids.set(tag.id, now?.id ?? tag.id);
    }
    const added = new Map(undo.tagged.map((t) => [t.key, t.ids]));
    const keys: string[] = [];
    let left = 0;
    for (const was of after.pages) {
      if (deps.isPrivate(was.url)) {
        left += 1;
        continue;
      }
      const now = await db.pages.get(was.key);
      if (!now && !undo.created.includes(was.key)) {
        left += 1;
        continue;
      }
      const known: string[] = [];
      for (const id of now?.tagIds ?? was.tagIds) {
        const real = ids.get(id) ?? id;
        if (await db.tags.get(real)) known.push(real);
      }
      for (const id of added.get(was.key) ?? []) {
        const real = ids.get(id) ?? id;
        if (await db.tags.get(real)) known.push(real);
      }
      const next = { ...(now ?? was), tagIds: [...new Set(known)] };
      // As it was left the first time: then an Undo after this knows it as unchanged.
      const same = stateOf({ ...next, updatedAt: was.updatedAt }) === stateOf(was);
      await db.pages.put({ ...next, updatedAt: same ? was.updatedAt : deps.now() });
      keys.push(was.key);
    }
    const before = new Map(undo.rows);
    for (const row of after.rows) {
      if (!keys.includes(row.key)) continue;
      const now = await db.reading.get(row.key);
      const old = before.get(row.key);
      if (!now || (old && now.status === old.status && now.addedAt === old.addedAt)) {
        await db.reading.put(row);
      } else left += 1;
    }
    return { keys, left };
  });
}
