import type { ChromeApi } from '../../platform/chrome-api';
import { type LockManager, STASH_LOCK } from '../../platform/locks';
import { AI_KEY } from '../ai/settings';
import { TIDY_UNDO_KEY } from '../ai/tidy-undo';
import { NOTICE_KEY } from '../bookmarks/notice';
import { ADOPTED_KEY, taggedTreeBookmarks } from '../bookmarks/scope';
import { applyTitleTags, titleTagsEnabled } from '../bookmarks/title-sync';
import { UNDO_META_KEY } from '../bulk/close';
import { restoreCalm } from '../calm';
import { PICKED_KEY, readPaused } from '../calm/extensions';
import { CRASH_KEY } from '../context/crash';
import { LINK_HOLDS_KEY } from '../context/dead-links';
import { MERGE_UNDO_KEY } from '../context/duplicates';
import { TAG_OFFERS_KEY } from '../context/group-watch';
import { LATER_KEY } from '../context/news-later';
import { DAY_LEFT_KEY } from '../day/left';
import type { TaggedDb } from '../db';
import { AUTO_USERS_KEY } from '../dev/auto-user';
import { PRESET_MEMORY_PREFIX } from '../dev/presets';
import { profileOrigin } from '../dev/profiles';
import { DUPLICATE_CLOSED_KEY } from '../duplicates/engine';
import { forgetGithub } from '../github/store';
import { GROUP_UNDO_META_KEY } from '../groups/arrange';
import { HISTORY_LOCK } from '../history/store';
import { clearImportState } from '../import/job';
import { LAYOUT_UNDO_KEY } from '../layouts/tile';
import { KEPT_BOOKMARKS_KEY } from '../old/old';
import { clearFolderTagState } from '../onboarding/folder-tags';
import { SETUP_KEY } from '../onboarding/setup-state';
import { LOW_POWER_LOG_KEY } from '../performance/low-power';
import { RUN_KEY } from '../project/run';
import { READING_PREFS_KEY } from '../reading/prefs';
import { READING_UNDO_KEY } from '../reading/store';
import { RETRIEVAL_META_KEY } from '../retrieval/counter';
import { MEANING_KEY, MODEL_STATUS_KEY } from '../search/settings';
import { clearDerived } from '../search/store';
import { CALM_SWITCHES_KEY, SETTINGS_KEY, updatePerformanceSettings } from '../settings';
import { UI_NEXT_KEY } from '../settings/ui-next';
import { LAST_SWEEP_KEY } from '../shelf/activity';
import { GROUP_TRIM_PREFIX } from '../shelf/group-shelf';
import { ROUTE_STATE_KEY } from '../sites/routing';
import { OPENED_WORKSPACE_KEY } from '../snooze/until';
import { STORED_UNDO_PREFIX } from '../stored/kept';
import { NOTE_KEY } from '../tags/finish';
import { PENDING_KEY, UNDO_KEY } from '../tags/subtree';
import { isHttpUrl, normalisedKey, stripCredentials } from '../url-key';
import { PRESENTING_STATE_KEY } from '../visibility/filter';
import { KEY_TIPS_KEY } from '../week/key-tips';
import { PICKUP_KEY } from '../workspaces/left';
import { LINKS_KEY, RECORDS_KEY, RENAMES_KEY, UNGROUPED_KEY } from '../workspaces/links';
import { ACTIVE_WORKSPACE_KEY, SWITCH_WARNED_KEY } from '../workspaces/switch';
import { DATA_LOCK } from './import';

