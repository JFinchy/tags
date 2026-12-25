import { readMergeUndos } from '../context/duplicates';
import type { Tag, TaggedDb } from '../db';
import { readReadingUndo } from '../reading/store';
import { isPersonalised, tagKey } from './names';

/** A tag that a job (an import, folder names to tags) created, as it was when it was made. */
export interface MadeTag {
  id: string;
  key: string;
  name: string;
  color: string;
  createdAt: number;
}

export const madeTag = ({ id, key, name, color, createdAt }: Tag): MadeTag => ({
  id,
  key,
  name,
  color,
  createdAt,
});

/**
 * For that job's Undo: deletes the tags it made when nothing uses them and nobody edited them.
 * The caller holds a `rw` transaction on tags, pages, workspaces and meta.
 */
export async function removeUnusedMadeTags(db: TaggedDb, made: readonly MadeTag[]): Promise<void> {
  const named = new Set(
    (await db.workspaces.toArray()).flatMap((w) => [...w.include, ...w.exclude].map(tagKey))
  );
  // The Undo of a duplicate merge, or of removing from Reading, writes pages back, tags and all.
  const heldPages = [
    ...(await readMergeUndos(db)).flatMap((u) => u.losers),
    ...((await readReadingUndo(db))?.removed ?? []),
  ];
  const held = new Set(heldPages.flatMap((p) => p.tagIds));
  for (const mine of made) {
    const tag = await db.tags.get(mine.id);
    const same =
      tag?.key === mine.key &&
      tag.name === mine.name &&
      tag.color === mine.color &&
      tag.colorSet !== true &&
      !isPersonalised(tag) &&
      tag.createdAt === mine.createdAt;
    if (!same || named.has(mine.key) || held.has(mine.id)) continue;
    if ((await db.pages.where('tagIds').equals(mine.id).count()) === 0) {
      await db.tags.delete(mine.id);
    }
  }
}
