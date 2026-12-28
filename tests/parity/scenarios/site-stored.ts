import type { Scenario } from '../scenario';

/** What a site has stored in this browser. Only the full page shows it. */
export const scenario: Scenario = {
  name: 'site-stored',
  screen: 'Site: Stored data',
  given: 'store',
  release: 'all',
  sizes: ['page'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Open the full page"' }],
  expect: { words: ['Add item', 'Clear all', 'debug_mode', 'Turn off'] },
};
