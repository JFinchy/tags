import type { ChromeApi, Tab } from '../../platform/chrome-api';
import type { ShelfLogEntry, StashedGroup, TagColor, TaggedDb } from '../db';
import { readEffectiveShelfSettings } from '../performance/shelf-scale';
import { type ShelfSettings, workCollapseOptions } from '../settings';
import type { SiteLookup } from '../sites/registry';
import { isSamePage } from '../stash/close';
import { ensureShelfSubfolder, groupFolderTitle } from '../stash/folder';
import {
  abandonStash,
  type FolderState,
  finishStash,
  loadFolderState,
  type PreparedStash,
  prepareStash,
  type StashMode,
} from '../stash/stash';
import { readProtection } from '../suspend';
import { normalisedKey } from '../url-key';
import { type GroupMember, groupDecision } from './decide';
import { isTaggedUrl, siteContext } from './evaluate';

/**
 * Shelving a tab group as ONE unit (§7.11, `shelf.groups: 'unit'`).
 *
 * The sweep decides per group (`groupDecision`); this module carries the decision out without
 * ever splitting a group it did not have to:
 *   1. read the group and every member again, and decide again with fresh settings;
 *   2. prepare every tab (journal row, bookmark in the dated subfolder, verification), closing none;
 *   3. read EVERY tab again; if any is no longer fair game (navigated, activated, pinned, started
 *      playing, left the group, the group became shared) nothing is closed this sweep;
 *   4. write the group's stash row and its single Shelf log entry, THEN close the tabs one by one
 *      (each re-read by `closeIfUnchanged` as always). The first tab that will not close stops
 *      the rest; the record is trimmed to what closed. Tabs already closed stay closed: their
 *      bookmarks are verified, and the record written before the close makes them undoable.
 * The close path is `finishStash`, the only way Tagged closes a tab for a stash.
 */

export interface GroupShelfDeps {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
  sessionId: string;
  mru: {
    activations(): Promise<ReadonlyMap<number, number>>;
    kept?(): Promise<ReadonlySet<number>>;
  };
  firstSeen: ReadonlyMap<number, number>;
  sites: SiteLookup;
  /** Settings as the sweep started, to notice a change mid-sweep. */
  settings: ShelfSettings;
}

export type GroupShelfOutcome =
  | { status: 'shelved'; closed: number; of: number; groupStashId: string }
  | { status: 'left-open'; reason: string }
  | { status: 'failed'; error: string; fatal?: boolean };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Meta rows `shelfGroupTrim|<stashId>`: a post-close trim that failed and is redone at replay. */
export const GROUP_TRIM_PREFIX = 'shelfGroupTrim|';

/** Keeps only the tabs whose bookmarks are in `kept` in the group's record and its log entry. */
export async function applyGroupTrim(
  db: TaggedDb,
  stashId: string,
  kept: readonly string[]
): Promise<void> {
  const keep = new Set(kept);
  await db.transaction('rw', db.stashedGroups, db.shelfLog, async () => {
    const record = await db.stashedGroups.get(stashId);
    if (!record?.shelf) return;
    const tabs = record.shelf.tabs.filter((t) => keep.has(t.bookmarkId));
    await db.stashedGroups.put({
      ...record,
      pageKeys: [...new Set(tabs.map((t) => normalisedKey(t.url)))],
      shelf: { ...record.shelf, tabs },
    });
    await db.shelfLog.update(groupShelfLogId(stashId), { tabCount: tabs.length });
  });
}

/** Redoes every trim that failed earlier (worker start). A trim that fails again stays queued. */
export async function finishGroupTrims(db: TaggedDb): Promise<number> {
  let done = 0;
  const rows = (await db.meta.toArray()).filter((r) => r.key.startsWith(GROUP_TRIM_PREFIX));
  for (const row of rows) {
    const v = row.value as { stashId?: string; kept?: string[] };
    try {
      if (typeof v.stashId === 'string' && Array.isArray(v.kept)) {
        await applyGroupTrim(db, v.stashId, v.kept);
      }
      await db.meta.delete(row.key);
      done += 1;
    } catch (e) {
      console.error('[tagged] shelf: group trim still failing', message(e));
    }
  }
  return done;
}

