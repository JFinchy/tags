import type { TaggedDb } from '../db';

/** Snoozes that are over keep a list of the pages; private ones leave it. A live one keeps its pages,
 * but no longer waits for a private site or pull request: it comes back at its limit. */
export function purgePrivateSnoozes(db: TaggedDb, isPrivate: (url: string) => boolean) {
  return db.transaction('rw', db.snoozes, async () => {
    for (const snooze of await db.snoozes.toArray()) {
      const { until, happened: _h, seen: _s, ...rest } = snooze;
      const secret =
        (until?.kind === 'pr' && isPrivate(until.url)) ||
        (until?.kind === 'site' && isPrivate(`https://${until.site}/`));
      // Already happened: `wakeAt` is now, and stays.
      if (secret) await db.snoozes.put(rest);
      const kept = secret ? rest : snooze;
      if (snooze.status !== 'woken' && snooze.status !== 'cancelled') continue;
      const items = snooze.items.filter((i) => !isPrivate(i.url));
      if (items.length === snooze.items.length) continue;
      if (items.length === 0) await db.snoozes.delete(snooze.id);
      else await db.snoozes.put({ ...kept, items });
    }
  });
}
