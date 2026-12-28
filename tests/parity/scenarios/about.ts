import type { Scenario } from '../scenario';

/** What goes with a pull request, each page with its reason. */
export const scenario: Scenario = {
  name: 'about',
  screen: 'Tabs: Everything about this page (⌥J)',
  release: 'all',
  given: 'map:Everything about this page (⌥J)',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: [
      'It closes this issue',
      'Linked in its description',
      'Its preview site',
      'Mentions the same issue',
      'Make a workspace with',
    ],
  },
};
