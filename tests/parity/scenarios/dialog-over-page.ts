import type { Scenario } from '../scenario';

/** Dialog over a page shows all four top-level tabs cleanly at dialog and narrow widths. */
export const scenario: Scenario = {
  name: 'dialog-over-page',
  screen: 'Ways in: Dialog over a page (⌥T)',
  sizes: ['dialog', 'narrow'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Tabs', 'Tags', 'Workspaces', 'Site'] },
};
