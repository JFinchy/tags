import type { Place } from '../../background/access';

export type HistoryStatus = 'pending' | 'done' | 'undone' | 'partial';

export interface HistoryPart {
  id: string;
  done: boolean;
  undone: boolean;
  payload: unknown;
}

/**
 * One step in the History log (tags-r9jv). Kept for 7 days in `db.history`; cleared on reset;
 * never exported; private URLs are never stored and `purgePrivateHistory` removes entries if a
 * site later turns private.
 */
export interface HistoryRow {
  id: string;
  at: number;
  expiresAt: number;
  kind: string;
  label: string;
  /** Minimum permission place required to list, undo, or redo this entry. */
  place: Place;
  status: HistoryStatus;
  parts: HistoryPart[];
  undoneAt?: number;
  redoneAt?: number;
}

/** A step as a list shows it. `gone`: what it would take to undo it is not there (any more). */
export type ListedStep = HistoryRow & { gone?: true };
