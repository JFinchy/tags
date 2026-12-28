import type { Scenario } from '../scenario';

/** From the list of things to try: the strong ones start ticked. */
export const scenario: Scenario = {
  name: 'try-about',
  screen: 'What to try: Everything about this',
  release: 'all',
  given: 'about',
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
