import type { Scenario } from '../scenario';

/** What a week of saving was good for. */
export const scenario: Scenario = {
  name: 'your-week',
  screen: 'When something happens: Your week, on Mondays',
  release: 'all',
  given: 'map:Your week, on Mondays',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: [
      'found again',
      'Saving these paid off',
      'Saved, never opened',
      'Tags with no pages',
      'Show this on Mondays',
    ],
  },
};
