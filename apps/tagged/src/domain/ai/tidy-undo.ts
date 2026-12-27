/**
 * What one Tidy stash created, so that Undo can take it away again: its bookmarks, the tags and
 * page records, and the stashed groups. Only what is unchanged since is removed, and a bookmark
 * only once its tab is confirmed open again.
 */
import type { ChromeApi } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import { UNDO_MAX_AGE_MS } from '../bulk/undo';
import type { PageMeta, StashedGroup, Tag, TaggedDb } from '../db';
import { openKeys } from '../snapshots/restore';

export const TIDY_UNDO_KEY = 'tagged.tidy.undo';

export interface TidyPageMade {
  key: string;
  /** Absent: there was no record of the page before. */
  before?: PageMeta;
  after: PageMeta;
  bookmark?: { id: string; title: string; url: string; parentId?: string };
}

export interface TidyMade {
  id: string;
  sessionId: string;
  at: number;
  pages: TidyPageMade[];
  tags: Tag[];
  groups: StashedGroup[];
}

export interface TidyUndoDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
}

/** Equal as data, whatever order the keys are in. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  return [...keys].every((k) => same(x[k], y[k]));
}

/** Without what changes by itself: reopening a page is not editing it. */
function asEdited(page: PageMeta) {
  const { updatedAt: _u, retrievals: _r, titleBase: _t, ...rest } = page;
  return rest;
}

/** True when the page's part is finished with: removed, or edited and so kept. */
async function undoPage(
  { api, db }: TidyUndoDeps,
  made: TidyPageMade,
  tally: { removed: number; kept: number }
): Promise<void> {
  const page = await db.pages.get(made.key);
  const { bookmark } = made;
  const node = bookmark ? await api.bookmarks.get(bookmark.id).catch(() => undefined) : undefined;
  // A page put in Reading since stays in any case, so tags the person added to it are not a
  // reason to leave Tidy's on it.
  const queued = !made.before && (await db.reading.get(made.key)) !== undefined;
  const compared = (p: PageMeta) => ({ ...asEdited(p), ...(queued ? { tagIds: [] } : {}) });
  const pageEdited = !page || !same(compared(page), compared(made.after));
  const bookmarkEdited =
    !!bookmark &&
    !!node &&
    (node.url !== bookmark.url ||
      node.parentId !== bookmark.parentId ||
      // `#tags` written into the title by Tagged itself are not an edit.
      (node.title !== bookmark.title && page?.titleBase !== bookmark.title));
  if (pageEdited || bookmarkEdited) {
    tally.kept += 1;
    return;
  }
  // The record first, so the bookmark's removal finds nothing to tidy up after.
  if (made.before) await db.pages.put(made.before);
  else {
    // Put in Reading since: that is the person's too, so the page stays, without the bookmark
    // and the tags Tidy gave it.
    await db.transaction('rw', db.pages, db.reading, async () => {
      if (await db.reading.get(made.key)) {
        const tagIds = page.tagIds.filter((id) => !made.after.tagIds.includes(id));
        await db.pages.update(made.key, { bookmarkId: undefined, tagIds });
      } else await db.pages.delete(made.key);
    });
  }
  if (node) await api.bookmarks.remove(node.id);
  tally.removed += 1;
}

/** Called after the tabs were reopened. Says what it did, or `''` when this Undo was not Tidy's. */
export function undoTidyStash(
  deps: TidyUndoDeps,
  id: string
): Promise<{ said: string; left: number }> {
  const nothing = { said: '', left: 0 };
  const { api, db } = deps;
  return deps.locks.request(STASH_LOCK, async () => {
    const record = (await db.meta.get(TIDY_UNDO_KEY))?.value as TidyMade | undefined;
    if (!record || record.id !== id) return nothing;
    if (
      record.sessionId !== (await getOrCreateSessionId(api)) ||
      deps.now() - record.at > UNDO_MAX_AGE_MS
    ) {
      return nothing;
    }
    const left = await undoTidyMade(deps, record);
    if (left.pages.length === 0) await db.meta.delete(TIDY_UNDO_KEY);
    else {
      const { pages, groups, tags } = left;
      await db.meta.put({ key: TIDY_UNDO_KEY, value: { ...record, pages, groups, tags } });
    }
    return { said: left.said, left: left.pages.length };
  });
}

/** The caller holds `STASH_LOCK`. Answers with what is not open again yet, and what to say. */
export async function undoTidyMade(
  deps: TidyUndoDeps,
  record: Pick<TidyMade, 'pages' | 'groups' | 'tags'>
): Promise<Pick<TidyMade, 'pages' | 'groups' | 'tags'> & { said: string }> {
  const { api, db } = deps;
  const open = await openKeys(api);
  const tally = { removed: 0, kept: 0 };
  const waiting: TidyPageMade[] = [];
  for (const made of record.pages) {
    if (open.has(made.key)) await undoPage(deps, made, tally);
    else waiting.push(made);
  }

  const groups: StashedGroup[] = [];
  for (const group of record.groups) {
    const current = await db.stashedGroups.get(group.id);
    if (!current) continue;
    if (!same(current, group)) tally.kept += 1;
    else if (group.pageKeys.every((key) => open.has(key))) {
      await db.stashedGroups.delete(group.id);
    } else groups.push(group);
  }

  const tags: Tag[] = [];
  await db.transaction('rw', db.tags, db.pages, async () => {
    const used = new Set((await db.pages.toArray()).flatMap((p) => p.tagIds));
    for (const tag of record.tags) {
      const current = await db.tags.get(tag.id);
      if (!current) continue;
      if (!used.has(tag.id) && same(current, tag)) await db.tags.delete(tag.id);
      else if (waiting.length > 0) tags.push(tag);
    }
  });

  const said: string[] = [];
  if (tally.removed > 0) said.push('Removed what Tidy saved for the reopened tabs');
  if (tally.kept > 0) said.push(`${tally.kept} edited since, so kept`);
  if (waiting.length > 0) said.push(`${waiting.length} not open again, so kept`);
  return { pages: waiting, groups, tags, said: said.join(' · ') };
}

/** A site that turned private: its pages, their tags and any group holding them leave the record. */
export function purgePrivateTidyUndo(
  deps: { db: TaggedDb; locks: LockManager },
  isPrivate: (url: string) => boolean
): Promise<void> {
  const { db } = deps;
  return deps.locks.request(STASH_LOCK, async () => {
    const record = (await db.meta.get(TIDY_UNDO_KEY))?.value as TidyMade | undefined;
    if (!record) return;
    const hidden = (made: TidyPageMade) =>
      isPrivate(made.key) || isPrivate(made.after.url) || isPrivate(made.bookmark?.url ?? '');
    const pages = record.pages.filter((made) => !hidden(made));
    const groups = record.groups.filter((g) => !g.pageKeys.some(isPrivate));
    if (pages.length === record.pages.length && groups.length === record.groups.length) return;
    const used = new Set(pages.flatMap((made) => made.after.tagIds));
    const tags = record.tags.filter((t) => used.has(t.id));
    if (pages.length === 0 && groups.length === 0) await db.meta.delete(TIDY_UNDO_KEY);
    else {
      const value: TidyMade = { ...record, pages, groups, tags };
      await db.meta.put({ key: TIDY_UNDO_KEY, value });
    }
  });
}
