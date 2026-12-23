import { type BookmarkNode, bookmarkNodeExists, type ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { mergePage } from '../data/merge';
import type { PageMeta, TaggedDb } from '../db';
import { isUnfinishedImportBookmark } from '../import/job';
import { carryReading } from '../reading/store';
import type { SiteLookup } from '../sites/registry';
import { getStoredShelfFolderId, getStoredTaggedFolderId } from '../stash/folder';
import { sameTag } from '../tags/match';
import { fold } from '../tags/names';
import { pageHash, readPending } from '../tags/subtree';
import { setPageTags } from '../tags/tags';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import { ADOPT_LOCK, isEmptyRecord, reconcileAdoption } from './adopt';
import {
  repairShelfFolder,
  repairTaggedFolder,
  shelfFolderIsLost,
  taggedFolderIsLost,
} from './repair';
import {
  isSelectionActive,
  loadScope,
  loadSelection,
  type ScopeContext,
  scopeOf,
  scopeOfNode,
  taggedTreeBookmarks,
} from './scope';
import {
  desiredTitle,
  isUnwritableTag,
  readTitle,
  representableTagNames,
  retitleBookmark,
  TITLES_LOCK,
  titleTagsEnabled,
} from './title-sync';
import { parseTitleTags } from './title-tags';

/**
 * Keeps the index in step with the bookmark tree (reset proposal §7.1 "`bookmarks.*` observers
 * keep the index in sync", §7.16 rule 6).
 *
 * Every event is routed by WHERE the bookmark is (`scope.ts`): inside the Tagged tree, inside an
 * adopted folder, or elsewhere (ignored). The handlers always re-read the live bookmark instead
 * of trusting the event, so a late or duplicated event cannot undo a newer state.
 *
 * Decisions:
 *  - **Our own writes fire these events** (stash, Shelf, title rewrites, repair). Handlers are
 *    idempotent and write nothing when nothing differs. A title event is acted on only if the
 *    bookmark STILL has the title the event carries (otherwise it is stale and a later event
 *    follows), and a title equal to what we would write for the current state is ours or already
 *    right, so nothing happens. So a rewrite leads to one `onChanged` and no further write, and
 *    a real edit that happens to repeat an old title of ours is still read. No timing involved.
 *  - **Removed:** the record that points at the bookmark loses the pointer. It is kept when it
 *    has tags, a note or retrievals; an adopted record with none is deleted. Tags are never
 *    deleted. A removed Tagged or Shelf FOLDER triggers its repair (`repair.ts`).
 *  - **Moved:** out of every scope = removed from our scope (the pointer is cleared, the bookmark
 *    is not touched); into the Tagged tree or an adopted folder = indexed. A moved folder
 *    schedules a full reconcile, since its contents changed scope.
 *  - **Import and sync storms:** between `onImportBegan` and `onImportEnded` per-event work is
 *    suspended (a fail-safe ends it after `IMPORT_FAILSAFE_MS`, and then reconciles too), and
 *    one reconcile runs at the end. Reconcile also clears pointers to bookmarks that no longer
 *    exist, so a repair never brings back a bookmark the user deleted. Outside an import, events for the same bookmark that are still queued are coalesced.
 *  - **Titles:** with `tags.titleTags` on, a title edit inside the Tagged tree is parsed back
 *    into the page's tags (exactly the parsed set, except tags a title cannot carry), creating
 *    tags as needed and never deleting a tag entity. TRADE-OFF: a title that carries NO tag
 *    tokens leaves the page's tags alone (only its base title is stored). Otherwise a Sync
 *    delivery of a suffix-less title (another device turning the setting off, or a reset) would
 *    wipe tags here. So removing every `#tag` from a title does not untag the page; untag it in
 *    Tagged. Removing SOME tags (at least one remains) does untag. A created/moved-in bookmark only ADDS the
 *    tags its title carries (so a stash never wipes tags the page already had). Adopted
 *    bookmarks are never parsed and never retitled.
 */

export const IMPORT_FAILSAFE_MS = 10 * 60_000;
export const ADOPT_RESCAN_DELAY_MS = 300;
export const ADOPT_RESCAN_MAX_WAIT_MS = 5_000;
/** Low power stretches both rescan waits by this much. */
export const LOW_POWER_RESCAN_FACTOR = 10;

export interface SyncDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  /** The site rules: no `pages` row is created for a bookmark of a private site. Required. */
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  /** Where a failure is reported (default: console). */
  report?: (message: string) => void;
  /** How long removals under adopted folders are collected before ONE rescan (default 300 ms). */
  adoptRescanDelayMs?: number;
  /** The longest a rescan is held back by a steady stream of removals (default 5 s). */
  adoptRescanMaxWaitMs?: number;
  /** Low power mode (§7.14): the rescan waits longer, since nothing needs it quickly. */
  isLowPower?: () => boolean;
}

