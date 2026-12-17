import type { TaggedDb } from '../db';

/**
 * One short notice the UI shows once ("Tagged folder was deleted. Recreated it with 42 pages.").
 * Stored in `meta`, so it survives a worker restart until the user dismisses it. A newer notice
 * replaces an older one that was never dismissed.
 */

export const NOTICE_KEY = 'notice';

export interface Notice {
  id: string;
  text: string;
  at: number;
}

export async function setNotice(db: TaggedDb, text: string, at: number): Promise<Notice> {
  const notice: Notice = { id: crypto.randomUUID(), text, at };
  await db.meta.put({ key: NOTICE_KEY, value: notice });
  return notice;
}

export async function getNotice(db: TaggedDb): Promise<Notice | undefined> {
  const v = (await db.meta.get(NOTICE_KEY))?.value as Partial<Notice> | undefined;
  if (!v || typeof v.id !== 'string' || typeof v.text !== 'string' || typeof v.at !== 'number') {
    return undefined;
  }
  return { id: v.id, text: v.text, at: v.at };
}

/** Removes the notice only if it is still the one the caller saw (a newer one stays). */
export async function dismissNotice(db: TaggedDb, id: string): Promise<boolean> {
  return db.transaction('rw', db.meta, async () => {
    const current = await getNotice(db);
    if (!current || current.id !== id) return false;
    await db.meta.delete(NOTICE_KEY);
    return true;
  });
}
