import type { Scenario } from '../scenario';

/** Nested tags with parent/child expansion and only-this-tag filter. */
export const scenario: Scenario = {
  name: 'tags-nested',
  screen: 'Tags: Tags inside tags',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'nav-tab:"Tags"' }],
  expect: { words: ['New tag', 'work'] },
};
