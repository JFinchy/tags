import type { RecogniseOptions } from '@tag-manager/url';
import {
  type BookmarkNode,
  type ChromeApi,
  TAB_GROUP_ID_NONE,
  type Tab,
} from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import type { PageMeta, PendingClose, TaggedDb } from '../db';
import { recordSplitClose } from '../layouts/pairs';
import { beforeClose } from '../search/capture';
import { workCollapseOptions } from '../settings';
import { tagPage } from '../tags';
import { matchKeyOf, normalisedKey, pageIdentityKeys, stripCredentials } from '../url-key';
import { type CloseGuards, closeIfUnchanged } from './close';
import { ensureTaggedFolder } from './folder';
import { ASKING_REASON } from './remove';

/**
 * Stash = bookmark first, close second (reset proposal §7.16 rule 1).
 *
 * For each tab, under a per-db lock:
 *   1. write a `pendingClose` journal row (keyed by session id + tab id, see db.ts);
 *   2. `bookmarks.create` (or reuse the bookmark already stashed for that URL), record its id;
 *   3. verify it with `bookmarks.get`;
 *   4. re-read the tab, and only if it is still on that page `tabs.remove` it and delete the row.
 * A tab is never closed unless steps 2 and 3 succeeded. Anything that fails leaves the tab open
 * and the row behind for `replayJournal`.
 *
 * Decisions (see also the M0b-2 report):
 *  - Duplicates: two tabs with the same normalised URL get one journal row each and share ONE
 *    bookmark (§7.16 rule 7: same key = one record). The second reports `alreadySaved`.
 *  - Only http(s) tabs are stashed. `chrome://`, `about:`, `file:`, extension pages and tabs
 *    with no URL are left open and counted as `skippedUnsupported`.
 *  - Concurrent calls are serialised across every extension context by a `LockManager`. A tab
 *    the first call already closed counts as `alreadyClosed` in the second.
 *  - A tab that navigated or was pinned between the bookmark and the close is left open
 *    (failed, reason `navigated`).
 *  - A page asking "Leave site?" is waited for only briefly (`removeTab`): it counts as failed and
 *    `asking`, its row stays marked `removing`, and `held.ts` finishes it if the tab does close.
 */

export interface StashOptions {
  /** Injected clock; recorded on journal rows. */
  now: () => number;
  /** Cross-context lock (Web Locks in the extension). */
  locks: LockManager;
  /** Tabs whose URL is private are left open. Sites rules arrive later; default: none. */
  isPrivate?: (url: string) => boolean;
  /**
   * Tags a site rule applies automatically to a page it stashes (§7.10 default tags). Failures are
   * ignored: the page is already safely bookmarked.
   */
  /**
   * Tags to apply to the stashed page (a site rule's defaults plus §7.17 auto-tags). Gets the
   * tab title too, so a custom ticket key in the title is tagged. May be async (settings read).
   */
  defaultTagsFor?: (url: string, title?: string) => Promise<readonly string[]>;
  /** Leave pinned tabs open (set when stashing a whole window). */
  skipPinned?: boolean;
  /** Leave a tab open that plays sound at the moment it would close. */
  requireSilent?: boolean;
  /** Tabs belonging to these group ids (e.g. `shared: true` Chrome groups) are left open. */
  skipGroupIds?: ReadonlySet<number>;
}

export interface StashFailure {
  url: string;
  reason: string;
}

export interface StashedPage {
  key: string;
  url: string;
  title: string;
  bookmarkId: string;
  /** The bookmark was there already: undoing this must not remove it. */
  reused?: true;
}

export interface StashResult {
  /** Tabs bookmarked, verified and closed. */
  stashed: number;
  /** Of `stashed`: tabs whose page already had a bookmark in the Tagged folder (no new one made). */
  alreadySaved: number;
  skippedPinned: number;
  /** Tabs left open because they belong to a shared Chrome tab group (§7.11). */
  skippedShared?: number;
  leftPrivate: number;
  /** Not http(s), or no URL. */
  skippedUnsupported: number;
  /** The tab was already gone when its turn came (closed by the user or an earlier call). */
  alreadyClosed: number;
  /** The tab was left open because something failed. */
  failed: number;
  /** Of `failed`: tabs whose page is asking before it closes. */
  asking?: number;
  failures: StashFailure[];
  /** Metadata for each tab that was bookmarked and closed in this call. */
  stashedPages?: StashedPage[];
}

