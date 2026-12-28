import type { DayLeft } from '../day/left';
import type { PageMeta, Quote, StashedGroup, Tag, TagColor } from '../db';
import type { Environment } from '../dev/environments';
import type { QueryPreset } from '../dev/presets';
import type { LastRun, WorkspaceStep } from '../project/steps';
import type { ReadingRow } from '../reading/types';
import type { RefusalRow } from '../refusals/store';
import type { SavedPath } from '../sites/saved-paths';
import type { LeftRow } from '../workspaces/left';

/**
 * The `tagged-export` v1 file (reset proposal §7.9 Data).
 *
 * INCLUDED: settings (the known sections, normalised), developer addresses, query presets, saved
 * paths, refused suggestions, the last End of day, tags (with ids and names), pages (with tag
 * NAMES and ids, note, retrievals, dates, source), stashed groups, the weekly retrieval counts, and
 * the adopted folders as `{title, path}` for reference only.
 *
 * EXCLUDED, on purpose:
 *  - `bookmarkId`s and folder ids: they differ on every device; import re-binds by URL.
 *  - the close journal (`pendingClose`): ephemeral, tied to this browser session's tab ids.
 *  - the Shelf log and Shelf's activity/first-seen maps: ephemeral undo state for tabs that are gone.
 *  - the retrieval de-duplication memory and the session/MRU data: ephemeral.
 *  - adopted pages that carry no tag, note or retrieval: re-derived from the bookmarks.
 *  - secrets: test users (they hold sign-ins), the GitHub token and the AI key are never written,
 *    and only the known settings sections are.
 *  - the History log: Undo of what happened on this device.
 *
 * `data/fields.test.ts` lists every table and field as exported or left out with its reason.
 */
export const EXPORT_FORMAT = 'tagged-export';
export const EXPORT_VERSION = 1;
export const MAX_IMPORT_CHARS = 50 * 1024 * 1024;

export interface ExportedTag {
  id: string;
  name: string;
  key: string;
  color: TagColor;
  /** The person chose the colour (M4-4). */
  colorSet?: boolean;
  inherits?: boolean;
  createdAt: number;
  emoji?: string;
  about?: string;
  slot?: number;
}

export interface ExportedPage {
  key: string;
  url: string;
  title: string;
  name?: string;
  /** Tag names: what import trusts. */
  tags: string[];
  /** Tag ids on the exporting device, so a round trip keeps tag identity. */
  tagIds: string[];
  note?: string;
  quotes?: Quote[];
  archivedAt?: number;
  keptAt?: number;
  retrievals: number;
  createdAt: number;
  updatedAt: number;
  source?: 'adopted';
}

/** A per-site rule and its description (§7.10). The id is regenerated on import. */
export interface ExportedSite {
  pattern: string;
  name?: string;
  defaultTags?: string[];
  duplicates?: { action?: string; match?: string };
  shelf?: string;
  memory?: string;
  private?: boolean;
  autoTags?: boolean;
  openBeside?: boolean;
  openIn?: string;
  homeUrl?: string;
  description?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface ExportedWorkspace {
  name: string;
  color: TagColor;
  include: string[];
  exclude: string[];
  emoji?: string;
  note?: string;
  kinds?: boolean;
  steps?: WorkspaceStep[];
  lastRun?: LastRun;
  /** When it was left last, and the page (UI-7). */
  left?: Omit<LeftRow, 'id'>;
}

export type ExportedReading = Omit<ReadingRow, 'suggested'>;

export interface TaggedExport {
  format: typeof EXPORT_FORMAT;
  version: typeof EXPORT_VERSION;
  exportedAt: number;
  app: { version: string };
  settings: Record<string, unknown>;
  tags: ExportedTag[];
  pages: ExportedPage[];
  stashedGroups: StashedGroup[];
  retrievalWeeks: Record<string, number>;
  adoptedFolders?: Array<{ title: string; path: string }>;
  /** Added after v1 shipped, optional: a v1 file without it imports as before. */
  sites?: ExportedSite[];
  /** Optional, like `sites`. */
  workspaces?: ExportedWorkspace[];
  /** The reading queue (M4.5-1): reading state only; the page is in `pages`. */
  reading?: ExportedReading[];
  /** UI-0, optional: developer addresses, query presets, saved paths and refused suggestions. */
  environments?: Environment[];
  queryPresets?: QueryPreset[];
  savedPaths?: SavedPath[];
  refusals?: RefusalRow[];
  /** Optional: the note and tabs of the last End of day, while they are still on offer. */
  dayLeft?: Omit<DayLeft, 'sessionId'>;
}

export type { PageMeta, StashedGroup, Tag };
