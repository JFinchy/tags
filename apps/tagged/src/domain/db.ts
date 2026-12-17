import Dexie, { type DexieOptions, type Table } from 'dexie';

/**
 * Tagged's IndexedDB (Dexie). v1 (M0b): the close journal and `meta`. v2 (M1a): tags and page
 * metadata. v3 (M1c): stashed groups. v4 (M2): the Shelf log. The search index and embeddings arrive with their features.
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
  createdAt: number;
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
  /** `stash` is the user closing a tab on purpose; `shelf` is the automatic idle sweep (M2). */
  reason: 'stash' | 'shelf';
  /** Where the tab sat, kept for `shelf` rows so a replayed close can still be undone. */
  windowId?: number;
  index?: number;
  status: JournalStatus;
  bookmarkId?: string;
  error?: string;
  /** Failed retries in replay. At the cap the row becomes `failed` (needs attention). */
  attempts?: number;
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
}

export class TaggedDb extends Dexie {
  pendingClose!: Table<PendingClose, string>;
  meta!: Table<MetaRow, string>;
  tags!: Table<Tag, string>;
  pages!: Table<PageMeta, string>;
  stashedGroups!: Table<StashedGroup, string>;
  shelfLog!: Table<ShelfLogEntry, string>;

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
  }
}
