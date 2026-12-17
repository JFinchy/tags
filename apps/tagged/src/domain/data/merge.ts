import type { PageMeta, Tag } from '../db';

/**
 * How two records of the same page and the same tag combine. Used by import (file into local) and
 * by re-keying a page whose bookmark URL was edited. The rules are chosen so that merging the
 * same data twice changes nothing (idempotent) and merging never loses what the local side has:
 *
 *  - tags: the union, local ones first;
 *  - title, url, bookmarkId, source: local wins (they describe this device's bookmark); the
 *    incoming value only fills a gap;
 *  - note: local wins when both have one (never overwrite text the user has here); else incoming;
 *  - retrievals: the larger (a count can only grow, and adding would double on a re-import);
 *  - createdAt: the earlier; updatedAt: the later.
 */
export function mergePage(local: PageMeta, incoming: PageMeta): PageMeta {
  const tagIds = [...new Set([...local.tagIds, ...incoming.tagIds])];
  const note = local.note?.trim() ? local.note : incoming.note?.trim() ? incoming.note : undefined;
  const bookmarkId = local.bookmarkId ?? incoming.bookmarkId;
  const source = local.source ?? incoming.source;
  const merged: PageMeta = {
    key: local.key,
    url: local.url,
    title: local.title.trim() ? local.title : incoming.title,
    tagIds,
    createdAt: Math.min(local.createdAt, incoming.createdAt),
    updatedAt: Math.max(local.updatedAt, incoming.updatedAt),
    retrievals: Math.max(local.retrievals, incoming.retrievals),
  };
  if (note !== undefined) merged.note = note;
  if (bookmarkId !== undefined) merged.bookmarkId = bookmarkId;
  if (source !== undefined) merged.source = source;
  if (local.titleBase !== undefined) merged.titleBase = local.titleBase; // per device: never from a file
  return merged;
}

/** A tag from the file joining the local tag of the same key: the local name and colour stay. */
export function mergeTag(local: Tag, incoming: Tag): Tag {
  return { ...local, createdAt: Math.min(local.createdAt, incoming.createdAt) };
}

export const pagesEqual = (a: PageMeta, b: PageMeta): boolean =>
  a.key === b.key &&
  a.url === b.url &&
  a.title === b.title &&
  a.note === b.note &&
  a.bookmarkId === b.bookmarkId &&
  a.source === b.source &&
  a.titleBase === b.titleBase &&
  a.createdAt === b.createdAt &&
  a.updatedAt === b.updatedAt &&
  a.retrievals === b.retrievals &&
  a.tagIds.length === b.tagIds.length &&
  a.tagIds.every((id, i) => id === b.tagIds[i]);
