import { workObjectMatchKey } from '@tag-manager/url';
import Dexie, { type DexieOptions, type Table } from 'dexie';
import type { LearnedRow } from './context/learned';
import type { Environment } from './dev/environments';
import type { QueryPreset } from './dev/presets';
import type { AuthProfile } from './dev/profiles';
import type { GithubItem } from './github/types';
import type { HistoryRow } from './history/types';
import { type OpeningRow, purgeOpeningsWithPages } from './openings/store';
import type { PutAwayRow } from './presenting/put-away';
import type { ReadingRow } from './reading/types';
import type { RefusalRow } from './refusals/store';
import {
  type EmbeddingRow,
  type ExcerptRow,
  purgeWithPages,
  type SummaryRow,
} from './search/store';
import type { SavedPath } from './sites/saved-paths';
import type { LeftRow } from './workspaces/left';
import type { Workspace } from './workspaces/types';

/**
 * Tagged's IndexedDB (Dexie). v1 (M0b): the close journal and `meta`. v2 (M1a): tags and page
 * metadata. v3 (M1c): stashed groups. v4 (M2): the Shelf log. v5 (M2-3): session snapshots. v6: snapshot `seq` and `restorable` indexes. v7 (M2b-1): site descriptions. v8 (M2b-2): snoozes. v9 (M3): dev environments, query presets and auth profiles. v11 (M4-2): embeddings and page excerpts. v19 (UI-0): saved paths, refused suggestions, the History log, and address names unique per site.
 */

/** Chrome's nine tab-group colours. A tag's colour is one of them, so a tag matches the group it opens as. */
export const TAG_COLORS = [
  'grey',
  'blue',
  'red',
  'yellow',
  'green',
  'pink',
  'purple',
  'cyan',
  'orange',
] as const;
export type TagColor = (typeof TAG_COLORS)[number];

/**
 * A tag. `name` is normalised (see `normaliseTagName`) and keeps the case it was first typed in;
 * `key` is the lower-cased name and is unique, which makes "Auth" and "auth" one tag. `id` is
 * random and never changes, so a rename does not touch the pages that reference the tag.
 */
export interface Tag {
  id: string;
  name: string;
  key: string;
  color: TagColor;
  /** The person chose this colour, so it is not inherited from a parent tag (M4-4). No index. */
  colorSet?: boolean;
  /**
   * Takes a parent tag's colour unless one is chosen. Set on tags made since M4-4; an older tag,
   * whose colour may have been picked in Chrome, keeps the colour it shows. No index.
   */
  inherits?: boolean;
  createdAt: number;
  /** One emoji shown with the tag (UI-0). No index. */
  emoji?: string;
  /** What the tag is for, in the person's words (UI-0). No index. */
  about?: string;
  /** The number key, 1 to 9, that puts this tag on pages (UI-0). One tag per key. No index. */
  slot?: number;
}

/**
 * What Tagged knows about a page (§5.2): keyed by the STRICT normalised URL, so the same page
 * joins across devices. `bookmarkId` is per device (bookmark ids differ between devices).
 * A change of normalisation class (http to https, a different query or hash) is a different key
 * and so a different record: the old record is not migrated.
 */
export interface PageMeta {
  key: string;
  url: string;
  title: string;
  /** The person's own name for the page (UI-0), shown instead of `title`. No index. */
  name?: string;
  tagIds: string[];
  note?: string;
  bookmarkId?: string;
  createdAt: number;
  updatedAt: number;
  retrievals: number;
  /**
   * `adopted`: the record exists only because the user chose to include an existing bookmark
   * folder in search (M2-2b). Its `bookmarkId` is the user's own bookmark, which Tagged never
   * modifies, moves or removes. Absent for pages Tagged stashed or tagged itself. No index: the
   * un-adopt pass scans, so there is no v5.
   */
  source?: 'adopted';
  /**
   * The bookmark title as it was before `#tags` were written into it (the `tags.titleTags`
   * setting), exactly as the user had it, including any hashtags that are part of the title
   * ("Cool video #shorts"). Present only while the setting is on and a title was written. Per
   * device and per bookmark, so it is not exported. No index.
   */
  titleBase?: string;
  /**
   * The canonical work-object match key (PR/MR/issue, §7.17) when Developer work-object recognition
   * applies. Lets sub-pages (`/files`, `/commits`, `/checks`) share one archive record while
   * keeping different repos, schemes, and ports distinct. Indexed (UI-0 / tags-l5ci).
   */
  matchKey?: string;
  /** Sentences the person saved from the page, oldest first (`quotes/quotes.ts`). No index. */
  quotes?: Quote[];
  /**
   * When the person archived it: out of the lists, still found by a search. It holds only while the
   * page was not used since (`isArchived`), so nothing has to clear it. No index.
   */
  archivedAt?: number;
  /** "Keep", when asked about a page that was not opened for half a year. No index. */
  keptAt?: number;
}

