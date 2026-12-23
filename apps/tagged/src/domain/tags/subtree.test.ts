import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectNoDanglingTags } from '../../test-support/tag-invariants';
import { TaggedDb } from '../db';
import { saveWorkspace } from '../workspaces/store';
import {
  applyChange,
  moveTarget,
  pageHash,
  type RuleTags,
  readPending,
  readUndoRecord,
  type TagChange,
  TagMoveError,
  undoChange,
} from './subtree';
import { getTag, setColor, tagPage, untagPage } from './tags';

let db: TaggedDb;
let n = 0;
const clock = { now: () => 1000 };
beforeEach(() => {
  db = new TaggedDb(`subtree-${n++}`);
});
afterEach(async () => {
  await expectNoDanglingTags(db);
  await db.delete();
});

const url = (p: string) => `https://example.com/${p}`;
const add = (p: string, ...tags: string[]) => tagPage(db, { url: url(p) }, tags, clock);
/** Every page with its tag names, sorted. */
const state = async () => {
  const names = new Map((await db.tags.toArray()).map((t) => [t.id, t.name]));
  return Object.fromEntries(
    (await db.pages.toArray()).map((p) => [
      p.url.split('/').pop(),
      p.tagIds.map((id) => names.get(id) ?? `MISSING ${id}`).sort(),
    ])
  );
};
const tagNames = async () => (await db.tags.toArray()).map((t) => t.name).sort();
const change = (c: TagChange, rules: RuleTags[] = []) => applyChange(db, c, 2000, { rules });
const rename = (name: string, to: string, rules?: RuleTags[]) =>
  change({ op: 'rename', name, to }, rules);
const del = (name: string, scope: 'only' | 'all', rules?: RuleTags[]) =>
  change({ op: 'delete', name, scope }, rules);
const undo = (rules: RuleTags[] = []) => undoChange(db, 3000, rules);

const seed = async () => {
  await add('1', 'work');
  await add('2', 'work/a', 'x');
  await add('3', 'work/a/deep', 'work');
  await add('4', 'workshop');
  await add('5', 'job/a', 'work/a');
};