export function isStashableUrl(url: string | undefined): url is string {
  return url !== undefined && /^https?:\/\//i.test(url);
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function markFailed(db: TaggedDb, key: string, error: string, now: () => number) {
  try {
    await db.pendingClose.update(key, { status: 'failed', error, updatedAt: now() });
  } catch {
    // The row stays 'pending'; replay will still not close anything for it.
  }
}

export function stashTabs(
  api: ChromeApi,
  db: TaggedDb,
  tabs: Tab[],
  options: StashOptions
): Promise<StashResult> {
  return options.locks.request(STASH_LOCK, () => stashLocked(api, db, tabs, options));
}

/** Stashes every tab in a window except pinned ones and tabs in shared groups (§7.11). */
export async function stashWindow(
  api: ChromeApi,
  db: TaggedDb,
  windowId: number,
  options: Omit<StashOptions, 'skipPinned' | 'skipGroupIds'>
): Promise<StashResult> {
  const [tabs, groups] = await Promise.all([
    api.tabs.query({ windowId }),
    api.tabGroups.query({ windowId }),
  ]);
  const sharedGroupIds = new Set(groups.filter((g) => g.shared === true).map((g) => g.id));
  return stashTabs(api, db, tabs, {
    ...options,
    skipPinned: true,
    ...(sharedGroupIds.size > 0 ? { skipGroupIds: sharedGroupIds } : {}),
  });
}

export interface FolderState {
  id: string;
  byUrl: Map<string, BookmarkNode>;
}

export type Outcome =
  | { kind: 'stashed'; reused: boolean; page: StashedPage }
  | { kind: 'alreadyClosed' }
  /** `fatal`: the failure is not about this tab (folder, journal, bookmark service), so a batch should stop. */
  /** `asking`: the page holds the close behind "Leave site?"; it may still close later. */
  | { kind: 'failed'; error: string; fatal?: boolean; asking?: boolean };

/**
 * How `stashOne` differs between a user stash and the Shelf sweep. The pipeline (journal row,
 * bookmark, verify, re-read, close) is the same code: Shelf never gets a second close path.
 */
export interface StashMode {
  reason: 'stash' | 'shelf' | 'snooze';
  guards: (tab: Tab) => CloseGuards;
  /**
   * An asynchronous last look just before the close, for what `guards` (a pure function of the
   * re-read tab) cannot see, such as whether the tab's group has become shared. `false` leaves
   * the tab open, like a tab that navigated.
   */
  canClose?: (tab: Tab) => Promise<boolean>;
  /**
   * The tags to give the page. Noted on the journal row before the close and applied before the
   * row goes, so a worker that dies in between loses neither.
   */
  tagsFor?: StashOptions['defaultTagsFor'];
  /** Which folder the bookmark goes in. */
  ensureFolder: (api: ChromeApi, db: TaggedDb) => Promise<string>;
  /**
   * Called after the tab closed, BEFORE the journal row is deleted. If it throws the row is kept,
   * so replay finishes the bookkeeping (Shelf's undo-log entry) later.
   */
  onClosed?: (info: { row: PendingClose; bookmarkId: string; tab: Tab }) => Promise<void>;
}

export const STASH_MODE: StashMode = {
  reason: 'stash',
  guards: (tab) => ({ allowPinned: tab.pinned }),
  ensureFolder: ensureTaggedFolder,
};

type GroupCheckResult = 'allowed' | 'shared' | { failed: string };

async function checkTabGroupShared(
  api: ChromeApi,
  tab: Tab,
  skipGroupIds: ReadonlySet<number> | undefined,
  sharedCache: Map<number, boolean>
): Promise<GroupCheckResult> {
  if (tab.groupId === undefined || tab.groupId === TAB_GROUP_ID_NONE) return 'allowed';
  if (skipGroupIds?.has(tab.groupId)) return 'shared';
  const cached = sharedCache.get(tab.groupId);
  if (cached !== undefined) return cached ? 'shared' : 'allowed';
  try {
    const group = await api.tabGroups.get(tab.groupId);
    const shared = group.shared === true;
    sharedCache.set(tab.groupId, shared);
    return shared ? 'shared' : 'allowed';
  } catch (e) {
    return { failed: `could not verify tab group: ${message(e)}` };
  }
}

export async function loadFolderState(
  api: ChromeApi,
  db: TaggedDb,
  ensure: StashMode['ensureFolder'] = ensureTaggedFolder
): Promise<FolderState> {
  const id = await ensure(api, db);
  const byUrl = new Map<string, BookmarkNode>();
  for (const node of await api.bookmarks.getChildren(id)) {
    if (node.url !== undefined && !byUrl.has(normalisedKey(node.url))) {
      byUrl.set(normalisedKey(node.url), node);
    }
  }
  return { id, byUrl };
}

function recordOutcome(result: StashResult, outcome: Outcome, url: string): void {
  if (outcome.kind === 'stashed') {
    result.stashed += 1;
    if (outcome.reused) result.alreadySaved += 1;
    result.stashedPages?.push(outcome.page);
  } else if (outcome.kind === 'alreadyClosed') {
    result.alreadyClosed += 1;
  } else {
    result.failed += 1;
    if (outcome.asking) result.asking = (result.asking ?? 0) + 1;
    result.failures.push({ url, reason: outcome.error });
  }
}

/** `stashTabs` for a caller that already holds `STASH_LOCK`. */
export async function stashLocked(
  api: ChromeApi,
  db: TaggedDb,
  tabs: Tab[],
  options: StashOptions
): Promise<StashResult> {
  const result: StashResult = {
    stashed: 0,
    alreadySaved: 0,
    skippedPinned: 0,
    skippedShared: 0,
    leftPrivate: 0,
    skippedUnsupported: 0,
    alreadyClosed: 0,
    failed: 0,
    failures: [],
    stashedPages: [],
  };

  // Shared per-call state, loaded on first use. A rejection is memoised: later tabs fail fast.
  let session: Promise<string> | undefined;
  let folder: Promise<FolderState> | undefined;
  const sharedCache = new Map<number, boolean>();
  const getSession = () => {
    session ??= getOrCreateSessionId(api);
    return session;
  };
  const getFolder = () => {
    folder ??= loadFolderState(api, db);
    return folder;
  };
  const mode: StashMode = {
    ...STASH_MODE,
    tagsFor: options.defaultTagsFor,
    ...(options.requireSilent
      ? { guards: (tab) => ({ ...STASH_MODE.guards(tab), requireSilent: true }) }
      : {}),
  };

  for (const snapshot of tabs) {
    // Re-read the tab: it may be gone, or may have navigated since the caller looked.
    let tab: Tab;
    try {
      tab = await api.tabs.get(snapshot.id);
    } catch {
      result.alreadyClosed += 1;
      continue;
    }
    const groupCheck = await checkTabGroupShared(api, tab, options.skipGroupIds, sharedCache);
    if (groupCheck === 'shared') {
      result.skippedShared = (result.skippedShared ?? 0) + 1;
      continue;
    }
    if (typeof groupCheck === 'object') {
      result.failed += 1;
      result.failures.push({ url: tab.url ?? '', reason: groupCheck.failed });
      continue;
    }
    if (tab.incognito === true) {
      result.leftPrivate += 1;
      continue;
    }
    if (options.skipPinned && tab.pinned) {
      result.skippedPinned += 1;
      continue;
    }
    const url = tab.url;
    if (!isStashableUrl(url)) {
      result.skippedUnsupported += 1;
      continue;
    }
    if (options.isPrivate?.(url)) {
      result.leftPrivate += 1;
      continue;
    }

    const { now } = options;
    const outcome = await stashOne(api, db, tab, url, now, getSession, getFolder, mode);
    recordOutcome(result, outcome, url);
  }
  return result;
}

/** Saves (or updates) the local page record for a page that was just bookmarked and closed. */
export async function recordArchivedPage(
  db: TaggedDb,
  page: { key: string; url: string; title: string; bookmarkId: string; at: number },
  work?: RecogniseOptions
): Promise<void> {
  await db.transaction('rw', db.pages, async () => {
    const cleanUrl = stripCredentials(page.url);
    const matchKey = matchKeyOf(cleanUrl, work);
    let existing = await db.pages.get(page.key);
    if (!existing && matchKey !== undefined) {
      existing = await db.pages.where('matchKey').equals(matchKey).first();
    }
    if (!existing && work !== undefined) {
      for (const altKey of pageIdentityKeys(cleanUrl, work)) {
        if (altKey === page.key) continue;
        existing = await db.pages.get(altKey);
        if (existing) break;
      }
    }
    // A page Tagged now bookmarks in its own folder is no longer merely "adopted" from the user's
    // bookmarks: the Tagged copy is the one Tagged owns, so the adopted marker goes.
    const { source: _adopted, ...owned } = existing ?? ({} as PageMeta);
    const next: PageMeta = existing
      ? {
          ...(owned as PageMeta),
          title: page.title,
          bookmarkId: page.bookmarkId,
          updatedAt: page.at,
          ...(matchKey !== undefined && existing.matchKey === undefined ? { matchKey } : {}),
        }
      : {
          key: page.key,
          url: page.url,
          title: page.title,
          tagIds: [],
          bookmarkId: page.bookmarkId,
          createdAt: page.at,
          updatedAt: page.at,
          retrievals: 0,
          ...(matchKey !== undefined ? { matchKey } : {}),
        };
    await db.pages.put(next);
  });
}

/** A tab whose journal row and verified bookmark exist, waiting for the close. */
export interface PreparedStash {
  tab: Tab;
  url: string;
  title: string;
  normalisedUrl: string;
  key: string;
  bookmark: BookmarkNode;
  reused: boolean;
  row: PendingClose;
  folder: FolderState;
  mode: StashMode;
  now: () => number;
}

/**
 * Steps 1 to 3 of the stash pipeline: the journal row, the bookmark and its verification. Nothing
 * is closed. A caller that must decide about SEVERAL tabs together (a Shelf group, §7.11) prepares
 * them all, re-reads them all, and only then calls `finishStash` on each.
 */
export async function prepareStash(
  api: ChromeApi,
  db: TaggedDb,
  tab: Tab,
  url: string,
  now: () => number,
  getSession: () => Promise<string>,
  getFolder: () => Promise<FolderState>,
  mode: StashMode = STASH_MODE
): Promise<{ kind: 'prepared'; prepared: PreparedStash } | Extract<Outcome, { kind: 'failed' }>> {
  const normalisedUrl = normalisedKey(url);
  // A `user:pass@` never reaches the bookmark (which syncs) or the journal. The key drops it too,
  // so the open tab still matches.
  const cleanUrl = stripCredentials(url);
  const title = tab.title?.trim() || cleanUrl;
  const fail = (error: string, fatal = false) =>
    ({ kind: 'failed', error, fatal }) as Extract<Outcome, { kind: 'failed' }>;
  let key: string;
  let folder: FolderState;
  let row: PendingClose;

  // Meaning search's text excerpt, while the tab is still open (never fails or blocks for long).
  await beforeClose(db, tab, url, mode.reason);

  // 1. Journal row first. If this can't be written, nothing is touched.
  try {
    const sessionId = await getSession();
    folder = await getFolder();
    key = `${sessionId}|${tab.id}`;
    row = {
      key,
      sessionId,
      tabId: tab.id,
      normalisedUrl,
      url: cleanUrl,
      title,
      reason: mode.reason,
      ...(mode.reason === 'shelf' ? { windowId: tab.windowId, index: tab.index } : {}),
      status: 'pending',
      createdAt: now(),
      updatedAt: now(),
    };
    // A dialog for this tab may still be open from an earlier try: its mark, and what the page is
    // to be given if the tab closes, survive a new one.
    const earlier = await db.pendingClose.get(key);
    if (earlier?.removing && earlier.normalisedUrl === normalisedUrl) {
      const { heldTags, groupStashId } = earlier;
      row.removing = true;
      if (heldTags) row.heldTags = heldTags;
      if (groupStashId !== undefined) row.groupStashId = groupStashId;
    }
    await db.pendingClose.put(row);
  } catch (e) {
    return fail(`could not prepare the stash: ${message(e)}`, true);
  }

  // 2. Bookmark: reuse the one already stashed for this URL, else create.
  let bookmark = folder.byUrl.get(normalisedUrl);
  const reused = bookmark !== undefined;
  try {
    if (!bookmark) {
      bookmark = await api.bookmarks.create({ parentId: folder.id, title, url: cleanUrl });
      folder.byUrl.set(normalisedUrl, bookmark);
    }
  } catch (e) {
    const error = `bookmark create failed: ${message(e)}`;
    await markFailed(db, key, error, now);
    return fail(error, true);
  }

  try {
    await db.pendingClose.update(key, {
      status: 'bookmarked',
      bookmarkId: bookmark.id,
      updatedAt: now(),
    });
  } catch (e) {
    // Bookmark exists but the id isn't recorded: don't close. Replay adopts it by URL.
    return fail(`could not record the bookmark id: ${message(e)}`, true);
  }

  // 3. Verify that the bookmark really resolves, and is for this page.
  try {
    const confirmed = await api.bookmarks.get(bookmark.id);
    if (confirmed.url === undefined || normalisedKey(confirmed.url) !== normalisedUrl) {
      throw new Error('bookmark does not match the tab');
    }
  } catch (e) {
    const error = `bookmark verify failed: ${message(e)}`;
    await markFailed(db, key, error, now);
    folder.byUrl.delete(normalisedUrl);
    return fail(error);
  }
  return {
    kind: 'prepared',
    prepared: {
      tab,
      url: cleanUrl,
      title,
      normalisedUrl,
      key,
      bookmark,
      reused,
      row,
      folder,
      mode,
      now,
    },
  };
}

/** Drops the journal row of a prepared tab that is not going to be closed (the bookmark stays). */
export async function abandonStash(db: TaggedDb, prepared: PreparedStash): Promise<void> {
  try {
    // A row for a page that is still asking is the only trace of that close: it stays.
    if ((await db.pendingClose.get(prepared.key))?.removing) return;
    await db.pendingClose.delete(prepared.key);
  } catch {
    // The row stays; replay never closes a tab it cannot prove, so this is only noise.
  }
}

/** Step 4: close the tab if it is still on the bookmarked page, then the bookkeeping. */
export async function finishStash(
  api: ChromeApi,
  db: TaggedDb,
  p: PreparedStash
): Promise<Outcome> {
  const { tab, url: cleanUrl, title, normalisedUrl, key, bookmark, reused, row, mode, now } = p;
  const fail = (error: string): Outcome => ({ kind: 'failed', error });
  // Closing one pane ends the split: note the pair first (never stops the stash).
  await recordSplitClose(api, db, tab, normalisedUrl, row.sessionId, now());
  // 4. Close if the tab is still on that page. A failed close keeps the row for replay.
  if (mode.canClose && !(await mode.canClose(tab).catch(() => false))) return fail('navigated');
  const own = await Promise.resolve(mode.tagsFor?.(cleanUrl, title)).catch(() => undefined);
  const tags = [...new Set([...(row.heldTags ?? []), ...(own ?? [])])];
  // Marked first: a worker that dies while the page is asking must not have replay try again.
  try {
    const held = tags.length > 0 ? { heldTags: tags } : {};
    await db.pendingClose.update(key, { removing: true, ...held, updatedAt: now() });
  } catch (e) {
    return fail(`could not record the close: ${message(e)}`);
  }
  const closed = await closeIfUnchanged(api, tab.id, normalisedUrl, mode.guards(tab));
  if (closed === 'asking') {
    try {
      await db.pendingClose.update(key, { error: ASKING_REASON, updatedAt: now() });
    } catch {
      // ignore: the row is already marked
    }
    return { kind: 'failed', error: ASKING_REASON, asking: true };
  }
  if (typeof closed === 'object') {
    const error = `tab close failed: ${closed.error}`;
    try {
      // A mark carried from an earlier try stays: this try says nothing about that close.
      const removing = row.removing === true;
      await db.pendingClose.update(key, { error, removing, updatedAt: now() });
    } catch {
      // ignore: the row is still there
    }
    return fail(error);
  }
  try {
    if (closed === 'closed' && mode.onClosed) {
      // Throws leave the row for replay (see StashMode.onClosed).
      await mode.onClosed({ row, bookmarkId: bookmark.id, tab });
    }
    if (closed === 'closed') {
      // The page record comes BEFORE the journal row goes: a worker that dies in between leaves
      // the row, and replay writes the record. Both writes are safe to repeat.
      const work = await workCollapseOptions(api);
      await recordArchivedPage(
        db,
        {
          key: normalisedUrl,
          url: cleanUrl,
          title,
          bookmarkId: bookmark.id,
          at: now(),
        },
        work
      );
      // A failure to tag is not fatal: the page is stashed and findable.
      if (tags.length > 0) {
        const page = { url: cleanUrl, title };
        await tagPage(db, page, tags, { now, work }).catch(() => undefined);
      }
      // The page is safely bookmarked now: earlier failed attempts for it are resolved.
      await db.pendingClose
        .where('normalisedUrl')
        .equals(normalisedUrl)
        .and((r) => r.status === 'failed')
        .delete();
    }
    await db.pendingClose.delete(key);
  } catch {
    // The bookmark exists; replay will find the row and finish it.
  }
  if (closed === 'gone') return { kind: 'alreadyClosed' };
  if (closed === 'changed') return fail('navigated');
  return {
    kind: 'stashed',
    reused,
    page: {
      key: normalisedUrl,
      url: cleanUrl,
      title,
      bookmarkId: bookmark.id,
      ...(reused ? { reused } : {}),
    },
  };
}

export async function stashOne(
  api: ChromeApi,
  db: TaggedDb,
  tab: Tab,
  url: string,
  now: () => number,
  getSession: () => Promise<string>,
  getFolder: () => Promise<FolderState>,
  mode: StashMode = STASH_MODE
): Promise<Outcome> {
  const prepared = await prepareStash(api, db, tab, url, now, getSession, getFolder, mode);
  if (prepared.kind === 'failed') return prepared;
  return finishStash(api, db, prepared.prepared);
}