export interface Quote {
  text: string;
  /** When it was saved. No two on a page have the same. */
  at: number;
}

export type JournalStatus =
  /** Row written; no bookmark id recorded yet. */
  | 'pending'
  /** Bookmark id recorded; the tab close has not been confirmed. Safe to retry. */
  | 'bookmarked'
  /** The bookmark write or its verification failed. Never auto-closed; needs the user. */
  | 'failed';

/**
 * A `pendingClose` journal row (§7.16 rule 1). `key` is `${sessionId}|${tabId}`: a tab id is unique
 * within a browser session, and `sessionId` (see platform/session.ts) says which session the id
 * belongs to. After a browser restart ids are meaningless, so replay trusts `tabId` only when
 * `sessionId` is the current one; otherwise it never closes a tab for the row. There is no window
 * index in the key or in matching: it drifts when windows open and close. One row per tab, so two
 * tabs on the same URL get two rows (and share one bookmark).
 */
export interface PendingClose {
  key: string;
  sessionId: string;
  tabId: number;
  normalisedUrl: string;
  url: string;
  title: string;
  /**
   * `stash` is the user closing a tab on purpose; `shelf` is the automatic idle sweep (M2);
   * `snooze` is closing a tab until a set time (M2b-2): the same pipeline, with a return alarm.
   */
  reason: 'stash' | 'shelf' | 'snooze';
  /** Where the tab sat, kept for `shelf` rows so a replayed close can still be undone. */
  windowId?: number;
  index?: number;
  status: JournalStatus;
  bookmarkId?: string;
  error?: string;
  /** Failed retries in replay. At the cap the row becomes `failed` (needs attention). */
  attempts?: number;
  /**
   * Set just before `tabs.remove`. A row still carrying it has a close that never finished (the
   * page is asking "Leave site?"): replay never closes that tab, and the bookkeeping is finished
   * only once the tab is gone.
   */
  removing?: boolean;
  /** For a `removing` row: tags and stashed group to give the page if the tab does close. */
  heldTags?: string[];
  groupStashId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

/** A Chrome tab group stashed whole (§7.11, M1c), enabling faithful restore of title, colour and pages. */
export interface StashedGroup {
  id: string;
  title: string;
  color: TagColor;
  pageKeys: string[];
  stashedAt: number;
  /**
   * Set when the Shelf sweep closed the group as one unit (M2b-2), so Undo can put it back. The
   * tabs are in their old order with the bookmark each one got (in the dated subfolder).
   */
  shelf?: {
    sessionId: string;
    windowId: number;
    /** The `Tagged › Shelf › <title> <date>` bookmark folder. */
    folderId: string;
    tabs: Array<{ url: string; title: string; index: number; bookmarkId: string }>;
  };
  /**
   * "Stash group" is under way: the record is written BEFORE the tabs close, naming the pages it
   * means to stash, and trimmed afterwards. A worker that dies in between leaves this, and replay
   * trims it to what did close.
   */
  pending?: {
    sessionId: string;
    tagName?: string;
    tabs: Array<{ tabId: number; key: string }>;
  };
}

/**
 * One tab the Shelf sweep closed (M2). The undo list: `bookmarkId` is the bookmark in the Shelf
 * folder. `windowId`/`index` say where the tab sat. `undoneAt` is set once it was restored.
 */
export interface ShelfLogEntry {
  id: string;
  sessionId: string;
  url: string;
  title: string;
  bookmarkId: string;
  windowId: number;
  index: number;
  shelvedAt: number;
  undoneAt?: number;
  /** A sweep was interrupted (worker restart or browser quit) after the bookmark: the tab stayed open. */
  interrupted?: true;
  /**
   * Set when this one entry covers a whole group the sweep shelved as a unit (M2b-2): the id of its
   * `stashedGroups` row. Then `url` and `title` are the group's first page and its title,
   * `bookmarkId` is the dated subfolder, and `tabCount` says how many tabs it held.
   */
  groupStashId?: string;
  tabCount?: number;
}

export type SnapshotReason = 'alarm' | 'startup' | 'before-bulk-close' | 'before-shelf' | 'manual';

/** One tab of a snapshot. No favicon (it can be a huge `data:` URL). */
/**
 * Two pages that were the two panes of one split (§7.15). `keys` are normalised page keys, left
 * first. While only one pane has been closed there is one key, and `partnerTabId` names the other.
 */
export interface SplitPairRow {
  id: string;
  sessionId: string;
  keys: string[];
  /** The closed pane, and a fingerprint of the address the open one was on. */
  tabId?: number;
  partnerHash?: string;
  /** The private rules when `partnerHash` was taken (`privateMarkOf`). */
  privateMark?: string;
  partnerTabId?: number;
  /** The pane still open when the row was written sits left of the closed one. */
  partnerFirst?: boolean;
  at: number;
}

export interface SnapshotTab {
  /** Set on both panes of a split: the same number for the two of one window. */
  split?: number;
  url: string;
  title: string;
  pinned: boolean;
  index: number;
  active: boolean;
  /** Matches an entry of the window's `groups`; absent when ungrouped. */
  groupId?: number;
}

export interface SnapshotGroup {
  /** The browser's group id at capture time: only meaningful inside this snapshot. */
  id: number;
  title: string;
  color: TagColor;
  collapsed: boolean;
}

export interface SnapshotWindow {
  /** The browser's window id at capture time: only meaningful inside this snapshot. */
  windowId: number;
  focused: boolean;
  state: string;
  tabs: SnapshotTab[];
  groups: SnapshotGroup[];
}

/**
 * The open tabs of every normal, non-incognito window at one moment (M2-3): the safety net for
 * Shelf and bulk closes, and for a browser that restored nothing. A snapshot whose `hash` equals
 * the newest stored one is not stored again: that row's `takenAt` moves forward instead.
 */
export interface Snapshot {
  id: string;
  takenAt: number;
  reason: SnapshotReason;
  windows: SnapshotWindow[];
  tabCount: number;
  hash: string;
  /** Estimated size of `windows` as UTF-8 JSON, for the storage cap and the Snapshots view. */
  bytes: number;
  /**
   * Write order, strictly increasing (the highest `seq` is the newest snapshot). `takenAt` can lie
   * (a wrong clock), so "newest" never means "greatest `takenAt`".
   */
  seq: number;
  /** Tabs a restore can open (http(s) pages and about:blank): the "richest snapshot of a day" rule. */
  restorable: number;
}

/**
 * The long free-text description of a site rule (M2b-1). The rule itself is in `storage.sync`
 * (one small item per rule); this stays on the device and travels in the export.
 */
export interface SiteNote {
  /** The rule's id. */
  id: string;
  description: string;
  updatedAt: number;
}

/** One tab of a snooze: enough to open it again where it was. */
export interface SnoozeItem {
  url: string;
  title: string;
  pinned: boolean;
  index: number;
  /** The tab id it had (meaningful only in the snooze's `sessionId`): ties a journal row to this snooze. */
  tabId?: number;
  /** Set (with `openedTabId`) right after the wake opened it, so a retry never reopens it. */
  openedAt?: number;
  openedTabId?: number;
  /** The browser session `openedTabId` belongs to; in any other the id names some other tab. */
  openedSessionId?: string;
}

/** What a snooze waits for (`tags-bqyu`). A workspace is named by its id: its name may change. */
export type SnoozeUntil =
  | { kind: 'pr'; key: string; url: string; number: number }
  | { kind: 'workspace'; id: string }
  | { kind: 'site'; site: string };

/**
 * A tab, a selection or a group closed until a set time (§7.13, M2b-2). The pages are bookmarked in
 * the Tagged folder like any stash, so they stay searchable and survive uninstalling. `waking` is
 * the crash-safe middle step of a wake: the tabs may be (partly) open already, so a retry opens
 * only what is not.
 */
export interface Snooze {
  id: string;
  wakeAt: number;
  createdAt: number;
  items: SnoozeItem[];
  /** Set when the whole group was snoozed: it is recreated with this title and colour. */
  group?: { title: string; color: TagColor };
  /** The window the tabs sat in (meaningful only in `sessionId`'s browser session). */
  windowId?: number;
  sessionId: string;
  /**
   * `pending` is a snooze being created (the tabs may be open or closed; recovered at worker
   * start); `failed` is a wake that gave up after repeated errors (the bookmark stays, "Wake now"
   * tries once more).
   */
  status: 'pending' | 'sleeping' | 'waking' | 'woken' | 'cancelled' | 'failed';
  /** Failed wake attempts so far, and the earliest time of the next one. */
  attempts?: number;
  nextAttemptAt?: number;
  lastError?: string;
  /** The group a wake created, so a retry joins it instead of making a second one. */
  wakeGroupId?: number;
  /** The browser session `wakeGroupId` belongs to. */
  wakeSessionId?: string;
  wokenAt?: number;
  /** How many tabs the last wake opened (for the "3 tabs are back" line). */
  reopened?: number;
  /** Also wakes when this happens; `wakeAt` is then the limit, or when it happened. */
  until?: SnoozeUntil;
  /** Set, together with `wakeAt`, when it happened. */
  happened?: { at: number; as?: 'merged' | 'closed' };
  /** For a website: its tabs that were already open, and when a new session began to count. */
  seen?: { sessionId: string; tabIds: number[]; since?: number };
  /** Where it comes back: with the workspace, or beside the website's new tab. */
  back?: { sessionId: string; windowId: number; index?: number };
}

/**
 * A dev environment (M3, §7.6 `!staging`): a label plus a bare origin. Stored flat (not nested
 * under a Site) so the `#dev` membership rule can read every origin as one set; the
 * per-project "environment as a Site" model (§7.10) arrives with Sites projects.
 * The rows are the domain types (`domain/dev/*`); only the tables are declared here.
 */
export class TaggedDb extends Dexie {
  workspaces!: Table<Workspace, string>;
  pendingClose!: Table<PendingClose, string>;
  meta!: Table<MetaRow, string>;
  tags!: Table<Tag, string>;
  pages!: Table<PageMeta, string>;
  stashedGroups!: Table<StashedGroup, string>;
  shelfLog!: Table<ShelfLogEntry, string>;
  snapshots!: Table<Snapshot, string>;
  siteNotes!: Table<SiteNote, string>;
  snoozes!: Table<Snooze, string>;
  savedPaths!: Table<SavedPath, string>;
  refusals!: Table<RefusalRow, string>;
  history!: Table<HistoryRow, string>;
  devEnvironments!: Table<Environment, string>;
  queryPresets!: Table<QueryPreset, string>;
  authProfiles!: Table<AuthProfile, string>;
  embeddings!: Table<EmbeddingRow, string>;
  excerpts!: Table<ExcerptRow, string>;
  summaries!: Table<SummaryRow, string>;
  learned!: Table<LearnedRow, string>;
  splitPairs!: Table<SplitPairRow, string>;
  githubItems!: Table<GithubItem, string>;
  reading!: Table<ReadingRow, string>;
  openings!: Table<OpeningRow, string>;
  workspaceLeft!: Table<LeftRow, string>;
  putAway!: Table<PutAwayRow, string>;

