/**
 * A reading record (§7.18): what Tagged adds to a saved page to make it an article. `key` is the
 * page's key, the only link to it: the URL and title live on the page record, never here.
 */
/** `meta` row: the one change to Reading that can still be undone. */
export const READING_UNDO_KEY = 'reading.undo';

export const READING_STATUSES = ['unread', 'reading', 'finished'] as const;
export type ReadingStatus = (typeof READING_STATUSES)[number];

export interface ReadingRow {
  key: string;
  status: ReadingStatus;
  addedAt: number;
  openedAt?: number;
  finishedAt?: number;
  /** How far down the page the person got, 0 to 1. */
  progress?: number;
  /** Words on the page, once it has been read with page access. Absent: length unknown. */
  words?: number;
  /** When the person last chose to keep it, so it is not asked about for a month (UI-0). */
  keptAt?: number;
  /** Tags offered but not applied. */
  suggested?: Suggested[];
}

/**
 * `id` is set for a tag that existed when it was offered: the offer follows a rename, and goes
 * when the tag does. Without it the name is for a tag still to be made.
 */
export interface Suggested {
  name: string;
  id?: string;
}
