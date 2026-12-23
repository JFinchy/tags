import type { BookmarkNode, ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import type { PageMeta, Tag, TaggedDb } from '../db';
import { readSection } from '../settings';
import { tagCovers } from '../tags/match';
import { fold } from '../tags/names';
import { type Clock, deleteTag, getTag, renameTag, untagPage } from '../tags/tags';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import { loadScope, type ScopeContext, scopeOfNode, taggedTreeBookmarks } from './scope';
import {
  canonicalTitleTags,
  isTitleTagName,
  parseAllTagTokens,
  parseTitleTags,
} from './title-tags';

/**
 * Writing `#tags` into bookmark titles (the optional `tags.titleTags` setting).
 *
 * DATA SAFETY: every title write goes through `writeTitle`, which refuses any bookmark that is
 * not inside the Tagged tree. Adopted bookmarks (anywhere else) are never retitled; their tags
 * stay local, and the setting's help text says so.
 */

export const TITLES_LOCK = 'tagged-titles';
export const TITLE_CHUNK = 200;

export interface TitleDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
}

export async function titleTagsEnabled(api: ChromeApi): Promise<boolean> {
  return (await readSection(api, 'tags')).titleTags;
}

/** Names of the page's tags that can be written in a title (see `isTitleTagName`), in written order. */
export async function representableTagNames(db: TaggedDb, page: PageMeta): Promise<string[]> {
  const tags = (await db.tags.bulkGet(page.tagIds)).flatMap((t) => (t ? [t.name] : []));
  return canonicalTitleTags(tags);
}

/** The title a page has without any of our `#tags`: the stored base, else the page title. */
export const titleBaseOf = (page: PageMeta): string => page.titleBase ?? page.title;

/** `${base} #a #b`; just the base when there are no tags. The base is NEVER altered: a hashtag that is part of it stays. */
export const composeTitle = (base: string, names: readonly string[]): string =>
  names.length === 0 ? base : `${base} ${names.map((n) => `#${n}`).join(' ')}`;

/** What the bookmark title of this page should be while `titleTags` is on. */
export async function desiredTitle(db: TaggedDb, page: PageMeta): Promise<string> {
  return composeTitle(titleBaseOf(page), await representableTagNames(db, page));
}

/**
 * The base for a bookmark we are about to write for the first time (the page has no stored
 * `titleBase`): the exact title it has now. Only when that title ALREADY ends in a run made
 * entirely of the page's own tags (a title written elsewhere, e.g. by Chrome Sync) is that run
 * taken off, so it is not written twice. Any other trailing hashtag is the user's own text.
 */
export function deriveTitleBase(title: string, names: readonly string[], page: PageMeta): string {
  const parsed = parseTitleTags(title);
  const own = new Set(names.map(fold));
  if (parsed.tags.length > 0 && parsed.tags.every((t) => own.has(fold(t)))) return parsed.title;
  return title.trim() === '' ? page.title : title;
}

export interface ReadTitle {
  /** The title without our tags. */
  base: string;
  /** The tags the title carries after the base; undefined when it carries none (then tags are NOT touched). */
  tags: string[] | undefined;
}

/**
 * Reads a bookmark title back. With a stored base, a title that is the base followed only by tag
 * tokens is exactly that (hashtags inside the base stay text). Anything else is parsed by the
 * generic rule (maximal trailing run of tag tokens), and its remainder becomes the new base.
 */
export function readTitle(title: string, page: PageMeta): ReadTitle {
  const base = page.titleBase;
  if (base !== undefined) {
    if (title === base) return { base, tags: undefined };
    if (title.startsWith(`${base} `)) {
      const tags = parseAllTagTokens(title.slice(base.length + 1));
      if (tags) return { base, tags };
    }
  }
  const parsed = parseTitleTags(title);
  return { base: parsed.title, tags: parsed.tags.length > 0 ? parsed.tags : undefined };
}

/** Tags a title can never carry: they stay on the page whatever a parsed title says. */
export const isUnwritableTag = (tag: Tag): boolean => !isTitleTagName(tag.name);

/**
 * The bookmark as it is NOW, if it exists, is a URL bookmark and lies inside the Tagged tree.
 * Callers hold a snapshot that may be stale (the bookmark was dragged out while they waited for
 * a lock or yielded), so the decision is always made on a fresh node and fresh ancestors.
 */
