import type { ChromeApi } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import type { PendingClose, TaggedDb } from '../db';
import { workCollapseOptions } from '../settings';
import { recordShelfLog, shelfLogId } from '../shelf/log';
import { tagPage } from '../tags';
import { normalisedKey, stripCredentials } from '../url-key';
import { recordArchivedPage } from './stash';

/**
 * Closes that outlived the wait: the page asked "Leave site?". Chrome says nothing on Cancel, so a
 * `removing` journal row simply waits. If the tab does close (the user picked Leave, or closed it
 * later) the page is recorded as stashed; if the tab moves to another page the row is dropped. The
 * bookmark was written before the close, so nothing can be lost either way.
 */

/** A group Shelf record already holds this bookmark: its one log entry covers the tab (no per-tab row). */
export async function coveredByGroup(db: TaggedDb, bookmarkId: string): Promise<boolean> {
  return (await db.stashedGroups.toArray()).some((g) =>
    g.shelf?.tabs.some((t) => t.bookmarkId === bookmarkId)
  );
}

export type HeldState = 'finished' | 'dropped' | 'waiting';

/** The site rules, read when a held close is finished: a site may have turned private since. */
export interface HeldRules {
  isPrivate?: (url: string) => boolean;
  /** Resolves once the rules are loaded. */
  ready?: () => Promise<unknown>;
}

/** Call under `STASH_LOCK`, for a `removing` row of the current browser session. */
export async function settleHeld(
  api: ChromeApi,
  db: TaggedDb,
  row: PendingClose,
  now: () => number,
  isPrivate?: HeldRules['isPrivate']
): Promise<HeldState> {
  const tab = await api.tabs.get(row.tabId).catch(() => undefined);
  if (tab) {
    const urls = [tab.url, tab.pendingUrl].filter((u): u is string => !!u);
    if (urls.some((u) => normalisedKey(u) === row.normalisedUrl)) return 'waiting';
    await db.pendingClose.delete(row.key);
    return 'dropped';
  }
  // Private now: the purge has run, so nothing new is written about it. The bookmark stays.
  if (isPrivate?.(row.url)) {
    await db.pendingClose.delete(row.key);
    return 'dropped';
  }
  const { bookmarkId } = row;
  if (bookmarkId === undefined) return 'waiting';
  if (row.reason === 'shelf' && !(await coveredByGroup(db, bookmarkId))) {
    await recordShelfLog(db, {
      id: shelfLogId(row.key, row.createdAt),
      sessionId: row.sessionId,
      url: row.url,
      title: row.title,
      bookmarkId,
      windowId: row.windowId ?? 0,
      index: row.index ?? 0,
      shelvedAt: now(),
    });
  }
  const url = stripCredentials(row.url);
  const page = { key: row.normalisedUrl, url, title: row.title, bookmarkId };
  const work = await workCollapseOptions(api);
  await recordArchivedPage(db, { ...page, at: now() }, work);
  if (row.heldTags?.length) await tagPage(db, page, row.heldTags, { now, work });
  if (row.groupStashId !== undefined) await addToGroup(db, row.groupStashId, page.key);
  await db.pendingClose
    .where('normalisedUrl')
    .equals(row.normalisedUrl)
    .and((r) => r.status === 'failed')
    .delete();
  await db.pendingClose.delete(row.key);
  return 'finished';
}

async function addToGroup(db: TaggedDb, id: string, pageKey: string): Promise<void> {
  const record = await db.stashedGroups.get(id);
  if (record && !record.pageKeys.includes(pageKey)) {
    await db.stashedGroups.put({ ...record, pageKeys: [...record.pageKeys, pageKey] });
  }
}

export interface HeldDeps extends HeldRules {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
}

/** Looks again at the held row of one tab, after it was removed or navigated. */
export async function followUpHeld(deps: HeldDeps, tabId: number): Promise<void> {
  const { api, db, locks, now } = deps;
  const key = `${await getOrCreateSessionId(api)}|${tabId}`;
  // Read before taking the lock: nearly every tab has no row. A row mid-close already exists.
  if (!(await db.pendingClose.get(key))) return;
  await deps.ready?.();
  await locks.request(STASH_LOCK, async () => {
    const row = await db.pendingClose.get(key);
    if (row?.removing) await settleHeld(api, db, row, now, deps.isPrivate);
  });
}

/** Register synchronously at worker start: these events are what wake a sleeping worker. */
export function registerHeldCloses(deps: HeldDeps): void {
  const follow = (tabId: number) =>
    void followUpHeld(deps, tabId).catch((e) =>
      console.error('[tagged] could not finish a held close', e)
    );
  deps.api.tabs.onRemoved((tabId) => follow(tabId));
  deps.api.tabs.onUpdated((tabId, info) => {
    if (info.url !== undefined) follow(tabId);
  });
}
