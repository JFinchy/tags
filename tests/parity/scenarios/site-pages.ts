import type { Scenario } from '../scenario';

/** The pages of one website. */
export const scenario: Scenario = {
  name: 'site-pages',
  screen: 'Site: Pages',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'nav-tab:"Site"' }, { click: 'segment:"Pages"' }],
  expect: { words: ['Select all'] },
};
