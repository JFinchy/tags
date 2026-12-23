import type { ReadingItem } from '../background/messages.reading';
import { tagCovers } from '../domain/tags/match';

export const WORDS_PER_MINUTE = 220;
/** Read this far down, "Finished?" is offered. It is never set for you. */
export const END_REACHED = 0.95;

export const LENGTHS = {
  short: 'Under 5 min',
  medium: '5 to 15 min',
  long: 'Over 15 min',
  unknown: 'Length unknown',
} as const;
export type Length = keyof typeof LENGTHS;

export const minutesOf = (words: number) => Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));

export function lengthOf(words: number | undefined): Length {
  if (words === undefined) return 'unknown';
  const minutes = minutesOf(words);
  return minutes < 5 ? 'short' : minutes <= 15 ? 'medium' : 'long';
}

export interface ReadingFilters {
  status: 'all' | ReadingItem['status'];
  tag: string;
  site: string;
  length: '' | Length;
}

export const NO_FILTERS: ReadingFilters = { status: 'all', tag: '', site: '', length: '' };

export type Sort = 'added' | 'length' | 'opened';

/** A tag matches what is nested under it (`#work` finds `work/client`). */
export function filterAndSort(
  items: readonly ReadingItem[],
  f: ReadingFilters,
  sort: Sort
): ReadingItem[] {
  const out = items.filter(
    (i) =>
      (f.status === 'all' || i.status === f.status) &&
      (!f.tag || i.tags.some((t) => tagCovers(f.tag, t))) &&
      (!f.site || i.site === f.site) &&
      (!f.length || lengthOf(i.words) === f.length)
  );
  const newest = (a: ReadingItem, b: ReadingItem) =>
    b.addedAt - a.addedAt || a.key.localeCompare(b.key);
  if (sort === 'added') return out.sort(newest);
  // Shortest first; an unknown length, and an article never opened, come last.
  if (sort === 'length') {
    return out.sort((a, b) => (a.words ?? Infinity) - (b.words ?? Infinity) || newest(a, b));
  }
  return out.sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0) || newest(a, b));
}