export interface BookmarkSync {
  onCreated(id: string, node: BookmarkNode): void;
  onChanged(id: string, info: { title?: string; url?: string }): void;
  onMoved(id: string, info: { parentId: string; oldParentId: string }): void;
  onRemoved(id: string, info: { parentId: string; index: number }): void;
  onImportBegan(): void;
  onImportEnded(): void;
  /** Resolves when every queued event has been handled. */
  idle(): Promise<void>;
  /** Looks for a lost Tagged or Shelf folder (worker start, import end) and repairs it. */
  checkFolders(): Promise<void>;
  /** Re-indexes the Tagged tree and the adopted folders in one pass. */
  reconcile(): Promise<void>;
  readonly stats: {
    handled: number;
    droppedDuringImport: number;
    reconciles: number;
    adoptRescans: number;
  };
}

const keysOf = (names: readonly string[]): string =>
  [...new Set(names.map(fold))].sort().join('\u0000');

async function bookmarkResolves(api: ChromeApi, id: string): Promise<boolean> {
  // Only "not found" means gone; a transient failure rejects, so nothing is detached on a guess.
  return (await bookmarkNodeExists(api, id))?.url !== undefined;
}

/** Clears the pointer of every record that points at `id`; deletes an adopted record that holds nothing. */
export async function detachBookmark(db: TaggedDb, id: string): Promise<number> {
  return db.transaction('rw', db.pages, db.reading, async () => {
    const pointing = await db.pages.where('bookmarkId').equals(id).toArray();
    for (const page of pointing) {
      // A page in Reading is something of the person's too: it stays.
      const empty = isEmptyRecord(page) && !(await db.reading.get(page.key));
      if (page.source === 'adopted' && empty) await db.pages.delete(page.key);
      else await db.pages.put({ ...page, bookmarkId: undefined });
    }
    return pointing.length;
  });
}

/** Moves a record to a new key after its bookmark's URL was edited, merging into one that already exists there. */
async function rekeyPage(db: TaggedDb, from: PageMeta, key: string, url: string): Promise<void> {
  await db.transaction('rw', db.pages, db.reading, async () => {
    await carryReading(db, [from.key], key);
    const target = await db.pages.get(key);
    const moved: PageMeta = { ...from, key, url };
    await db.pages.delete(from.key);
    await db.pages.put(
      target ? mergePage(target, { ...moved, bookmarkId: from.bookmarkId }) : moved
    );
  });
}