/**
 * Reset (Settings > Data, type `reset`). Clears tags, pages, stashed groups, the Shelf log, login
 * profiles, the GitHub token and cache, dev environments, query presets, workspaces, the search index and summaries, the local AI
 * connection, retrieval counts and the adopted-folder choice, turns Meaning search off, and returns the settings to
 * their defaults (so Shelf ends up off).
 *
 * DATA SAFETY: no bookmark is deleted, moved or retitled by the reset itself. The one title write
 * is undoing `#tags` in Tagged-tree titles when that setting was on, so no stale suffixes stay
 * behind with the tags gone.
 *
 * Decision: while the close journal has ANY row (pending, bookmarked or failed) the reset is
 * REFUSED with "a close is in progress", rather than clearing around it: a journal row is the
 * only proof of a tab that was bookmarked but maybe not closed (§7.16 rule 1).
 * Takes the stash lock, so a reset never races a stash or a Shelf sweep.
 */

export const RESET_CONFIRM = 'reset';

/**
 * Every database table is in exactly one of these two lists (a test enumerates `db.tables`), so a
 * new table cannot be forgotten. `meta` is kept as a table; some of its rows are deleted below.
 */
export const RESET_CLEARED = [
  'tags',
  'pages',
  'stashedGroups',
  'shelfLog',
  'authProfiles',
  'devEnvironments',
  'queryPresets',
  'workspaces',
  'learned',
  'embeddings',
  'excerpts',
  'summaries',
  'splitPairs',
  'githubItems',
  'reading',
  'savedPaths',
  'refusals',
  'history',
  'openings',
  'workspaceLeft',
] as const;
export const RESET_KEPT = [
  'meta',
  'pendingClose',
  'snapshots',
  'siteNotes',
  'snoozes',
  'putAway',
] as const;

export type ResetResult =
  | { status: 'reset'; pages: number; tags: number; extensionsStillOff?: number }
  | { status: 'blocked'; reason: 'close-in-progress'; rows: number; message: string };

export interface ResetDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now?: () => number;
  /** Stops and removes Meaning search. */
  meaning?: { reset(): Promise<void> };
}

/**
 * The Tagged folder and its bookmarks are ours and survive a reset, and so do the stored folder
 * ids (`taggedFolderId`, `shelfFolderId`). The page records are gone, so index the bookmarks
 * inside the stored Tagged tree again as plain records, so the pages Tagged saved stay findable.
 * Nothing is searched for by name: a folder is ours only because its id was stored. Reads
 * bookmarks only.
 */
async function reindexTaggedTree(deps: ResetDeps, now: () => number): Promise<number> {
  const { api, db } = deps;
  let n = 0;
  try {
    for (const b of await taggedTreeBookmarks(api, db)) {
      if (!isHttpUrl(b.url)) continue;
      const url = stripCredentials(b.url);
      const key = normalisedKey(url);
      if (await db.pages.get(key)) continue;
      const at = now();
      await db.pages.put({
        key,
        url,
        title: b.title.trim() || url,
        tagIds: [],
        bookmarkId: b.id,
        createdAt: at,
        updatedAt: at,
        retrievals: 0,
      });
      n += 1;
    }
  } catch {
    // Best effort: the bookmark observers index the rest as events arrive.
  }
  return n;
}

