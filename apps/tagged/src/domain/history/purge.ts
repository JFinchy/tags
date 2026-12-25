import type { TaggedDb } from '../db';

/** Whether any address anywhere in the entry (values and keys) is private. */
function mentions(value: unknown, isPrivate: (url: string) => boolean): boolean {
  if (typeof value === 'string') return /^https?:/i.test(value) && isPrivate(value);
  if (typeof value !== 'object' || value === null) return false;
  return Object.entries(value).some(([k, v]) => mentions(k, isPrivate) || mentions(v, isPrivate));
}

/** A site that turned private takes its History entries with it, whatever their shape. */
export async function purgePrivateHistory(db: TaggedDb, isPrivate: (url: string) => boolean) {
  await db.history.filter((row) => mentions(row, isPrivate)).delete();
}
