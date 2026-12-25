/**
 * One step in the History log (tags-r9jv designs the rest and writes it). Only what the database
 * needs to hold it: the key, and the time it is trimmed by.
 */
export interface HistoryRow {
  id: string;
  at: number;
}