export const groupShelfLogId = (stashId: string) => `group|${stashId}`;

function groupMode(folderId: string): StashMode {
  return {
    reason: 'shelf',
    // A grouped tab is expected here: the group was re-read as a whole. Everything else a sweep
    // guards (pinned, active, audible) still holds.
    guards: () => ({ allowPinned: false, requireInactive: true, requireSilent: true }),
    ensureFolder: async () => folderId,
  };
}

/** Whether `tab` is still a fair member of `groupId`, read from the live browser. */
function stillMember(tab: Tab, groupId: number): boolean {
  return tab.groupId === groupId && tab.status !== 'loading' && tab.incognito !== true;
}

export async function shelveGroup(
  deps: GroupShelfDeps,
  groupId: number
): Promise<GroupShelfOutcome> {
  const { api, db, now } = deps;
  try {
    // 1. Fresh read and decision.
    const group = await api.tabGroups.get(groupId).catch(() => undefined);
    if (!group) return { status: 'left-open', reason: 'the group is gone' };
    if (group.shared === true) return { status: 'left-open', reason: 'the group is shared' };
    const current = (await readEffectiveShelfSettings(api)).settings;
    if (!current.enabled) return { status: 'failed', error: 'Shelf was turned off', fatal: true };
    if (
      current.untaggedIdleMs !== deps.settings.untaggedIdleMs ||
      current.taggedIdleMs !== deps.settings.taggedIdleMs ||
      current.groups !== 'unit'
    ) {
      return { status: 'failed', error: 'Shelf settings changed', fatal: true };
    }
    const tabs = (await api.tabs.query({ windowId: group.windowId, groupId })).sort(
      (a, b) => a.index - b.index
    );
    if (tabs.length === 0) return { status: 'left-open', reason: 'the group is empty' };
    const activations = await deps.mru.activations();
    const kept = await deps.mru.kept?.();
    // One read for the whole group, not one per member (review R2).
    const collapse = await workCollapseOptions(api);
    // The real pending-close check, as the sweep does it: a member the journal is closing keeps the group.
    const pending = new Set((await db.pendingClose.toArray()).map((r) => r.key));
    const protect = await readProtection(api, now);
    const members: GroupMember[] = [];
    for (const tab of tabs) {
      members.push({
        tab,
        ctx: {
          busy: protect(tab) !== undefined,
          kept: kept?.has(tab.id) === true,
          tagged: await isTaggedUrl(db, tab.url, collapse),
          hasPendingClose: pending.has(`${deps.sessionId}|${tab.id}`),
          lastActivated: activations.get(tab.id),
          firstSeen: deps.firstSeen.get(tab.id),
          ...siteContext(deps.sites, tab.url),
        },
      });
    }
    const verdict = groupDecision(members, current, now());
    if (verdict.decision.action !== 'shelve') {
      return { status: 'left-open', reason: verdict.decision.reason };
    }

    // 2. Prepare every tab; close none.
    const title = group.title ?? '';
    const folderTitle = groupFolderTitle({ title, color: group.color }, now());
    const folderId = await ensureShelfSubfolder(api, db, folderTitle);
    let folder: Promise<FolderState> | undefined;
    const getFolder = () => {
      folder ??= loadFolderState(api, db, async () => folderId);
      return folder;
    };
    const mode = groupMode(folderId);
    const prepared: PreparedStash[] = [];
    for (const tab of tabs) {
      const url = tab.url as string;
      const r = await prepareStash(
        api,
        db,
        tab,
        url,
        now,
        async () => deps.sessionId,
        getFolder,
        mode
      );
      if (r.kind === 'failed') {
        for (const p of prepared) await abandonStash(db, p);
        return { status: 'failed', error: r.error, fatal: r.fatal === true };
      }
      prepared.push(r.prepared);
    }

    // 3. Read all of them again before closing any.
    const abandonAll = async (reason: string): Promise<GroupShelfOutcome> => {
      for (const p of prepared) await abandonStash(db, p);
      return { status: 'left-open', reason };
    };
    const groupNow = await api.tabGroups.get(groupId).catch(() => undefined);
    if (!groupNow || groupNow.shared === true) return abandonAll('the group changed');
    // A call may have started while the bookmarks were written.
    const busy = await readProtection(api, now);
    for (const p of prepared) {
      let fresh: Tab;
      try {
        fresh = await api.tabs.get(p.tab.id);
      } catch {
        return abandonAll('a tab closed');
      }
      if (
        busy(fresh) !== undefined ||
        !stillMember(fresh, groupId) ||
        !isSamePage(fresh, p.normalisedUrl, p.mode.guards(fresh))
      ) {
        return abandonAll('a tab changed');
      }
    }
    const stillTabs = await api.tabs.query({ windowId: group.windowId, groupId });
    if (stillTabs.length !== prepared.length) return abandonAll('the group changed');

    // 4. Write the record first, then close.
    const stashId = globalThis.crypto.randomUUID();
    const color: TagColor = group.color;
    const firstPage = prepared[0] as PreparedStash;
    const record = (closed: PreparedStash[]): StashedGroup => ({
      id: stashId,
      title,
      color,
      pageKeys: [...new Set(closed.map((p) => p.normalisedUrl))],
      stashedAt: now(),
      shelf: {
        sessionId: deps.sessionId,
        windowId: group.windowId,
        folderId,
        tabs: closed.map((p) => ({
          url: p.url,
          title: p.title,
          index: p.tab.index,
          bookmarkId: p.bookmark.id,
        })),
      },
    });
    const logEntry = (closed: PreparedStash[]): ShelfLogEntry => ({
      id: groupShelfLogId(stashId),
      sessionId: deps.sessionId,
      url: firstPage.url,
      title,
      bookmarkId: folderId,
      windowId: group.windowId,
      index: firstPage.tab.index,
      shelvedAt: now(),
      groupStashId: stashId,
      tabCount: closed.length,
    });
    try {
      await db.transaction('rw', db.stashedGroups, db.shelfLog, async () => {
        await db.stashedGroups.put(record(prepared));
        await db.shelfLog.put(logEntry(prepared));
      });
    } catch (e) {
      return abandonAll(`could not record the undo entry: ${message(e)}`);
    }

    const closed: PreparedStash[] = [];
    let stopped = 0;
    for (const p of prepared) {
      if (stopped > 0) {
        await abandonStash(db, p);
        continue;
      }
      const outcome = await finishStash(api, db, p);
      if (outcome.kind === 'stashed') closed.push(p);
      // A page that is asking stays open by itself; it does not stop the other tabs.
      else if (outcome.kind === 'failed' && !outcome.asking) stopped += 1;
    }
    if (closed.length === 0) {
      await db
        .transaction('rw', db.stashedGroups, db.shelfLog, async () => {
          await db.stashedGroups.delete(stashId);
          await db.shelfLog.delete(groupShelfLogId(stashId));
        })
        .catch(() => undefined);
      return { status: 'left-open', reason: 'a tab changed' };
    }
    if (closed.length < prepared.length) {
      try {
        await db.transaction('rw', db.stashedGroups, db.shelfLog, async () => {
          await db.stashedGroups.put(record(closed));
          await db.shelfLog.update(groupShelfLogId(stashId), { tabCount: closed.length });
        });
      } catch (e) {
        // The record still claims tabs that stayed open. Say so, and leave a marker so the next
        // journal replay redoes the trim.
        console.error('[tagged] shelf: could not trim the group record', message(e));
        await db.meta
          .put({
            key: `${GROUP_TRIM_PREFIX}${stashId}`,
            value: { stashId, kept: closed.map((p) => p.bookmark.id) },
          })
          .catch((e2) => console.error('[tagged] shelf: could not record the trim', message(e2)));
      }
    }
    return { status: 'shelved', closed: closed.length, of: prepared.length, groupStashId: stashId };
  } catch (e) {
    return { status: 'failed', error: message(e) };
  }
}
