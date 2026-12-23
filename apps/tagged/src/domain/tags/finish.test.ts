import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../test-support/env';
import { expectNoDanglingTags } from '../../test-support/tag-invariants';
import { TaggedDb } from '../db';
import { repairDanglingTags, startTagChanges } from './finish';
import { applyChange, readPending } from './subtree';
import { getTag, tagPage } from './tags';

let db: TaggedDb;
let n = 0;
const clock = { now: () => 1000 };
beforeEach(() => {
  db = new TaggedDb(`finish-${n++}`);
});
afterEach(async () => {
  await db.delete();
});

const url = (p: string) => `https://example.com/${p}`;
const tagsOn = async (p: string) =>
  (await db.tags.bulkGet((await db.pages.where('key').equals(url(p)).first())?.tagIds ?? [])).map(
    (t) => t?.name
  );

describe('repairing a tag id with no record', () => {
  it('gives it a visible record instead of dropping it, and only once', async () => {
    const page = await tagPage(db, { url: url('a') }, ['keep'], clock);
    await db.pages.put({ ...page, tagIds: [...page.tagIds, 'abcdef12-lost'] });
    expect(await repairDanglingTags(db, 5)).toBe(1);
    expect(await tagsOn('a')).toEqual(['keep', 'recovered/abcdef12']);
    await expectNoDanglingTags(db);
    expect(await repairDanglingTags(db, 5)).toBe(0);
  });

  it('uses the name the last change remembers, merging if it was made again', async () => {
    const page = await tagPage(db, { url: url('a') }, ['work'], clock);
    const id = page.tagIds[0] as string;
    await applyChange(db, { op: 'delete', name: 'work', scope: 'only' }, 2, { rules: [] });
    await db.pages.put({ ...page, tagIds: [id] });
    await repairDanglingTags(db, 5);
    expect((await getTag(db, 'work'))?.id).toBe(id);

    await db.tags.delete(id);
    await tagPage(db, { url: url('b') }, ['work'], clock);
    await repairDanglingTags(db, 5);
    expect(await tagsOn('a')).toEqual(['work']);
    await expectNoDanglingTags(db);
  });
});

describe('at worker start', () => {
  it('repairs, then finishes a change a crash cut off', async () => {
    const env = makeEnv();
    try {
      await env.sites.ready();
      const { rule } = await env.sites.create({ pattern: 'docs.test', defaultTags: ['work'] });
      const page = await tagPage(env.db, { url: url('a') }, ['work'], clock);
      await applyChange(env.db, { op: 'rename', name: 'work', to: 'job' }, 2, {
        rules: [{ id: rule.id, tags: ['work'] }],
      });
      await env.db.pages.put({
        ...page,
        tagIds: [...page.tagIds, 'abcdef12-lost'],
      });
      await startTagChanges({ ...env, now: () => 5 });
      expect(env.sites.rules().find((r) => r.id === rule.id)?.defaultTags).toEqual(['job']);
      expect(await readPending(env.db)).toBeUndefined();
      await expectNoDanglingTags(env.db);
    } finally {
      env.close();
    }
  });
});
