import type { DuplicateMatchMode } from '../../domain/sites/types';

/** When two pages count as the same one. */
export const SAME: Record<DuplicateMatchMode, string> = {
  exact: 'The exact address',
  'ignore-hash': 'The same address, ignoring the part after #',
  'ignore-query': 'The same address, ignoring the part after ?',
  'same-path': 'The same path',
};
