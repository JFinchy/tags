import type { Scenario } from '../scenario';

/** From the list of things to try: the same steps. */
export const scenario: Scenario = {
  name: 'try-push',
  screen: 'What to try: Steps for a production push',
  release: 'all',
  given: 'push',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: [
      'Release pull request is approved',
      'Watch the error rate for 10 minutes',
      'Start, and open 5 pages',
      'It never pushes anything itself.',
    ],
  },
};
