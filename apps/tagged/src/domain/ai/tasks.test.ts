import { describe, expect, it } from 'vitest';
import { groupNameTask, parseReply, summaryTask, tagTask } from './tasks';

const page = { title: 't', url: 'https://a.example/' };

describe('model output that does not match the schema is dropped', () => {
  it.each([
    null,
    [],
    'tags',
    { tags: 'a' },
    { tags: ['a'], run: 'stash-window' },
    { tags: ['a', 1] },
    { tags: ['a', ''] },
    { tags: ['x'.repeat(41)] },
    { tags: ['a', 'b', 'c', 'd', 'e', 'f'] },
    { tags: ['a\u0007'] },
    {},
  ])('tags: %j', (value) => {
    expect(tagTask(page, []).parse(value)).toBeUndefined();
  });

  it('needs exactly one name per group', () => {
    const task = groupNameTask([[page], [page]]);
    expect(task.parse({ names: ['a', 'b'] })).toEqual(['a', 'b']);
    expect(task.parse({ names: ['a'] })).toBeUndefined();
    expect(task.parse({ names: ['a', 'b', 'c'] })).toBeUndefined();
    expect(task.parse({ names: ['a', 'x'.repeat(41)] })).toBeUndefined();
  });

  it('refuses an over-long summary or control characters, and joins lines', () => {
    const task = summaryTask(page, 'text');
    expect(task.parse({ summary: 'Fine.' })).toBe('Fine.');
    expect(task.parse({ summary: 'x'.repeat(501) })).toBeUndefined();
    expect(task.parse({ summary: 'a\nb' })).toBe('a b');
    expect(task.parse({ summary: 'a\u0007b' })).toBeUndefined();
  });

  it('reads JSON only, after an optional reasoning block', () => {
    expect(parseReply('<think>hmm</think>\n{"a":1}')).toEqual({ a: 1 });
    expect(parseReply('Sure! {"a":1}')).toBeUndefined();
    expect(parseReply(undefined)).toBeUndefined();
  });
});
