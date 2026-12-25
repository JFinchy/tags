import type { TaggedDb } from '../db';

/**
 * A page whose tag suggestion the person turned down ("Not this"). Its own table, not a field of
 * the page record: an open tab that was never saved has no record, and refusing must not make one.
 */
export interface RefusalRow {
  /** The page's key (the normalised address). */
  key: string;
  at: number;
}

export const MAX_REFUSALS = 100_000;

export async function purgePrivateRefusals(db: TaggedDb, isPrivate: (url: string) => boolean) {
  await db.refusals.filter((row) => isPrivate(row.key)).delete();
}
