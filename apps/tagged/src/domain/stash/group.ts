import type { RecogniseOptions } from '@tag-manager/url';
import type { ChromeApi, TabGroup } from '../../platform/chrome-api';
import { STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import type { PageMeta, StashedGroup, TagColor, TaggedDb } from '../db';
import { resplit } from '../layouts/pairs';
import { workCollapseOptions } from '../settings';
import { MAX_TAG_NAME_LENGTH, normaliseTagName, tagPage } from '../tags';
import { normalisedKey } from '../url-key';
import { ownGroups } from '../workspaces/links';
import {
  isStashableUrl,
  recordArchivedPage,
  type StashOptions,
  type StashResult,
  stashLocked,
} from './stash';

export type StashGroupResult =
  | { status: 'not-found'; groupId: number }
  | { status: 'skipped-shared'; groupId: number; title: string; color: TagColor }
  | { status: 'empty'; groupId: number; title: string; color: TagColor; stash: StashResult }
  | { status: 'stashed'; group: StashedGroup; stash: StashResult; tagName?: string };

export type RestoreGroupResult =
  | { status: 'not-found'; id: string }
  | { status: 'no-valid-pages'; id: string; title: string }
  | {
      status: 'restored';
      groupId: number;
      title: string;
      color: TagColor;
      tabIds: number[];
      restoredCount: number;
      /** Pages of the group that are no longer saved, so could not be opened. */
      missing: number;
    };

function isHttpUrl(url: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

/**
 * Stashes every http(s) tab in a Chrome tab group via `stashTabs` (bookmark-before-close),
 * tags each stashed page with the normalised group title (matching group colour when new), and
 * records a `StashedGroup` row when at least one tab was stashed. Shared groups are never closed.
 */
export function stashGroup(
  api: ChromeApi,
  db: TaggedDb,
  groupId: number,
  options: Omit<StashOptions, 'skipPinned' | 'skipGroupIds'>
): Promise<StashGroupResult> {
  // One lock from the pending record to the finished one: a replay or a held close that ran in
  // between would delete the record, or be overwritten by it.
  return options.locks.request(STASH_LOCK, () => stashGroupLocked(api, db, groupId, options));
}

async function stashGroupLocked(
  api: ChromeApi,
  db: TaggedDb,
  groupId: number,
  options: Omit<StashOptions, 'skipPinned' | 'skipGroupIds'>
): Promise<StashGroupResult> {
  let group: TabGroup;
  try {
    group = await api.tabGroups.get(groupId);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/no group with id/i.test(msg)) {
      return { status: 'not-found', groupId };
    }
    throw error;
  }
  const title = group.title ?? '';
  if (group.shared === true) {
    return { status: 'skipped-shared', groupId, title, color: group.color };
  }

  const windowTabs = await api.tabs.query({ windowId: group.windowId });
  const groupTabs = windowTabs.filter((t) => t.groupId === groupId);
  const tagName = normaliseTagName(normaliseTagName(title).slice(0, MAX_TAG_NAME_LENGTH));
  const sessionId = await getOrCreateSessionId(api);
  const intended = groupTabs.flatMap((t) =>
    t.incognito !== true && isStashableUrl(t.url) && !options.isPrivate?.(t.url)
      ? [{ tabId: t.id, key: normalisedKey(t.url) }]
      : []
  );
  const record: StashedGroup = {
    id: crypto.randomUUID(),
    title,
    color: group.color,
    pageKeys: [...new Set(intended.map((t) => t.key))],
    stashedAt: options.now(),
  };
  // The record comes BEFORE the closes: if it cannot be written nothing is closed, and a worker
  // that dies later leaves it for `finishStashedGroups`.
  if (intended.length > 0) {
    await db.stashedGroups.put({
      ...record,
      pending: { sessionId, tabs: intended, ...(tagName ? { tagName } : {}) },
    });
  }

  const stash = await stashLocked(api, db, groupTabs, options);
  const stashedPages = stash.stashedPages ?? [];
  if (stash.asking) {
    // With nothing closed this record goes: a group an earlier try noted is then the one to keep.
    const kept = stashedPages.length > 0;
    await markHeld(db, sessionId, groupTabs, { id: record.id, kept, tagName });
  }
  if (stashedPages.length === 0) {
    await db.stashedGroups.delete(record.id);
    return { status: 'empty', groupId, title, color: group.color, stash };
  }

  const work = await workCollapseOptions(api);
  record.pageKeys = [...new Set(stashedPages.map((p) => p.key))];
  for (const page of stashedPages) {
    await keepInGroup(db, page, tagName, group.color, options.now, work);
  }
  await db.stashedGroups.put(record);
  return {
    status: 'stashed',
    group: record,
    stash,
    ...(tagName ? { tagName } : {}),
  };
}

/** The group's tag on one of its pages; an untitled group just makes sure the page has a record. */
async function keepInGroup(
  db: TaggedDb,
  page: { key: string; url: string; title: string; bookmarkId?: string },
  tagName: string | undefined,
  color: TagColor,
  now: () => number,
  work?: RecogniseOptions
): Promise<void> {
  const { url, title, bookmarkId } = page;
  if (tagName) {
    await tagPage(db, { url, title, bookmarkId }, [tagName], { now, initialColor: color, work });
  } else if (bookmarkId !== undefined && !(await db.pages.get(page.key))) {
    await recordArchivedPage(db, { key: page.key, url, title, bookmarkId, at: now() }, work);
  }
}

/** Tabs still asking "Leave site?" join the group and get its tag if they do close (`held.ts`). */
async function markHeld(
  db: TaggedDb,
  sessionId: string,
  tabs: readonly { id: number }[],
  group: { id: string; kept: boolean; tagName: string | undefined }
): Promise<void> {
  for (const tab of tabs) {
    const row = await db.pendingClose.get(`${sessionId}|${tab.id}`);
    if (!row?.removing) continue;
    const { tagName } = group;
    const heldTags = [...new Set([...(row.heldTags ?? []), ...(tagName ? [tagName] : [])])];
    const groupStashId = group.kept ? group.id : (row.groupStashId ?? group.id);
    await db.pendingClose.update(row.key, { groupStashId, heldTags });
  }
}

/**
 * Worker start, after the close journal was replayed: group records left `pending` by a worker
 * that died mid-stash. A page stays in the group only if it was saved and its tab is gone (tab ids
 * from an earlier session say nothing, so there a saved page stays). Call under `STASH_LOCK`.
 */
export async function finishStashedGroups(
  api: ChromeApi,
  db: TaggedDb,
  now: () => number
): Promise<void> {
  const groups = (await db.stashedGroups.toArray()).filter((g) => g.pending);
  if (groups.length === 0) return;
  const sessionId = await getOrCreateSessionId(api);
  for (const { pending, ...record } of groups) {
    if (!pending) continue;
    const open = new Set<string>();
    if (pending.sessionId === sessionId) {
      for (const t of pending.tabs) {
        if (await api.tabs.get(t.tabId).catch(() => undefined)) open.add(t.key);
      }
    }
    const pages = (await db.pages.bulkGet(record.pageKeys)).filter(
      (p): p is PageMeta => !!p && !open.has(p.key)
    );
    if (pages.length === 0) {
      await db.stashedGroups.delete(record.id);
      continue;
    }
    for (const page of pages) await keepInGroup(db, page, pending.tagName, record.color, now);
    await db.stashedGroups.put({ ...record, pageKeys: pages.map((p) => p.key) });
  }
}

/** An unshared, non-private group with the saved title and colour that holds some of the pages. */
async function openGroupLike(
  api: ChromeApi,
  record: { title: string; color: TabGroup['color'] },
  pages: readonly PageMeta[],
  windowId: number | undefined
) {
  const wanted = new Set(pages.map((p) => p.key));
  const groups = (await ownGroups(api))
    .filter((g) => (g.title ?? '') === record.title && g.color === record.color)
    // The intended window first.
    .sort((a, b) => Number(b.windowId === windowId) - Number(a.windowId === windowId));
  for (const group of groups) {
    const keys = new Set(
      (await api.tabs.query({ windowId: group.windowId }))
        .filter((t) => t.groupId === group.id)
        .flatMap((t) => [t.url, t.pendingUrl].flatMap((u) => (u ? [normalisedKey(u)] : [])))
    );
    if ([...wanted].some((k) => keys.has(k))) return { group, keys };
  }
  return undefined;
}

/** Opening a stashed group is a retrieval of its pages, whether or not tabs had to be made. */
async function countRetrieval(
  db: TaggedDb,
  pages: PageMeta[],
  isPrivate: (url: string) => boolean
): Promise<void> {
  const keys = pages.filter((p) => !isPrivate(p.url)).map((p) => p.key);
  await db.transaction('rw', db.pages, async () => {
    for (const key of keys) {
      const current = await db.pages.get(key);
      if (current) await db.pages.update(key, { retrievals: current.retrievals + 1 });
    }
  });
}

/**
 * Reopens a previously stashed tab group in the focused window (or `options.windowId`), groups
 * the new tabs with the saved title and colour, and increments `retrievals` in Dexie.
 * Strictly ignores non-http(s) URLs. Restoring is an explicit action, so pages of a site that has
 * become private are still opened, but they are not counted as retrievals (§7.16 rule 5).
 */
export async function restoreStashedGroup(
  api: ChromeApi,
  db: TaggedDb,
  stashedGroupId: string,
  options: { windowId?: number; isPrivate: (url: string) => boolean }
): Promise<RestoreGroupResult> {
  const record = await db.stashedGroups.get(stashedGroupId);
  if (!record) return { status: 'not-found', id: stashedGroupId };

  const uniquePageKeys = [...new Set(record.pageKeys)];
  const pages = await db.pages.bulkGet(uniquePageKeys);
  const resolved: PageMeta[] = [];
  const seenResolvedKeys = new Set<string>();
  for (const page of pages) {
    if (page && isHttpUrl(page.url) && !seenResolvedKeys.has(page.key)) {
      seenResolvedKeys.add(page.key);
      resolved.push(page);
    }
  }
  if (resolved.length === 0) {
    return { status: 'no-valid-pages', id: stashedGroupId, title: record.title };
  }

  const missingPages = pages.filter((p) => !p).length;

  let targetWindowId = options.windowId;
  if (targetWindowId === undefined) {
    const [active] = await api.tabs.query({ active: true, lastFocusedWindow: true });
    targetWindowId = active?.windowId;
  }

  // The group may be open already (restored twice, or by Chrome): join it, never make a twin.
  const existing = await openGroupLike(api, record, resolved, targetWindowId);
  if (existing) {
    const missing = resolved.filter((p) => !existing.keys.has(p.key));
    const added: number[] = [];
    for (const page of missing) {
      added.push(
        (await api.tabs.create({ url: page.url, active: false, windowId: existing.group.windowId }))
          .id
      );
    }
    if (added.length > 0) await api.tabs.group({ tabIds: added, groupId: existing.group.id });
    await resplit(api, db, added);
    await api.windows.update(existing.group.windowId, { focused: true });
    await countRetrieval(db, resolved, options.isPrivate);
    return {
      status: 'restored',
      groupId: existing.group.id,
      title: existing.group.title ?? '',
      color: existing.group.color,
      tabIds: added,
      restoredCount: added.length,
      missing: missingPages,
    };
  }

  const tabIds: number[] = [];
  const rollbackCreated = async () => {
    for (const id of tabIds) {
      await api.tabs.remove(id).catch(() => undefined);
    }
  };

  let updated: TabGroup;
  try {
    for (let idx = 0; idx < resolved.length; idx += 1) {
      const page = resolved[idx] as PageMeta;
      const tab = await api.tabs.create({
        url: page.url,
        active: idx === 0,
        ...(targetWindowId !== undefined ? { windowId: targetWindowId } : {}),
      });
      targetWindowId ??= tab.windowId;
      tabIds.push(tab.id);
    }

    // Pin the new group to the window the tabs were opened in: with no `createProperties` Chrome
    // creates it in the focused window, which moves the tabs when that is a different window.
    const newGroupId = await api.tabs.group({
      tabIds,
      ...(targetWindowId !== undefined ? { createProperties: { windowId: targetWindowId } } : {}),
    });
    updated = await api.tabGroups.update(newGroupId, {
      title: record.title,
      color: record.color,
    });
  } catch (error) {
    await rollbackCreated();
    throw error;
  }

  await resplit(api, db, tabIds);
  await countRetrieval(db, resolved, options.isPrivate);

  return {
    status: 'restored',
    groupId: updated.id,
    title: updated.title ?? '',
    color: updated.color,
    tabIds,
    restoredCount: tabIds.length,
    missing: missingPages,
  };
}