async function writableNow(
  api: ChromeApi,
  ctx: ScopeContext,
  id: string
): Promise<BookmarkNode | undefined> {
  let fresh: BookmarkNode;
  try {
    fresh = await api.bookmarks.get(id);
  } catch {
    return undefined;
  }
  if (fresh.url === undefined) return undefined;
  return (await scopeOfNode(api, ctx, fresh)) === 'tagged' ? fresh : undefined;
}

/**
 * Sets a bookmark's title, but ONLY inside the Tagged tree, judged on the bookmark as it is at
 * this moment (a fresh `get`, not the node the caller holds). Returns whether it wrote. The guard
 * is checked here, at the place that retitles a bookmark, not by each caller.
 */
export async function writeTitle(
  api: ChromeApi,
  ctx: ScopeContext,
  node: BookmarkNode,
  title: string
): Promise<boolean> {
  const fresh = await writableNow(api, ctx, node.id);
  if (!fresh || fresh.title === title) return false;
  await api.bookmarks.update(fresh.id, { title });
  return true;
}

/**
 * Brings one bookmark's title in line with its page: `base + own tags`. The first write stores
 * the exact pre-write title as `titleBase`, so turning the setting off restores it exactly.
 * Same guard as `writeTitle`. The caller holds `TITLES_LOCK`.
 */
export async function retitleBookmark(
  deps: { api: ChromeApi; db: TaggedDb },
  ctx: ScopeContext,
  node: BookmarkNode,
  page: PageMeta,
  /** Names the page's title may still carry after a rename or delete (M4-4). */
  former: readonly string[] = []
): Promise<boolean> {
  const { api, db } = deps;
  const fresh = await writableNow(api, ctx, node.id);
  if (!fresh) return false;
  const current = (await db.pages.get(page.key)) ?? page;
  const names = await representableTagNames(db, current);
  const base = current.titleBase ?? deriveTitleBase(fresh.title, [...names, ...former], current);
  const want = composeTitle(base, names);
  if (fresh.title === want) return false;
  if (current.titleBase === undefined) await db.pages.update(current.key, { titleBase: base });
  await api.bookmarks.update(fresh.id, { title: want });
  return true;
}

export interface TitleApplyResult {
  scanned: number;
  rewritten: number;
}

const keysOf = (names: readonly string[]): string =>
  [...new Set(names.map(fold))].sort().join('\u0000');

/**
 * What turning the setting OFF writes for a title, or undefined to leave it. A title that is the
 * stored base plus exactly the page's tags gets the base back exactly; failing that, a title
 * that ends in exactly the page's tags loses that run. A title that merely looks tagged is left.
 */
function restoreTitle(title: string, page: PageMeta, names: readonly string[]): string | undefined {
  const base = page.titleBase;
  if (base !== undefined) {
    if (title === base) return undefined;
    if (names.length > 0 && title === composeTitle(base, names)) return base;
  }
  const parsed = parseTitleTags(title);
  if (parsed.tags.length > 0 && keysOf(parsed.tags) === keysOf(names)) return parsed.title;
  return undefined;
}

/**
 * Turning the setting on or off: walks the Tagged tree in chunks.
 *  - on: a bookmark whose page has tags gets `title #tag ...`, the exact old title is kept as the
 *    page's `titleBase`;
 *  - off: a bookmark whose title is the base plus exactly the page's tags gets the base back
 *    EXACTLY, and every stored base is dropped. A title that merely looks like it ends in tags
 *    (the page has other tags, or none) is left.
 */
export async function applyTitleTags(
  deps: TitleDeps,
  enabled: boolean,
  options: {
    onProgress?: (done: number, total: number) => void;
    yieldNow?: () => Promise<void>;
  } = {}
): Promise<TitleApplyResult> {
  const { api, db } = deps;
  return deps.locks.request(TITLES_LOCK, async () => {
    const ctx = await loadScope(api, db);
    const nodes = await taggedTreeBookmarks(api, db);
    const result: TitleApplyResult = { scanned: 0, rewritten: 0 };
    for (let start = 0; start < nodes.length; start += TITLE_CHUNK) {
      for (const node of nodes.slice(start, start + TITLE_CHUNK)) {
        result.scanned += 1;
        if (!isHttpUrl(node.url)) continue;
        const page = await db.pages.get(normalisedKey(stripCredentials(node.url)));
        if (!page) continue;
        const names = await representableTagNames(db, page);
        if (enabled) {
          if (names.length > 0 && (await retitleBookmark(deps, ctx, node, page))) {
            result.rewritten += 1;
          }
        } else if (restoreTitle(node.title, page, names) !== undefined) {
          // Decided on the snapshot; re-decided on the live bookmark before anything is written.
          const fresh = await writableNow(api, ctx, node.id);
          const want = fresh && restoreTitle(fresh.title, page, names);
          if (fresh && want !== undefined && want !== fresh.title) {
            await api.bookmarks.update(fresh.id, { title: want });
            result.rewritten += 1;
          }
        }
      }
      options.onProgress?.(Math.min(nodes.length, start + TITLE_CHUNK), nodes.length);
      await (options.yieldNow ?? (() => new Promise<void>((r) => setTimeout(r, 0))))();
    }
    if (!enabled) {
      // No base is needed while the setting is off (and a stale one would corrupt the next write).
      await db.pages
        .filter((p) => p.titleBase !== undefined)
        .modify((p) => {
          delete p.titleBase;
        });
    }
    return result;
  });
}

