import type { Scenario } from '../scenario';

/** Light and dark default theme tokens render cleanly on both dialog and full page. */
export const scenario: Scenario = {
  name: 'new-light',
  screen: 'What to try: New: light',
  sizes: ['dialog', 'page'],
  themes: ['light', 'dark'],
  steps: [],
  expect: { words: ['Tabs', 'Tags', 'Workspaces', 'Site'] },
};