describe('rename and merge', () => {
  it('moves the subtree, merges collisions, keeps every tag on every page, and undoes', async () => {
    await seed();
    const before = await state();
    const done = await rename('work', 'job');
    expect(done?.merges).toBe(1);
    expect(await state()).toEqual({
      '1': ['job'],
      '2': ['job/a', 'x'],
      '3': ['job', 'job/a/deep'],
      '4': ['workshop'],
      '5': ['job/a'],
    });
    await undo();
    expect(await state()).toEqual(before);
    expect(await tagNames()).toEqual(['job/a', 'work', 'work/a', 'work/a/deep', 'workshop', 'x']);
    expect(await readUndoRecord(db)).toBeUndefined();
  });

  it('renames a parent that exists only through its children', async () => {
    await add('1', 'p/a');
    await rename('p', 'q');
    expect(await state()).toEqual({ '1': ['q/a'] });
  });

  it('flattens a child onto its parent', async () => {
    await add('1', 'a/b/b');
    await add('2', 'a/b', 'a');
    await rename('a/b', 'a');
    expect(await state()).toEqual({ '1': ['a/b'], '2': ['a'] });
    await undo();
    expect(await state()).toEqual({ '1': ['a/b/b'], '2': ['a', 'a/b'] });
  });

  it('changes the case of a whole subtree', async () => {
    await seed();
    await rename('work', 'Work');
    expect(await tagNames()).toContain('Work/a/deep');
    await undo();
    expect(await tagNames()).toContain('work/a/deep');
  });

  it('refuses to move a tag inside itself or too deep, and changes nothing', async () => {
    await seed();
    const before = await state();
    await expect(rename('work', 'work/sub')).rejects.toBeInstanceOf(TagMoveError);
    await expect(rename('work', 'x/y')).rejects.toBeInstanceOf(TagMoveError);
    expect(await state()).toEqual(before);
    expect(await readUndoRecord(db)).toBeUndefined();
  });

  it('refuses inside itself even when the depth would allow it', async () => {
    await add('9', 'solo');
    await expect(rename('solo', 'solo/in')).rejects.toThrow('inside itself');
    expect(await tagNames()).toEqual(['solo']);
  });

  it('lets an older deeper subtree move without getting deeper', () => {
    const tags = [{ name: 'a/b/c/d' }] as never;
    expect(moveTarget(tags, 'a', 'z')).toBe('z');
    expect(() => moveTarget(tags, 'a', 'z/y')).toThrow(TagMoveError);
  });

  it('rewrites workspaces and learned rules in the same transaction, and undoes keeping edits', async () => {
    await seed();
    const ws = await saveWorkspace(
      db,
      {
        name: 'W',
        color: 'blue',
        include: ['work', 'job', 'x'],
        exclude: ['=#work/a', 'workshop'],
      },
      1
    );
    await db.learned.put({
      id: 'tag|example.com|work/a',
      kind: 'tag',
      host: 'example.com',
      value: 'work/a',
      replacement: 'work',
      status: 'accepted',
      count: 2,
      updatedAt: 1,
    });
    await rename('work', 'job');
    expect(await db.workspaces.get(ws.id)).toMatchObject({
      include: ['job', 'x'],
      exclude: ['=#job/a', 'workshop'],
    });
    expect(await db.learned.toArray()).toMatchObject([
      { id: 'tag|example.com|job/a', value: 'job/a', replacement: 'job' },
    ]);
    // Edited since: one tag added, one removed.
    const now = await db.workspaces.get(ws.id);
    await db.workspaces.put({ ...now!, include: ['job', 'added'] });
    await undo();
    expect(await db.workspaces.get(ws.id)).toMatchObject({
      include: ['work', 'job', 'added'],
      exclude: ['=#work/a', 'workshop'],
    });
    expect(await db.learned.toArray()).toMatchObject([
      { id: 'tag|example.com|work/a', value: 'work/a', replacement: 'work' },
    ]);
  });

  it('never overwrites a learned rule that already sits at the new name', async () => {
    await add('1', 'a');
    const row = { kind: 'tag', host: 'h', status: 'accepted', count: 2, updatedAt: 1 } as const;
    await db.learned.bulkPut([
      { ...row, id: 'tag|h|a', value: 'a' },
      { ...row, id: 'tag|h|b', value: 'b', status: 'declined' },
    ]);
    await rename('a', 'b');
    expect((await db.learned.toArray()).map((r) => [r.id, r.status])).toEqual([
      ['tag|h|a', 'accepted'],
      ['tag|h|b', 'declined'],
    ]);
  });

  it('rolls everything back when any write fails', async () => {
    await seed();
    const before = await state();
    db.learned.toArray = () => Promise.reject(new Error('boom')) as never;
    await expect(rename('work', 'job')).rejects.toThrow('boom');
    expect(await state()).toEqual(before);
    expect(await readUndoRecord(db)).toBeUndefined();
    expect(await readPending(db)).toBeUndefined();
  });

  it('keeps no URL in the undo or pending records', async () => {
    await seed();
    await rename('work', 'job');
    const meta = JSON.stringify(await db.meta.toArray());
    expect(meta).not.toContain('example.com');
    expect(meta).toContain(pageHash(url('1')));
  });

  it('plans site rules in the pending record, and undo keeps rule edits made since', async () => {
    await seed();
    await rename('work', 'job', [{ id: 'r', tags: ['work/a', 'other'] }]);
    expect((await readPending(db))?.rules).toEqual([
      { id: 'r', before: ['work/a', 'other'], after: ['job/a', 'other'] },
    ]);
    await db.meta.delete('tags.pending');
    await undo([{ id: 'r', tags: ['job/a', 'mine'] }]);
    expect((await readPending(db))?.rules).toEqual([
      { id: 'r', before: ['job/a', 'mine'], after: ['work/a', 'mine'] },
    ]);
  });
});

describe('undo keeps edits made since', () => {
  it('leaves a tag taken off a page off, and keeps tags added', async () => {
    await seed();
    await rename('work', 'job');
    await untagPage(db, url('2'), 'job/a', clock);
    await add('1', 'later');
    await undo();
    expect(await state()).toMatchObject({ '1': ['later', 'work'], '2': ['x'] });
  });

  it('after a merge, keeps the target a page already had', async () => {
    await add('1', 'a', 'b');
    await add('2', 'a');
    await rename('a', 'b');
    await undo();
    expect(await state()).toEqual({ '1': ['a', 'b'], '2': ['a'] });
  });

  it('leaves a tag renamed again since', async () => {
    await add('1', 'a');
    await rename('a', 'b');
    const b = await getTag(db, 'b');
    await db.tags.put({ ...b!, name: 'c', key: 'c' });
    await undo();
    expect(await state()).toEqual({ '1': ['c'] });
  });

  it('uses a tag of the old name made since', async () => {
    await add('1', 'a');
    await rename('a', 'b');
    await add('2', 'a');
    await undo();
    expect(await state()).toEqual({ '1': ['a'], '2': ['a'] });
    expect((await db.tags.toArray()).length).toBeGreaterThanOrEqual(1);
  });

  it('keeps a colour chosen since', async () => {
    await add('1', 'a');
    await rename('a', 'b');
    await setColor(db, 'b', 'pink');
    await undo();
    expect(await getTag(db, 'a')).toMatchObject({ color: 'pink', colorSet: true });
  });

  it('does not bring back a tag deleted since', async () => {
    await add('1', 'a');
    await rename('a', 'b');
    await applyChange(db, { op: 'delete', name: 'b', scope: 'only' }, clock.now());
    await undo();
    expect(await state()).toEqual({ '1': [] });
  });
});