export function createBookmarkSync(deps: SyncDeps): BookmarkSync {
  const { api, db } = deps;
  const report = deps.report ?? ((m: string) => console.error(`[tagged] ${m}`));
  const stats = { handled: 0, droppedDuringImport: 0, reconciles: 0, adoptRescans: 0 };

  let importingSince: number | undefined;
  const importing = (): boolean => {
    if (importingSince === undefined) return false;
    if (deps.now() - importingSince > IMPORT_FAILSAFE_MS) {
      // The end event never came. Events dropped in the meantime are lost, so index like an end would.
      importingSince = undefined;
      enqueue('reconcile', reconcile);
      return false;
    }
    return true;
  };

  // ---- the queue: one event at a time, same-key events coalesced ---------------------------
  const queue = new Map<string, () => Promise<void>>();
  let draining: Promise<void> | undefined;
  const drain = (): void => {
    if (draining) return;
    draining = (async () => {
      while (queue.size > 0) {
        const [key, work] = queue.entries().next().value as [string, () => Promise<void>];
        queue.delete(key);
        try {
          await work();
          stats.handled += 1;
        } catch (e) {
          report(`bookmark event ${key} failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    })().finally(() => {
      draining = undefined;
      if (queue.size > 0) drain();
    });
  };
  const enqueue = (key: string, work: () => Promise<void>): void => {
    queue.set(key, work);
    drain();
  };
  // Removals under adopted folders: ONE rescan after the burst (the timer restarts with every
  // removal), never overlapping adopt.set. A steady stream would starve a pure trailing debounce,
  // so the rescan also runs at most `ADOPT_RESCAN_MAX_WAIT_MS` after the first removal it holds back.
  let rescanTimer: Promise<void> | undefined;
  let rescanHandle: ReturnType<typeof setTimeout> | undefined;
  let rescanMaxHandle: ReturnType<typeof setTimeout> | undefined;
  let rescanStart: (() => void) | undefined;
  const scheduleAdoptRescan = (): void => {
    rescanTimer ??= new Promise<void>((resolve) => {
      rescanStart = resolve;
    }).then(() => {
      clearTimeout(rescanHandle);
      clearTimeout(rescanMaxHandle);
      rescanMaxHandle = undefined;
      enqueue('adopt-reconcile', rescanAdoption);
      rescanTimer = undefined;
    });
    clearTimeout(rescanHandle);
    const slow = deps.isLowPower?.() === true;
    rescanHandle = setTimeout(
      () => rescanStart?.(),
      (deps.adoptRescanDelayMs ?? ADOPT_RESCAN_DELAY_MS) * (slow ? LOW_POWER_RESCAN_FACTOR : 1)
    );
    rescanMaxHandle ??= setTimeout(
      () => rescanStart?.(),
      (deps.adoptRescanMaxWaitMs ?? ADOPT_RESCAN_MAX_WAIT_MS) * (slow ? LOW_POWER_RESCAN_FACTOR : 1)
    );
  };
  const rescanAdoption = (): Promise<void> =>
    deps.locks.request(ADOPT_LOCK, async () => {
      stats.adoptRescans += 1;
      await reconcileAdoption({ api, db, now: deps.now, sites: deps.sites });
    });
  const idle = async (): Promise<void> => {
    while (draining || queue.size > 0 || rescanTimer) await (draining ?? rescanTimer);
  };

  // ---- indexing ----------------------------------------------------------------------------

  async function upsertAdopted(node: BookmarkNode): Promise<void> {
    if (!isHttpUrl(node.url)) return;
    await deps.sites.ready();
    const url = stripCredentials(node.url);
    const key = normalisedKey(url);
    const title = node.title.trim() || url;
    const existing = await db.pages.get(key);
    if (!existing) {
      if (deps.sites.isPrivateUrl(url)) return; // a private page gets no record
      const at = deps.now();
      await db.pages.put({
        key,
        url,
        title,
        tagIds: [],
        bookmarkId: node.id,
        createdAt: at,
        updatedAt: at,
        retrievals: 0,
        source: 'adopted',
      });
      return;
    }
    if (existing.source !== 'adopted') return; // stashed or tagged: left exactly as it is
    const pointerLives =
      existing.bookmarkId !== undefined &&
      existing.bookmarkId !== node.id &&
      (await bookmarkResolves(api, existing.bookmarkId));
    if (pointerLives) return; // a duplicate bookmark of the same page: the first stays the pointer
    if (existing.bookmarkId !== node.id || existing.title !== title) {
      await db.pages.put({ ...existing, bookmarkId: node.id, title });
    }
  }

  /** Whether a close journal row says Tagged is creating a bookmark with exactly this title for this page. */
  async function isOwnStashTitle(key: string, title: string): Promise<boolean> {
    const rows = await db.pendingClose.where('normalisedUrl').equals(key).toArray();
    return rows.some((r) => r.title === title);
  }

  /**
   * Index a bookmark inside the Tagged tree; apply the `#tags` rules. `event` decides how a title
   * is read; `eventTitle` is the title the 'changed' event carried.
   */
  async function upsertTagged(
    ctx: ScopeContext,
    snapshot: BookmarkNode,
    event: 'created' | 'moved' | 'changed',
    eventTitle?: string
  ): Promise<void> {
    if (!isHttpUrl(snapshot.url)) return;
    await deps.locks.request(TITLES_LOCK, async () => {
      // We may have waited for the lock: decide on the bookmark as it is now.
      let node: BookmarkNode;
      try {
        node = await api.bookmarks.get(snapshot.id);
      } catch {
        return; // gone; its removed event follows
      }
      if (!isHttpUrl(node.url)) return;
      // An interrupted import writes the records for its own bookmarks when it goes on.
      if (await isUnfinishedImportBookmark(db, node)) return;
      // A 'changed' event whose title is no longer the bookmark's is stale: a later event follows.
      if (event === 'changed' && eventTitle !== undefined && node.title !== eventTitle) return;
      const enabled = await titleTagsEnabled(api);
      const url = stripCredentials(node.url as string);
      const key = normalisedKey(url);

      // A URL edit re-keys the record that pointed at this bookmark.
      if (event === 'changed') {
        const pointed = await db.pages.where('bookmarkId').equals(node.id).first();
        if (pointed && pointed.key !== key) await rekeyPage(db, pointed, key, url);
      }

      // Until a tag change has rewritten this title, it may carry names from before the change.
      const pending = enabled ? await readPending(db) : undefined;
      const former = pending?.titles.includes(pageHash(key)) ? pending.former : [];
      const isFormer = (name: string) => former.some((f) => sameTag(f, name));

      let page = await db.pages.get(key);
      // Tagged's own bookmark for a page (a stash, which journals the title it creates with): the
      // whole title is the page's title, hashtags and all. Nothing in it is a tag.
      const plain = enabled && event !== 'changed' && (await isOwnStashTitle(key, node.title));
      const parsed = enabled && !plain ? parseTitleTags(node.title) : undefined;
      const cleanTitle = parsed ? parsed.title : node.title.trim();
      if (!page) {
        await deps.sites.ready();
        if (deps.sites.isPrivateUrl(url)) return; // a private page gets no record
        const at = deps.now();
        page = {
          key,
          url,
          title: cleanTitle || url,
          tagIds: [],
          bookmarkId: node.id,
          createdAt: at,
          updatedAt: at,
          retrievals: 0,
        };
        await db.pages.put(page);
      } else {
        const next: PageMeta = { ...page };
        if (page.source === 'adopted') {
          delete next.source;
          next.bookmarkId = node.id; // the Tagged copy is preferred over the adopted one
        } else if (
          page.bookmarkId === undefined ||
          (page.bookmarkId !== node.id && !(await bookmarkResolves(api, page.bookmarkId)))
        ) {
          next.bookmarkId = node.id;
        }
        if (event === 'changed' && !enabled && cleanTitle && page.title !== cleanTitle) {
          next.title = cleanTitle;
        }
        if (
          next.bookmarkId !== page.bookmarkId ||
          next.title !== page.title ||
          next.source !== page.source
        ) {
          page = { ...next, updatedAt: deps.now() };
          await db.pages.put(page);
        }
      }
      if (!enabled) return;

      // ---- `#tags` in titles is on ----
      if (event === 'changed' && parsed) {
        // Our own write, or a title that already says what we would write: nothing to read.
        if (node.title === (await desiredTitle(db, page))) return;
        // KNOWN RACE (accepted): a tag added at the same moment the user edits this title is dropped,
        // because the parsed set replaces the page's tags (no delta merge). See the todo test.
        const read = readTitle(node.title, page);
        const current = await representableTagNames(db, page);
        // No tag tokens in the title: the page keeps its tags (see the trade-off in the header),
        // and the title is left as the user (or another device) wrote it.
        // A title from before a tag change only adds what is new in it; it replaces nothing.
        const wanted = read.tags?.some(isFormer)
          ? [...current, ...read.tags.filter((t) => !isFormer(t))]
          : read.tags;
        const sameTags = wanted === undefined || keysOf(wanted) === keysOf(current);
        let next = page;
        if (!sameTags && wanted !== undefined) {
          next = (await setPageTags(db, key, wanted, deps, isUnwritableTag)) ?? page;
        }
        if (read.base && (next.title !== read.base || next.titleBase !== read.base)) {
          next = { ...next, title: read.base, titleBase: read.base, updatedAt: deps.now() };
          await db.pages.put(next);
        }
        // Same tags (any order or spacing): the user's own formatting stays, nothing is written.
        if (sameTags && !read.tags?.some(isFormer)) return;
        page = next;
      } else if (parsed) {
        // Created, moved in or reconciled: ADD the tags the title carries; never remove what the
        // page has. Read with the page's own base title (as the changed path does), so a hashtag
        // that belongs to the page's title ("Cool video #shorts") is not mistaken for a tag.
        const added = (readTitle(node.title, page).tags ?? []).filter((t) => !isFormer(t));
        if (added.length > 0) {
          const current = await representableTagNames(db, page);
          const updated = await setPageTags(db, key, [...current, ...added], deps, isUnwritableTag);
          if (updated) page = updated;
        }
      }
      await retitleBookmark(deps, ctx, node, page, former);
    });
  }

  async function indexBookmark(
    id: string,
    event: 'created' | 'moved' | 'changed',
    eventTitle?: string
  ): Promise<void> {
    let node: BookmarkNode;
    try {
      node = await api.bookmarks.get(id);
    } catch {
      return; // gone again before we looked
    }
    const ctx = await loadScope(api, db);
    if (node.url === undefined) {
      // A folder: only a MOVED folder can bring contents into or out of scope. A new folder is empty.
      if (event === 'moved') enqueue('reconcile', reconcile);
      return;
    }
    const scope = await scopeOfNode(api, ctx, node);
    if (scope === 'elsewhere') {
      await detachBookmark(db, id); // moved out of every scope, or retitled outside it
      return;
    }
    if (scope === 'adopted') {
      if (event === 'changed') {
        const url = isHttpUrl(node.url) ? stripCredentials(node.url) : undefined;
        const pointed = await db.pages.where('bookmarkId').equals(id).first();
        if (pointed?.source === 'adopted' && url && normalisedKey(url) !== pointed.key) {
          await rekeyPage(db, pointed, normalisedKey(url), url);
        }
      }
      await upsertAdopted(node);
      return;
    }
    await upsertTagged(ctx, node, event, eventTitle);
  }

  // ---- folder repair -----------------------------------------------------------------------

  async function checkFolders(): Promise<void> {
    const tagged = await taggedFolderIsLost(api, db);
    if (tagged !== undefined) await repairTaggedFolder(deps, tagged);
    const shelf = await shelfFolderIsLost(api, db);
    if (shelf !== undefined) await repairShelfFolder(deps, shelf);
  }

  // ---- reconcile: one pass over everything (import end, a moved folder, startup) ------------

  async function reconcile(): Promise<void> {
    stats.reconciles += 1;
    await checkFolders();
    await detachDanglingPointers();
    const ctx = await loadScope(api, db);
    // The Tagged tree: index what has no record yet. Existing records are left as they are.
    for (const node of await taggedTreeBookmarks(api, db)) {
      await upsertTagged(ctx, node, 'created');
    }
    // Also runs with nothing selected, to drop adopted records left from an earlier selection.
    await rescanAdoption();
  }

  /**
   * A bookmark deleted while events were not being handled (an import, a sync storm) leaves a
   * pointer to nothing. Clear it, so a later repair never re-creates a bookmark the user deleted.
   * (A LOST Tagged folder was repaired just before this, from its pointers.)
   */
  async function detachDanglingPointers(): Promise<void> {
    const pointers = await db.pages.filter((p) => p.bookmarkId !== undefined).toArray();
    for (const p of pointers) {
      if (p.bookmarkId !== undefined && !(await bookmarkResolves(api, p.bookmarkId))) {
        await detachBookmark(db, p.bookmarkId);
      }
    }
  }

  // ---- removal -----------------------------------------------------------------------------

  async function handleRemoved(id: string, parentId: string): Promise<void> {
    const taggedId = await getStoredTaggedFolderId(db);
    const shelfId = await getStoredShelfFolderId(db);
    if (id === taggedId) {
      await repairTaggedFolder(deps, id);
      return;
    }
    if (id === shelfId) {
      await repairShelfFolder(deps, id);
      return;
    }
    // A child of a folder that is already gone (the burst before the folder's own event, or a
    // sync delivering the children first): repair FIRST, so the pages that pointed into it are
    // re-created while their pointers still exist. Later events of the burst find it repaired.
    const lost = await taggedFolderIsLost(api, db);
    if (lost !== undefined) await repairTaggedFolder(deps, lost);
    await detachBookmark(db, id);

    // An adopted folder removed, or something removed inside an adopted scope that we cannot
    // enumerate any more (a folder): re-run adoption, which drops what is no longer there.
    const selection = await loadSelection(api, db);
    if (!isSelectionActive(selection)) return;
    const ctx = await loadScope(api, db);
    const parentInScope =
      selection.all ||
      selection.folderIds.includes(parentId) ||
      (await scopeOf(api, ctx, parentId)) === 'adopted';
    if (parentInScope) {
      scheduleAdoptRescan();
    }
  }

  // ---- events ------------------------------------------------------------------------------

  const accept = (): boolean => {
    if (!importing()) return true;
    stats.droppedDuringImport += 1;
    return false;
  };

  return {
    stats,
    idle,
    checkFolders,
    reconcile: async () => {
      enqueue('reconcile', reconcile);
      await idle();
    },
    onCreated(id) {
      if (accept()) enqueue(`c:${id}`, () => indexBookmark(id, 'created'));
    },
    onChanged(id, info) {
      if (accept()) enqueue(`ch:${id}`, () => indexBookmark(id, 'changed', info.title));
    },
    onMoved(id) {
      if (accept()) enqueue(`m:${id}`, () => indexBookmark(id, 'moved'));
    },
    onRemoved(id, info) {
      if (accept()) enqueue(`r:${id}`, () => handleRemoved(id, info.parentId));
    },
    onImportBegan() {
      importingSince = deps.now();
    },
    onImportEnded() {
      importingSince = undefined;
      enqueue('reconcile', reconcile);
    },
  };
}

/** Subscribes `sync` to every bookmark event of the port. Returns the unsubscribe function. */
export function subscribeBookmarkSync(api: ChromeApi, sync: BookmarkSync): () => void {
  const offs = [
    api.bookmarks.onCreated((id, node) => sync.onCreated(id, node)),
    api.bookmarks.onChanged((id, info) => sync.onChanged(id, info)),
    api.bookmarks.onMoved((id, info) => sync.onMoved(id, info)),
    api.bookmarks.onRemoved((id, info) => sync.onRemoved(id, info)),
    api.bookmarks.onImportBegan(() => sync.onImportBegan()),
    api.bookmarks.onImportEnded(() => sync.onImportEnded()),
  ];
  return () => {
    for (const off of offs) off();
  };
}
