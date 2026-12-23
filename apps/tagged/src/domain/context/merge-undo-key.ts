import type { ExcerptRow, SummaryRow } from '../search/store';

/** `meta` row: the merges that can still be undone. They hold page text while they do. */
export const MERGE_UNDO_KEY = 'archive.mergeUndo';

export interface MergedText {
  excerpts: ExcerptRow[];
  summaries: SummaryRow[];
  keptExcerpt?: ExcerptRow;
  keptSummary?: SummaryRow;
}
