import type { LockManager } from '../../platform/locks';
import type { TaggedDb } from '../db';
import { HISTORY_LOCK } from './store';

/** A rule names a site without a scheme, and maybe with `*` in it. */
const patternUrls = (pattern: string): string[] => {
  const bare = pattern.replace(/^https?:\/\//i, '');
  return ['', 'www.'].map((sub) => `https://${bare.replace(/^\*\./, sub).replace(/\*/g, 'x')}`);
};

/** Whether any address anywhere in the entry (values and keys) is private. */
export function historyMentionsPrivate(
  value: unknown,
  isPrivate: (url: string) => boolean
): boolean {
  if (typeof value === 'string') return /^https?:/i.test(value) && isPrivate(value);
  if (typeof value !== 'object' || value === null) return false;
  return Object.entries(value).some(
    ([k, v]) =>
      historyMentionsPrivate(k, isPrivate) ||
      historyMentionsPrivate(v, isPrivate) ||
      // The deleted rule of a site: its label says the address too.
      (k === 'rule' &&
        typeof (v as { pattern?: unknown } | null)?.pattern === 'string' &&
        patternUrls((v as { pattern: string }).pattern).some(isPrivate))
  );
}

/** A site that turned private takes its History entries with it, whatever their shape. */
export async function purgePrivateHistory(
  db: TaggedDb,
  isPrivate: (url: string) => boolean,
  locks?: LockManager
) {
  const run = async () => {
    await db.history.filter((row) => historyMentionsPrivate(row, isPrivate)).delete();
  };
  if (locks) return locks.request(HISTORY_LOCK, run);
  return run();
}
