import type { TaggedDb } from '../db';

/** Snoozes that are over keep a list of the pages; private ones leave it. A live one is untouched. */
export function purgePrivateSnoozes(db: TaggedDb, isPrivate: (url: string) => boolean) {
  return db.transaction('rw', db.snoozes, async () => {
    for (const snooze of await db.snoozes.toArray()) {
      if (snooze.status !== 'woken' && snooze.status !== 'cancelled') continue;
      const items = snooze.items.filter((i) => !isPrivate(i.url));
      if (items.length === snooze.items.length) continue;
      if (items.length === 0) await db.snoozes.delete(snooze.id);
      else await db.snoozes.put({ ...snooze, items });
    }
  });
}
