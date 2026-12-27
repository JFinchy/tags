import type { Scenario } from '../scenario';

/** The test users of a site, each a set of stored values. */
export const scenario: Scenario = {
  name: 'site-users',
  screen: 'Site: Test users',
  given: 'profiles',
  release: 'all',
  sizes: ['page'],
  themes: ['dark', 'light'],
  steps: [
    { click: 'nav-tab:"Tabs"' },
    { click: 'nav-tab:"Site"' },
    { click: 'button:"Open the full page"' },
  ],
  expect: { words: ['New test user', 'When you choose', 'Use now'] },
};
