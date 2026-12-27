import type { Scenario } from '../scenario';

/** Toolbar popup fallback shows the same four top-level tabs cleanly. */
export const scenario: Scenario = {
  name: 'toolbar-popup',
  screen: 'Ways in: Toolbar button, for pages that allow no dialog',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Tabs', 'Tags', 'Workspaces', 'Site'] },
};