export function resetData(deps: ResetDeps): Promise<ResetResult> {
  return deps.locks.request(STASH_LOCK, () =>
    deps.locks.request(DATA_LOCK, () =>
      deps.locks.request(HISTORY_LOCK, async (): Promise<ResetResult> => {
        const { api, db } = deps;
        // A `removing` row is a page that asked "Leave site?": it may wait for days, so it does not
        // stop a Reset (see below).
        const rows = await db.pendingClose.filter((r) => !r.removing).count();
        if (rows > 0) {
          return {
            status: 'blocked',
            reason: 'close-in-progress',
            rows,
            message: 'A close is in progress, so nothing was reset. Try again in a moment.',
          };
        }
        // First: lighter pages and paused extensions, while the access to undo them is still held.
        await updatePerformanceSettings(api, {
          lowPower: { lightenPages: false, pauseExtensions: false },
        }).catch(() => undefined);
        await restoreCalm(deps);
        await deps.meaning?.reset();
        // The token goes first: a refresh still out finds it gone and stores nothing.
        await forgetGithub(deps);
        if (await titleTagsEnabled(api)) await applyTitleTags(deps, false);
        // Hosts added for profiles go back with the profiles that asked for them.
        for (const { pattern } of await db.authProfiles.toArray()) {
          if (!pattern.startsWith('https://')) continue;
          await api.permissions.remove({ origins: [profileOrigin(pattern)] }).catch(() => false);
        }
        const tables = [...RESET_CLEARED, 'meta', 'pendingClose'].map((name) => db.table(name));
        const counts = await db.transaction('rw', tables, async () => {
          const out = { pages: await db.pages.count(), tags: await db.tags.count() };
          await Promise.all(RESET_CLEARED.map((name) => db.table(name).clear()));
          // The folder-id rows stay: the Tagged folder and its bookmarks are kept.
          await db.meta.bulkDelete([
            RETRIEVAL_META_KEY,
            NOTICE_KEY,
            TIDY_UNDO_KEY,
            MERGE_UNDO_KEY,
            UNDO_META_KEY,
            GROUP_UNDO_META_KEY,
            UNDO_KEY,
            PENDING_KEY,
            NOTE_KEY,
            READING_UNDO_KEY,
            SETUP_KEY,
            LATER_KEY,
            KEPT_BOOKMARKS_KEY,
            RUN_KEY,
            DAY_LEFT_KEY,
          ]);
          await db.meta.where('key').startsWith(GROUP_TRIM_PREFIX).delete();
          // A page still asking "Leave site?" would bring its tags and its group back once it
          // closes. Its bookmark was written before the close, so nothing is lost with the row. A
          // snooze keeps its row: the snoozes stay.
          for (const row of await db.pendingClose.toArray()) {
            if (row.reason !== 'snooze' && row.bookmarkId !== undefined) {
              await db.pendingClose.delete(row.key);
            } else {
              await db.pendingClose.update(row.key, {
                heldTags: undefined,
                groupStashId: undefined,
              });
            }
          }
          await clearImportState(db);
          await clearFolderTagState(db);
          return out;
        });
        await api.storage.session.remove([
          LINKS_KEY,
          RENAMES_KEY,
          UNGROUPED_KEY,
          TAG_OFFERS_KEY,
          LAYOUT_UNDO_KEY,
          ROUTE_STATE_KEY,
          AUTO_USERS_KEY,
          DUPLICATE_CLOSED_KEY,
          LINK_HOLDS_KEY,
          ACTIVE_WORKSPACE_KEY,
          OPENED_WORKSPACE_KEY,
          PICKUP_KEY,
        ]);
        await api.storage.local.remove([CRASH_KEY, PRESENTING_STATE_KEY]);
        await api.storage.local.remove([
          RECORDS_KEY,
          ADOPTED_KEY,
          MEANING_KEY,
          MODEL_STATUS_KEY,
          AI_KEY,
          CALM_SWITCHES_KEY,
          READING_PREFS_KEY,
          UI_NEXT_KEY,
          LAST_SWEEP_KEY,
          LOW_POWER_LOG_KEY,
          SWITCH_WARNED_KEY,
          KEY_TIPS_KEY,
        ]);
        // Also bumps the index generation, so a late embed cannot write into the emptied tables.
        await clearDerived(db);
        await api.storage.sync.remove(SETTINGS_KEY);
        // Again, now the toggles are surely gone. A paused extension that cannot be turned back on
        // stays on the list.
        await restoreCalm(deps);
        await api.storage.local.remove(PICKED_KEY);
        const session = Object.keys(await api.storage.session.get());
        await api.storage.session.remove(
          session.filter((k) =>
            [PRESET_MEMORY_PREFIX, STORED_UNDO_PREFIX].some((prefix) => k.startsWith(prefix))
          )
        );
        await reindexTaggedTree(deps, deps.now ?? Date.now);
        const extensionsStillOff = (await readPaused(api)).length;
        return {
          status: 'reset',
          ...counts,
          ...(extensionsStillOff > 0 ? { extensionsStillOff } : {}),
        };
      })
    )
  );
}
