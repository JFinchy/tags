import type { Scenario } from '../scenario';

/** Everything about files is on one screen of the full page. */
export const scenario: Scenario = {
  name: 'try-data',
  screen: 'What to try: Backup, import and checks',
  given: 'data',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Export a backup', 'Restore a backup', 'Import from another extension'] },
};
