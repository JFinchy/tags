import { describe, expect, it } from 'vitest';
import type { ReadingItem } from '../background/messages.reading';
import { filterAndSort, lengthOf, NO_FILTERS } from './reading-format';

const item = (key: string, more: Partial<ReadingItem> = {}): ReadingItem => ({
  key,
  url: key,
  title: key,
  site: 'a.example',
  tags: [],
  status: 'unread',
  addedAt: 1,
  suggested: [],
  ...more,
});

describe('filters and sorts', () => {
  const items = [
    item('a', { tags: ['work/client'], words: 5000, addedAt: 3 }),
    item('b', { tags: ['workshop'], words: 100, addedAt: 2, openedAt: 9, site: 'b.example' }),
    item('c', { status: 'finished', addedAt: 1 }),
  ];
  const keys = (f: Partial<typeof NO_FILTERS>, sort: 'added' | 'length' | 'opened' = 'added') =>
    filterAndSort(items, { ...NO_FILTERS, ...f }, sort).map((i) => i.key);

  it('matches nested tags, and only whole segments', () => {
    expect(keys({ tag: 'work' })).toEqual(['a']);
    expect(keys({ status: 'finished' })).toEqual(['c']);
    expect(keys({ site: 'b.example' })).toEqual(['b']);
    expect(keys({ length: 'long' })).toEqual(['a']);
    expect(keys({ length: 'unknown' })).toEqual(['c']);
  });

  it('sorts by added, shortest and last opened, unknowns last', () => {
    expect(keys({})).toEqual(['a', 'b', 'c']);
    expect(keys({}, 'length')).toEqual(['b', 'a', 'c']);
    expect(keys({}, 'opened')).toEqual(['b', 'a', 'c']);
  });

  it('blank length until the words are known', () => {
    expect(lengthOf(undefined)).toBe('unknown');
    expect(lengthOf(880)).toBe('short');
    expect(lengthOf(3300)).toBe('medium');
  });

  it('stays quick with 5,000 articles', () => {
    const many = Array.from({ length: 5000 }, (_, i) =>
      item(`k${i}`, { tags: [`work/${i % 50}`], words: i, addedAt: i })
    );
    const from = performance.now();
    expect(filterAndSort(many, { ...NO_FILTERS, tag: 'work' }, 'length')).toHaveLength(5000);
    expect(performance.now() - from).toBeLessThan(500);
  });
});
