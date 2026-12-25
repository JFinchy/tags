import { describe, expect, it } from 'vitest';
import { RESET_CLEARED, RESET_KEPT } from '../domain/data/reset';
import { RESET_WARNING } from './DataCard';

type Table = (typeof RESET_CLEARED)[number] | (typeof RESET_KEPT)[number];

/**
 * How the Reset warning names each table's content; `null` is internal bookkeeping. A new table
 * fails here until someone has looked at the wording.
 */
const NAMED: Record<Table, string | null> = {
  tags: 'tags',
  pages: 'saved page records and their notes',
  stashedGroups: 'stashed groups',
  shelfLog: 'the Shelf log',
  authProfiles: 'login profiles',
  devEnvironments: 'environments',
  queryPresets: 'query presets',
  workspaces: 'workspaces',
  learned: 'learned rules',
  embeddings: 'vectors',
  excerpts: 'captured page text',
  summaries: 'summaries',
  splitPairs: 'split pairs',
  githubItems: 'what was read with it',
  meta: null,
  pendingClose: null,
  snapshots: 'snapshots',
  siteNotes: 'site rules and their notes',
  snoozes: 'snoozed tabs',
  reading: 'your reading list',
  savedPaths: 'saved site paths',
  // Only the new interface writes these two; neither holds anything the person made by hand.
  refusals: null,
  history: null,
  openings: null,
};

describe('the Reset warning', () => {
  const [deleted = '', kept = ''] = RESET_WARNING.split('It keeps ');

  it('covers exactly the tables reset knows about', () => {
    expect(Object.keys(NAMED).sort()).toEqual([...RESET_CLEARED, ...RESET_KEPT].sort());
  });

  it('names what is deleted and what stays', () => {
    for (const table of RESET_CLEARED) {
      const phrase = NAMED[table];
      if (phrase !== null) expect(deleted, table).toContain(phrase);
    }
    for (const table of RESET_KEPT) {
      const phrase = NAMED[table];
      if (phrase !== null) expect(kept, table).toContain(phrase);
    }
    expect(deleted).toContain('retrieval counts');
    expect(deleted).toContain('the local AI connection and its key');
    expect(kept).toContain('Login profiles are not in exports');
    expect(deleted).toContain('merge Undo history');
    expect(deleted).toContain('the GitHub token');
  });
});
