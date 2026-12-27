import type { Scenario } from '../scenario';

/** The saved paths of a site, each with its link options. */
export const scenario: Scenario = {
  name: 'site-paths',
  screen: 'Site: Paths and link options',
  given: 'paths',
  release: 'all',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'nav-tab:"Tabs"' }, { click: 'nav-tab:"Site"' }],
  expect: { words: ['Add path', 'Dashboard', 'Add address'] },
};