describe('undo after the old name was made again', () => {
  it('moves every page onto it and keeps the chosen colour', async () => {
    await add('a', 'work');
    await setColor(db, 'work', 'pink');
    await rename('work', 'job');
    await add('b', 'job');
    await add('c', 'work');
    await undo();
    expect(await state()).toEqual({ a: ['work'], b: ['work'], c: ['work'] });
    expect(await tagNames()).toEqual(['work']);
    expect(await getTag(db, 'work')).toMatchObject({ color: 'pink', colorSet: true });
  });

  it('takes references made since along with the name', async () => {
    await add('a', 'work');
    await rename('work', 'job');
    await saveWorkspace(db, { name: 'N', color: 'blue', include: ['=#job'], exclude: ['job'] }, 1);
    const edits = await (async () => {
      await db.meta.delete('tags.pending');
      await undo([{ id: 'new', tags: ['job', 'other'] }]);
      return (await readPending(db))?.rules;
    })();
    expect((await db.workspaces.toArray())[0]).toMatchObject({
      include: ['=#work'],
      exclude: ['work'],
    });
    expect(edits).toEqual([{ id: 'new', before: ['job', 'other'], after: ['work', 'other'] }]);
  });
});

describe('a rename that changes nothing', () => {
  it('writes nothing and keeps the last Undo', async () => {
    await seed();
    await del('work', 'all');
    await db.meta.delete('tags.pending');
    const record = await readUndoRecord(db);
    expect(await rename('x', ' x ')).toMatchObject({ unchanged: true, moved: [] });
    expect(await readUndoRecord(db)).toEqual(record);
    expect(await readPending(db)).toBeUndefined();
  });

  it('a change of case only is a change', async () => {
    await seed();
    await rename('x', 'X');
    expect((await readUndoRecord(db))?.change).toMatchObject({ to: 'X' });
  });
});

describe('where a colour came from', () => {
  it('marks a new tag as inheriting, and a tag made with a group colour as chosen', async () => {
    await add('1', 'auto');
    await tagPage(db, { url: url('2') }, ['from-group'], { ...clock, initialColor: 'red' });
    expect(await getTag(db, 'auto')).toMatchObject({ inherits: true });
    expect(await getTag(db, 'auto')).not.toHaveProperty('colorSet');
    expect(await getTag(db, 'from-group')).toMatchObject({ color: 'red', colorSet: true });
    expect(await getTag(db, 'from-group')).not.toHaveProperty('inherits');
  });
});

describe('colour on merge', () => {
  const colors = async () =>
    Object.fromEntries(
      (await db.tags.toArray()).map((t) => [t.name, t.colorSet ? t.color : 'automatic'])
    );

  it('takes the source chosen colour onto an automatic target, and Undo puts both back', async () => {
    await add('1', 'a');
    await add('2', 'b');
    await setColor(db, 'a', 'red');
    const was = await getTag(db, 'b');
    await rename('a', 'b');
    expect(await colors()).toEqual({ b: 'red' });
    await undo();
    expect(await colors()).toEqual({ a: 'red', b: 'automatic' });
    expect(await getTag(db, 'b')).toEqual(was);
  });

  it('keeps the target chosen colour', async () => {
    await add('1', 'a');
    await add('2', 'b');
    await setColor(db, 'a', 'red');
    await setColor(db, 'b', 'pink');
    await rename('a', 'b');
    expect(await colors()).toEqual({ b: 'pink' });
  });

  it('does the same between two tags of the moved subtree', async () => {
    await add('1', 'p/c');
    await add('2', 'q/c');
    await setColor(db, 'p/c', 'red');
    await rename('p', 'q');
    expect(await colors()).toEqual({ 'q/c': 'red' });
  });

  it('keeps a colour chosen on the target since', async () => {
    await add('1', 'a');
    await add('2', 'b');
    await setColor(db, 'a', 'red');
    await rename('a', 'b');
    await setColor(db, 'b', 'pink');
    await undo();
    expect(await colors()).toEqual({ a: 'red', b: 'pink' });
  });
});

