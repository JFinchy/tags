import type { Scenario } from '../scenario';

/** Tags and the pages under each tag. */
export const scenario: Scenario = {
  name: 'tags-view',
  screen: 'Tags: Tags and their pages',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'nav-tab:"Tags"' }],
  expect: { words: ['New tag', 'work'] },
};
