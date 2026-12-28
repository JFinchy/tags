import type { PageMeta, Tag } from '../db';
import { mergeQuotes } from '../quotes/quotes';

/**
 * How two records of the same page and the same tag combine. Used by import (file into local) and
 * by re-keying a page whose bookmark URL was edited. The rules are chosen so that merging the
 * same data twice changes nothing (idempotent) and merging never loses what the local side has:
 *
 *  - tags: the union, local ones first;
 *  - title, url, bookmarkId, source: local wins (they describe this device's bookmark); the
 *    incoming value only fills a gap;
 *  - name (the person's own): as the note;
 *  - quotes: both sides', each once;
 *  - archived: the local answer, else the file's. It holds only if neither side was used since;
 *  - note: local wins when both have one (never overwrite text the user has here); else incoming;
 *  - retrievals: the larger (a count can only grow, and adding would double on a re-import);
 *  - createdAt: the earlier; updatedAt: the later.
 */
export function mergePage(local: PageMeta, incoming: PageMeta): PageMeta {
  const tagIds = [...new Set([...local.tagIds, ...incoming.tagIds])];
  const note = local.note?.trim() ? local.note : incoming.note?.trim() ? incoming.note : undefined;
  const bookmarkId = local.bookmarkId ?? incoming.bookmarkId;
  const source = local.source ?? incoming.source;
  const name = local.name?.trim() ? local.name : incoming.name?.trim() ? incoming.name : undefined;
  // Fields this version does not know are kept from both sides. `titleBase` is per device.
  const { titleBase: _theirs, ...theirs } = incoming;
  const merged: PageMeta = {
    ...theirs,
    ...local,
    key: local.key,
    url: local.url,
    title: local.title.trim() ? local.title : incoming.title,
    tagIds,
    createdAt: Math.min(local.createdAt, incoming.createdAt),
    updatedAt: Math.max(local.updatedAt, incoming.updatedAt),
    retrievals: Math.max(local.retrievals, incoming.retrievals),
  };
  if (note !== undefined) merged.note = note;
  else delete merged.note;
  if (name !== undefined) merged.name = name;
  else delete merged.name;
  const quotes = mergeQuotes(local.quotes, incoming.quotes);
  if (quotes) merged.quotes = quotes;
  if (bookmarkId !== undefined) merged.bookmarkId = bookmarkId;
  if (source !== undefined) merged.source = source;
  return merged;
}

/**
 * A tag from the file joining the local tag of the same key: the local name and colour stay; the
 * emoji, the description and the number key fill gaps. `taken`: keys other tags already hold.
 */
export function mergeTag(local: Tag, incoming: Tag, taken: ReadonlySet<number> = new Set()): Tag {
  const merged: Tag = { ...local, createdAt: Math.min(local.createdAt, incoming.createdAt) };
  if (merged.emoji === undefined && incoming.emoji !== undefined) merged.emoji = incoming.emoji;
  if (merged.about === undefined && incoming.about !== undefined) merged.about = incoming.about;
  if (merged.slot === undefined && incoming.slot !== undefined && !taken.has(incoming.slot)) {
    merged.slot = incoming.slot;
  }
  return merged;
}

export const pagesEqual = (a: PageMeta, b: PageMeta): boolean =>
  a.key === b.key &&
  a.url === b.url &&
  a.title === b.title &&
  a.note === b.note &&
  a.name === b.name &&
  JSON.stringify(a.quotes ?? []) === JSON.stringify(b.quotes ?? []) &&
  a.archivedAt === b.archivedAt &&
  a.keptAt === b.keptAt &&
  a.bookmarkId === b.bookmarkId &&
  a.source === b.source &&
  a.titleBase === b.titleBase &&
  a.createdAt === b.createdAt &&
  a.updatedAt === b.updatedAt &&
  a.retrievals === b.retrievals &&
  a.tagIds.length === b.tagIds.length &&
  a.tagIds.every((id, i) => id === b.tagIds[i]);
