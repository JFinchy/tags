import { BOOKMARKS_ROOT_ID, type BookmarkNode, type ChromeApi } from '../../platform/chrome-api';
import type { PageMeta, TaggedDb } from '../db';
import { holdsNothing } from '../quotes/quotes';
import type { SiteLookup } from '../sites/registry';
import { getStoredTaggedFolderId } from '../stash/folder';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import {
  type AdoptedSelection,
  isSelectionActive,
  loadSelection,
  walkBookmarks,
  writeSelection,
} from './scope';

/**
 * Adopting existing bookmarks (reset proposal §3.8, §7.9 Data: "Include bookmarks in search").
 *
 * The user picks folders (or "All bookmarks"). Each http(s) bookmark inside becomes an archive
 * item: a `PageMeta` with `source: 'adopted'`, `bookmarkId` set to the user's own bookmark and no
 * tags. Tagging it afterwards writes only to IndexedDB.
 *
 * DATA SAFETY: this module only READS bookmarks (`getChildren`, `get`). It never calls
 * `bookmarks.update`, `move`, `remove` or `create`. Nothing in the adopt path can change the tree.
 *
 * Decisions:
 *  - A page that already has a record that is not itself adopted (it was stashed or tagged) is
 *    left exactly as it is: its tags stay, and its Tagged-tree `bookmarkId` is kept in
 *    preference to the adopted bookmark.
 *  - Two adopted bookmarks with the same normalised URL are one page; the first one found
 *    (folder order, depth first) is the one the record points at.
 *  - `javascript:`, `data:`, `chrome:`, `file:` and other non-http(s) bookmarks are skipped and
 *    counted. Folders are never items.
 *  - Re-running is idempotent. Un-adopting a folder (a re-run with a smaller selection) deletes
 *    adopted records that carry no tags, no note and no retrievals, and keeps the rest (with the
 *    pointer to the now-unadopted bookmark cleared): user data is never destroyed.
 *  - Indexing runs in chunks of `ADOPT_CHUNK` with a yield between them.
 */

export const ADOPT_CHUNK = 500;
/** Held by every pass that rewrites the adopted records (`adopt.set`, the rescan after removals). */
export const ADOPT_LOCK = 'tagged-adopt';

export interface AdoptProgress {
  state: 'idle' | 'running';
  /** Bookmarks processed so far in the running pass. */
  done: number;
  /** Bookmarks found in the running pass (the denominator of "Indexed 3,210 of 12,000"). */
  total: number;
}

export interface AdoptResult {
  /** Bookmarks looked at (http(s) ones that became or stayed an item, plus skipped). */
  scanned: number;
  /** Records created for bookmarks that had none. */
  added: number;
  /** Records that already existed (adopted earlier, or a stashed/tagged page). */
  existing: number;
  /** Not http(s), so never indexed. */
  skipped: number;
  /** Same normalised URL as an earlier bookmark in this pass. */
  duplicates: number;
  /** Adopted records removed or detached because their bookmark is no longer in scope. */
  removed: number;
  /** Folders in the selection that no longer exist and were dropped from it. */
  droppedFolders: number;
}

const progressByDb = new WeakMap<TaggedDb, AdoptProgress>();
export const idleProgress = (): AdoptProgress => ({ state: 'idle', done: 0, total: 0 });
export function readProgress(db: TaggedDb): AdoptProgress {
  return { ...(progressByDb.get(db) ?? idleProgress()) };
}

export interface AdoptDeps {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
  /**
   * The site rules. A bookmark of a private site is never indexed (no `pages` row is created for
   * it); the bookmark itself is untouched. Required, so a forgotten wire is a type error.
   */
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  /** Lets the event loop breathe between chunks. Default: a macrotask. */
  yieldNow?: () => Promise<void>;
}

const macrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Whether an adopted record carries nothing the user made (so removing it loses nothing). */
export const isEmptyRecord = (p: PageMeta): boolean => holdsNothing(p) && p.retrievals === 0;

/** The bookmarks the selection covers: every folder in it, depth first, the Tagged tree excluded. */
export async function collectAdoptable(
  api: ChromeApi,
  db: TaggedDb,
  selection: AdoptedSelection
): Promise<BookmarkNode[]> {
  if (!isSelectionActive(selection)) return [];
  const taggedId = await getStoredTaggedFolderId(db);
  const roots = selection.all
    ? (await api.bookmarks.getChildren(BOOKMARKS_ROOT_ID)).map((n) => n.id)
    : selection.folderIds;
  const seen = new Set<string>();
  const out: BookmarkNode[] = [];
  for (const root of roots) out.push(...(await walkBookmarks(api, root, taggedId, seen)));
  return out;
}

/** The page record an adopted bookmark becomes. */
function adoptedRecord(node: BookmarkNode, url: string, key: string, at: number): PageMeta {
  return {
    key,
    url,
    title: node.title.trim() || url,
    tagIds: [],
    bookmarkId: node.id,
    createdAt: at,
    updatedAt: at,
    retrievals: 0,
    source: 'adopted',
  };
}

/**
 * Brings the adopted records in line with `selection`: indexes everything in scope, then removes
 * (or detaches) adopted records whose bookmark is no longer in scope. Reads bookmarks only.
 */
