import { expect } from 'vitest';
import type { TaggedDb } from '../domain/db';

/** What must hold after every tag write: no page refers to a tag that has no record. */
export async function expectNoDanglingTags(db: TaggedDb): Promise<void> {
  const ids = new Set((await db.tags.toArray()).map((t) => t.id));
  const broken = (await db.pages.toArray()).flatMap((p) =>
    p.tagIds.filter((id) => !ids.has(id)).map((id) => `${p.url} holds missing tag ${id}`)
  );
  expect(broken).toEqual([]);
}
