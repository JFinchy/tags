import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { applyChange, undoChange } from './subtree';

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.close());

describe('merging one tag into another', () => {
  const tag = (id: string, name: string, extra: object = {}) => ({
    id,
    name,
    key: name,
    color: 'red' as const,
    createdAt: 1,
    ...extra,
  });
  const mine = { emoji: '🌴', about: 'the client', slot: 3 };

  it('keeps the emoji, description and number key, and Undo gives them back', async () => {
    await e.db.tags.bulkAdd([tag('a', 'old', mine), tag('b', 'new')]);
    await applyChange(e.db, { op: 'rename', name: 'old', to: 'new' }, 2, { rules: [] });
    expect(await e.db.tags.toArray()).toEqual([tag('b', 'new', mine)]);
    await undoChange(e.db, 3, []);
    expect(await e.db.tags.orderBy('id').toArray()).toEqual([
      tag('a', 'old', mine),
      tag('b', 'new'),
    ]);
  });

  it('keeps what the target has, and what it was given and then changed', async () => {
    await e.db.tags.bulkAdd([tag('a', 'old', mine), tag('b', 'new', { emoji: '🍎' })]);
    await applyChange(e.db, { op: 'rename', name: 'old', to: 'new' }, 2, { rules: [] });
    expect((await e.db.tags.get('b'))?.emoji).toBe('🍎');
    await e.db.tags.update('b', { about: 'edited since' });
    await undoChange(e.db, 3, []);
    expect(await e.db.tags.get('b')).toEqual(
      tag('b', 'new', { emoji: '🍎', about: 'edited since' })
    );
    expect(await e.db.tags.get('a')).toEqual(tag('a', 'old', mine));
  });

  it('gives a deleted tag its number key back to the one made since, if still free', async () => {
    await e.db.tags.add(tag('a', 'old', mine));
    await applyChange(e.db, { op: 'delete', name: 'old', scope: 'only' }, 2, { rules: [] });
    await e.db.tags.add(tag('c', 'old'));
    await undoChange(e.db, 3, []);
    expect(await e.db.tags.toArray()).toEqual([tag('c', 'old', mine)]);
  });
});

describe('Undo of a merge, in the harder cases', () => {
  const tag = (id: string, name: string, extra: object = {}) => ({
    id,
    name,
    key: name,
    color: 'red' as const,
    createdAt: 1,
    ...extra,
  });
  const rows = () => e.db.tags.orderBy('id').toArray();
  const rename = (name: string, to: string) =>
    applyChange(e.db, { op: 'rename', name, to }, 2, { rules: [] });
  const mine = { emoji: '🌴', about: 'the client', slot: 3 };

  it('takes back only the last of two chained merges', async () => {
    await e.db.tags.bulkAdd([tag('a', 'one', mine), tag('b', 'two'), tag('c', 'three')]);
    await rename('one', 'two');
    await rename('two', 'three');
    await undoChange(e.db, 3, []);
    expect(await rows()).toEqual([tag('b', 'two', mine), tag('c', 'three')]);
  });

  it('gives nested tags their own fields back', async () => {
    const before = [
      tag('a', 'old', mine),
      tag('b', 'old/x', { slot: 4 }),
      tag('c', 'new'),
      tag('d', 'new/x', { about: 'kept' }),
    ];
    await e.db.tags.bulkAdd(before);
    await rename('old', 'new');
    await undoChange(e.db, 3, []);
    expect(await rows()).toEqual(before);
  });

  it('keeps a number key chosen on the target since, and does nothing a second time', async () => {
    await e.db.tags.bulkAdd([tag('a', 'old', mine), tag('b', 'new')]);
    await rename('old', 'new');
    await e.db.tags.update('b', { slot: 5 });
    await undoChange(e.db, 3, []);
    const after = [tag('a', 'old', mine), tag('b', 'new', { slot: 5 })];
    expect(await rows()).toEqual(after);
    expect(await undoChange(e.db, 4, [])).toBeUndefined();
    expect(await rows()).toEqual(after);
  });
});