export async function runAdoption(
  deps: AdoptDeps,
  selection: AdoptedSelection,
  droppedFolders = 0
): Promise<AdoptResult> {
  const { api, db } = deps;
  const yieldNow = deps.yieldNow ?? macrotask;
  const result: AdoptResult = {
    scanned: 0,
    added: 0,
    existing: 0,
    skipped: 0,
    duplicates: 0,
    removed: 0,
    droppedFolders,
  };
  await deps.sites.ready();
  const progress: AdoptProgress = { state: 'running', done: 0, total: 0 };
  progressByDb.set(db, progress);
  try {
    const nodes = await collectAdoptable(api, db, selection);
    progress.total = nodes.length;
    const inScope = new Set<string>();
    const seenKeys = new Set<string>();
    for (let start = 0; start < nodes.length; start += ADOPT_CHUNK) {
      const chunk = nodes.slice(start, start + ADOPT_CHUNK);
      const items: Array<{ node: BookmarkNode; url: string; key: string }> = [];
      for (const node of chunk) {
        inScope.add(node.id);
        if (!isHttpUrl(node.url) || deps.sites.isPrivateUrl(node.url)) {
          result.skipped += 1;
          continue;
        }
        const url = stripCredentials(node.url);
        const key = normalisedKey(url);
        if (seenKeys.has(key)) {
          result.duplicates += 1;
          continue;
        }
        seenKeys.add(key);
        items.push({ node, url, key });
      }
      await db.transaction('rw', db.pages, async () => {
        const existing = await db.pages.bulkGet(items.map((i) => i.key));
        const puts: PageMeta[] = [];
        items.forEach((item, i) => {
          const have = existing[i];
          if (!have) {
            puts.push(adoptedRecord(item.node, item.url, item.key, deps.now()));
            result.added += 1;
            return;
          }
          result.existing += 1;
          // An earlier adoption: keep it in step with the bookmark. Anything else is left alone.
          if (have.source === 'adopted') {
            const title = item.node.title.trim() || item.url;
            if (have.bookmarkId !== item.node.id || have.title !== title) {
              puts.push({ ...have, bookmarkId: item.node.id, title });
            }
          }
        });
        if (puts.length > 0) await db.pages.bulkPut(puts);
      });
      result.scanned += chunk.length;
      progress.done = Math.min(nodes.length, start + chunk.length);
      await yieldNow();
    }
    result.removed = await pruneAdopted(db, inScope);
    return result;
  } finally {
    progressByDb.set(db, idleProgress());
  }
}

/**
 * Removes adopted records whose bookmark is not in `inScope`: deleted when empty, otherwise kept
 * with the pointer cleared (it has tags, a note or retrievals, which are the user's).
 */
export async function pruneAdopted(db: TaggedDb, inScope: ReadonlySet<string>): Promise<number> {
  return db.transaction('rw', db.pages, db.reading, async () => {
    const queued = new Set((await db.reading.toCollection().primaryKeys()) as string[]);
    const stale = await db.pages
      .filter(
        (p) => p.source === 'adopted' && (p.bookmarkId === undefined || !inScope.has(p.bookmarkId))
      )
      .toArray();
    const del: string[] = [];
    const keep: PageMeta[] = [];
    for (const p of stale) {
      if (isEmptyRecord(p) && !queued.has(p.key)) del.push(p.key);
      else if (p.bookmarkId !== undefined) keep.push({ ...p, bookmarkId: undefined });
    }
    if (del.length > 0) await db.pages.bulkDelete(del);
    if (keep.length > 0) await db.pages.bulkPut(keep);
    return del.length + keep.length;
  });
}

/**
 * Saves a new selection and brings the records in line with it. Serialised by the caller's lock.
 * Folders that no longer exist are dropped from the selection first.
 */
export async function setAdoption(
  deps: AdoptDeps,
  next: AdoptedSelection
): Promise<{ selection: AdoptedSelection; result: AdoptResult }> {
  const { api, db } = deps;
  await writeSelection(api, next);
  const before = next.folderIds.length;
  const selection = await loadSelection(api, db); // drops vanished folders, rewrites storage
  const result = await runAdoption(deps, selection, before - selection.folderIds.length);
  return { selection, result };
}

/** Re-runs adoption for the stored selection (after a folder event or an import). */
export async function reconcileAdoption(deps: AdoptDeps): Promise<AdoptResult | undefined> {
  const before = await loadSelection(deps.api, deps.db);
  // With nothing selected there can still be adopted records left over from an earlier selection.
  return runAdoption(deps, before);
}

export interface FolderNode {
  id: string;
  title: string;
  children: FolderNode[];
}

const MAX_TREE_NODES = 5000;

/** The folders the user can pick, from the top-level folders down. The Tagged tree is not listed. */
export async function folderTree(api: ChromeApi, db: TaggedDb): Promise<FolderNode[]> {
  const taggedId = await getStoredTaggedFolderId(db);
  let budget = MAX_TREE_NODES;
  const build = async (node: BookmarkNode, depth: number): Promise<FolderNode> => {
    const out: FolderNode = { id: node.id, title: node.title, children: [] };
    if (depth >= 20) return out;
    for (const child of await api.bookmarks.getChildren(node.id)) {
      if (child.url !== undefined || child.id === taggedId || budget <= 0) continue;
      budget -= 1;
      out.children.push(await build(child, depth + 1));
    }
    return out;
  };
  const roots = await api.bookmarks.getChildren(BOOKMARKS_ROOT_ID);
  const out: FolderNode[] = [];
  for (const root of roots) if (root.url === undefined) out.push(await build(root, 0));
  return out;
}
