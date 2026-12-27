import type { Scenario } from '../scenario';

/** What search looks through. */
export const scenario: Scenario = {
  name: 'settings-search',
  screen: 'Settings: Search',
  given: 'settings',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'setting:"Bookmarks, search by meaning"' }],
  expect: { words: ['Bookmarks to search', 'Search by meaning'] },
};
