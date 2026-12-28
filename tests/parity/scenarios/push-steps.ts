import type { Scenario } from '../scenario';

/** The steps before a run: nothing to tick yet. */
export const scenario: Scenario = {
  name: 'push-steps',
  screen: 'Workspaces: Steps, for a push to production',
  release: 'all',
  given: 'map:Steps, for a push to production',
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