/**
 * After tags on these pages changed (add, remove, rename, delete): rewrites the title of each
 * page's Tagged-tree bookmark(s) to match, while the setting is on. Does nothing when it is off.
 * Finds the bookmarks by the stored id and by exact-URL search, then keeps those inside the tree.
 */
export async function syncTitlesForPages(
  deps: TitleDeps,
  keys: readonly string[],
  former: readonly string[] = []
): Promise<number> {
  const { api, db } = deps;
  if (keys.length === 0 || !(await titleTagsEnabled(api))) return 0;
  return deps.locks.request(TITLES_LOCK, async () => {
    const ctx = await loadScope(api, db);
    let rewritten = 0;
    for (const key of new Set(keys)) {
      const page = await db.pages.get(key);
      if (!page) continue;
      const candidates = new Map<string, BookmarkNode>();
      if (page.bookmarkId !== undefined) {
        try {
          const n = await api.bookmarks.get(page.bookmarkId);
          if (n.url !== undefined) candidates.set(n.id, n);
        } catch {
          // The bookmark is gone; the URL search below may still find another copy.
        }
      }
      for (const n of await api.bookmarks.search({ url: page.url }).catch(() => [])) {
        if (n.url !== undefined && normalisedKey(n.url) === key) candidates.set(n.id, n);
      }
      for (const node of candidates.values()) {
        if (await retitleBookmark(deps, ctx, node, page, former)) rewritten += 1;
      }
    }
    return rewritten;
  });
}

/** The pages carrying `tagId`, for a tag rename or delete that is about to change them. Read BEFORE the change. */
export async function pageKeysWithTag(db: TaggedDb, tagId: string): Promise<string[]> {
  return (await db.pages.where('tagIds').equals(tagId).primaryKeys()) as string[];
}

// ---- tag changes that keep the titles in step -------------------------------------------------
// The tag domain functions know nothing about bookmarks. These wrap them so that, while the
// setting is on, a removed, renamed or deleted tag does not linger as a stale `#x` in a title
// (where a later title event would parse it back and re-add the tag).
// NOT WIRED YET: no UI untags, renames or deletes a tag today; they stay for when tag management lands.

const syncQuietly = (deps: TitleDeps, keys: readonly string[]): Promise<number> =>
  syncTitlesForPages(deps, keys).catch(() => 0);

export async function untagPageAndSync(
  deps: TitleDeps,
  url: string,
  tagName: string,
  clock: Clock
): Promise<boolean> {
  const done = await untagPage(deps.db, url, tagName, clock);
  if (done) await syncQuietly(deps, [normalisedKey(stripCredentials(url))]);
  return done;
}

export async function renameTagAndSync(
  deps: TitleDeps,
  from: string,
  to: string,
  clock: Clock
): Promise<Awaited<ReturnType<typeof renameTag>>> {
  const moving = (await deps.db.tags.toArray()).filter((t) => tagCovers(from, t.name));
  const keys = (await Promise.all(moving.map((t) => pageKeysWithTag(deps.db, t.id)))).flat();
  const result = await renameTag(deps.db, from, to, clock);
  if (result.status !== 'missing') await syncQuietly(deps, keys);
  return result;
}

export async function deleteTagAndSync(
  deps: TitleDeps,
  name: string,
  clock: Clock
): Promise<number> {
  const tag = await getTag(deps.db, name);
  const keys = tag ? await pageKeysWithTag(deps.db, tag.id) : [];
  const changed = await deleteTag(deps.db, name, clock);
  if (changed >= 0) await syncQuietly(deps, keys);
  return changed;
}