describe('pending site-rule edits', () => {
  it('are added to, not replaced, by a second change', async () => {
    await seed();
    await rename('x', 'y', [{ id: 'r1', tags: ['x'] }]);
    await rename('workshop', 'shop', [{ id: 'r2', tags: ['workshop'] }]);
    const pending = await readPending(db);
    expect(pending?.rules.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(pending?.former).toEqual(['x', 'workshop']);
  });

  it('the summary does not count private pages', async () => {
    await seed();
    await applyChange(db, { op: 'rename', name: 'work', to: 'job' }, 1, {
      rules: [],
      isPrivate: (u) => u === url('1'),
    });
    expect((await readUndoRecord(db))?.summary).toBe('Renamed #work to #job (3 tags, 3 pages)');
  });
});

describe('delete', () => {
  it('"only this tag" leaves the children', async () => {
    await seed();
    await del('work', 'only');
    expect(await state()).toMatchObject({ '1': [], '3': ['work/a/deep'], '2': ['work/a', 'x'] });
  });

  it('"everything under it" never touches workshop, takes the tag out of workspaces, and undoes', async () => {
    await seed();
    const before = await state();
    const ws = await saveWorkspace(
      db,
      { name: 'W', color: 'blue', include: ['x'], exclude: ['work'] },
      1
    );
    await del('work', 'all', [{ id: 'r', tags: ['work/a', 'workshop'] }]);
    expect(await state()).toEqual({
      '1': [],
      '2': ['x'],
      '3': [],
      '4': ['workshop'],
      '5': ['job/a'],
    });
    expect((await db.workspaces.get(ws.id))?.exclude).toEqual([]);
    expect((await readPending(db))?.rules[0]?.after).toEqual(['workshop']);
    await db.meta.delete('tags.pending');
    await undo([{ id: 'r', tags: ['workshop', 'new'] }]);
    expect(await state()).toEqual(before);
    expect((await db.workspaces.get(ws.id))?.exclude).toEqual(['work']);
    expect((await readPending(db))?.rules[0]?.after).toEqual(['workshop', 'new', 'work/a']);
  });

  it('keeps a workspace term that still covers a tag under the deleted one', async () => {
    await seed();
    const ws = await saveWorkspace(
      db,
      { name: 'W', color: 'blue', include: ['work', '=#work'], exclude: [] },
      1
    );
    await del('work', 'only');
    expect((await db.workspaces.get(ws.id))?.include).toEqual(['work']);
    await undo();
    expect((await db.workspaces.get(ws.id))?.include.sort()).toEqual(['=#work', 'work']);
  });

  it('drops a learned replacement that is gone, and keeps the rule', async () => {
    await add('1', 'work', 'keep');
    await db.learned.put({
      id: 'tag|h|old',
      kind: 'tag',
      host: 'h',
      value: 'old',
      replacement: 'work',
      status: 'accepted',
      count: 2,
      updatedAt: 1,
    });
    await del('work', 'only');
    expect((await db.learned.toArray())[0]).not.toHaveProperty('replacement');
    await undo();
    expect((await db.learned.toArray())[0]).toMatchObject({ replacement: 'work' });
  });

  it('a tag that is not there does nothing and keeps the last Undo', async () => {
    await seed();
    await rename('x', 'y');
    expect(await del('nothing', 'all')).toBeUndefined();
    expect((await readUndoRecord(db))?.change).toMatchObject({ name: 'x' });
  });
});

describe('scale', () => {
  it('renames and undoes a subtree of 1k tags on 10k pages', async () => {
    const tags = Array.from({ length: 1000 }, (_, i) => ({
      id: `t${i}`,
      name: `big/t${i}`,
      key: `big/t${i}`,
      color: 'blue' as const,
      createdAt: 0,
    }));
    await db.tags.bulkAdd(tags);
    await db.pages.bulkAdd(
      Array.from({ length: 10_000 }, (_, i) => ({
        key: url(`${i}`),
        url: url(`${i}`),
        title: `${i}`,
        tagIds: [`t${i % 1000}`],
        createdAt: 0,
        updatedAt: 0,
        retrievals: 0,
      }))
    );
    const start = performance.now();
    await rename('big', 'large');
    await undo();
    expect(performance.now() - start).toBeLessThan(15_000);
  }, 60_000);
});