  constructor(name = 'tagged', options?: DexieOptions) {
    super(name, options);
    this.version(1).stores({
      pendingClose: 'key, status, normalisedUrl',
      meta: 'key',
    });
    // v2 (M1a): tags (unique case-folded `key`) and page metadata (`*tagIds` is a multi-entry
    // index, so "pages with tag X" does not scan). Additive: v1 tables carry over untouched.
    this.version(2).stores({
      tags: 'id, &key',
      pages: 'key, *tagIds, bookmarkId, updatedAt',
    });
    // v3 (M1c): stashed Chrome tab groups. Additive: v1/v2 tables carry over untouched.
    this.version(3).stores({
      stashedGroups: 'id, title, stashedAt',
    });
    // v4 (M2): the Shelf undo list. Additive: v1 to v3 tables carry over untouched.
    this.version(4).stores({
      shelfLog: 'id, shelvedAt, bookmarkId',
    });
    // v5 (M2-3): session snapshots. v6: snapshot `seq` and `restorable` indexes. Additive: v1 to v4 tables carry over untouched.
    this.version(5).stores({
      snapshots: 'id, takenAt, bytes',
    });
    // v6 (M2-3 review): `seq` (write order) and `restorable` (richness) get indexes; rows written by
    // the v5 build are backfilled (seq follows takenAt, which is the best order they have).
    this.version(6)
      .stores({ snapshots: 'id, takenAt, bytes, seq, restorable' })
      .upgrade((tx) =>
        tx
          .table('snapshots')
          .toCollection()
          .modify((row: Partial<Snapshot>) => {
            // A corrupt row must not stop the database opening: it gets the least-informative values.
            row.seq ??= typeof row.takenAt === 'number' ? row.takenAt : 0;
            if (row.restorable !== undefined) return;
            try {
              row.restorable = (row.windows ?? []).reduce(
                (n, w) =>
                  n +
                  (w.tabs ?? []).filter((t) => /^(https?:\/\/|about:blank$)/i.test(t.url)).length,
                0
              );
            } catch {
              row.restorable = 0;
            }
          })
      );
    // v7 (M2b-1): site-rule descriptions, keyed by rule id. Additive: v1 to v6 carry over untouched.
    this.version(7).stores({ siteNotes: 'id' });
    // v8 (M2b-2): snoozes, found by wake time and status. Additive: v1 to v7 carry over untouched.
    this.version(8).stores({ snoozes: 'id, wakeAt, status' });
    // v9 (M3): dev environments (unique label), query presets and auth profiles (unique name),
    // each found by id and listed by createdAt. Additive: v1 to v8 carry over untouched.
    this.version(9).stores({
      devEnvironments: 'id, &label, createdAt',
      queryPresets: 'id, &name, createdAt',
      authProfiles: 'id, &name, createdAt',
    });
    // v10 (M4-1): workspaces (unique case-folded name). Additive: v1 to v9 carry over untouched.
    this.version(10).stores({ workspaces: 'id, &key' });
    // v11 (M4-2; v10 is workspaces): meaning search. Derived and rebuildable, never exported.
    this.version(11).stores({ embeddings: 'key', excerpts: 'key' });
    // v12 (M4-3a): summaries made on this computer. Derived from captured text, never exported.
    this.version(12).stores({ summaries: 'key' });
    // v13 (M4-3b; v12 is M4-3a): learned rules. Cleared by reset, not exported (per device).
    this.version(13).stores({ learned: 'id' });
    // v16 (M4b-1): the connected-GitHub cache. Never exported. 14 and 15 were never used, and
    // nothing lower than 16 may be added now: a profile already at 16 would not run its upgrade.
    this.version(16).stores({ githubItems: 'key' });
    // v17 (M4b-2; v14 to v16 belong to other milestones): pairs of pages that were in one split
    // view when Tagged closed them, so a restore can split them again. Cleared by reset, not exported.
    this.version(17).stores({ splitPairs: 'id, *keys, partnerTabId, at' });
    // v18 (M4.5-1): the reading queue, keyed by the page's key. Additive: v1 to v17 carry over.
    this.version(18).stores({ reading: 'key' });
    // v19 (UI-0): saved paths, refused suggestions and the History log. An address's name is now
    // unique within its site (checked where it is saved), so the unique index goes. No row is
    // rewritten, and IndexedDB applies the whole change or none of it.
    this.version(19).stores({
      devEnvironments: 'id, label, createdAt',
      savedPaths: 'id, site',
      refusals: 'key',
      history: 'id, at',
    });
    // v20 (tags-l5ci): index `matchKey` on `pages` for one-PR-one-page write-side dedupe.
    // Existing rows sharing a `matchKey` are joined keeping every tag and combining distinct notes
    // (never dropping a note). `stashedGroups` and `reading` references are remapped to the keeper.
    this.version(20)
      .stores({
        pages: 'key, *tagIds, bookmarkId, updatedAt, matchKey',
      })
      .upgrade(async (tx) => {
        const pagesTable = tx.table<PageMeta, string>('pages');
        const all = await pagesTable.toArray();
        const groups = new Map<string, PageMeta[]>();
        const updates: PageMeta[] = [];
        for (const row of all) {
          const mk = row.matchKey ?? workObjectMatchKey(row.url);
          if (!mk) continue;
          if (row.matchKey !== mk) {
            row.matchKey = mk;
            updates.push(row);
          }
          const bucket = groups.get(mk) ?? [];
          bucket.push(row);
          groups.set(mk, bucket);
        }
        const remapped = new Map<string, string>();
        const toDelete: string[] = [];
        const mergedKeepers: PageMeta[] = [];
        for (const rows of groups.values()) {
          if (rows.length < 2) continue;
          rows.sort(
            (a, b) =>
              a.url.length - b.url.length ||
              a.createdAt - b.createdAt ||
              (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
          );
          const keeper = { ...(rows[0] as PageMeta) };
          const notes: string[] = [];
          const pushNote = (n: string | undefined) => {
            const trimmed = n?.trim();
            if (trimmed && !notes.includes(trimmed)) notes.push(trimmed);
          };
          pushNote(keeper.note);
          for (const extra of rows.slice(1)) {
            keeper.tagIds = [...new Set([...keeper.tagIds, ...extra.tagIds])];
            pushNote(extra.note);
            if (!keeper.name?.trim() && extra.name?.trim()) keeper.name = extra.name;
            if (keeper.bookmarkId === undefined && extra.bookmarkId !== undefined) {
              keeper.bookmarkId = extra.bookmarkId;
              if (keeper.source === undefined && extra.source !== undefined) {
                keeper.source = extra.source;
              }
              if (keeper.titleBase === undefined && extra.titleBase !== undefined) {
                keeper.titleBase = extra.titleBase;
              }
            }
            keeper.createdAt = Math.min(keeper.createdAt, extra.createdAt);
            keeper.updatedAt = Math.max(keeper.updatedAt, extra.updatedAt);
            keeper.retrievals = Math.max(keeper.retrievals, extra.retrievals);
            remapped.set(extra.key, keeper.key);
            toDelete.push(extra.key);
          }
          if (notes.length > 0) keeper.note = notes.join('\n\n');
          mergedKeepers.push(keeper);
        }
        if (updates.length > 0) await pagesTable.bulkPut(updates);
        if (mergedKeepers.length > 0) await pagesTable.bulkPut(mergedKeepers);
        if (toDelete.length > 0) await pagesTable.bulkDelete(toDelete);
        if (remapped.size > 0) {
          const groupsTable = tx.table<StashedGroup, string>('stashedGroups');
          const stashed = await groupsTable.toArray();
          for (const g of stashed) {
            const nextKeys = [...new Set(g.pageKeys.map((k) => remapped.get(k) ?? k))];
            if (
              nextKeys.length !== g.pageKeys.length ||
              nextKeys.some((k, i) => k !== g.pageKeys[i])
            ) {
              await groupsTable.put({ ...g, pageKeys: nextKeys });
            }
          }
          const readingTable = tx.table<ReadingRow, string>('reading');
          for (const [oldKey, newKey] of remapped) {
            const oldRow = await readingTable.get(oldKey);
            if (!oldRow) continue;
            const existing = await readingTable.get(newKey);
            if (!existing) await readingTable.put({ ...oldRow, key: newKey });
            await readingTable.delete(oldKey);
          }
        }
      });
    // v21 (tags-doek): per-page opening times and opener URL/key (last 20 per page).
    // Cleared on reset, private-site purge, and page deletion.
    this.version(21).stores({ openings: 'key' });
    // v23 (tags-qza8, tags-70ck; 22 belongs to another release 2 ticket): where you were when you
    // left a workspace, and the tabs that are put away while presenting.
    this.version(23).stores({ workspaceLeft: 'id', putAway: 'id' });
    purgeWithPages(this);
    purgeOpeningsWithPages(this);
  }
}
