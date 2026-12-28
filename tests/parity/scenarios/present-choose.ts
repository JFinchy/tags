import type { Scenario } from '../scenario';

/** What to show is chosen before anything is hidden. */
export const scenario: Scenario = {
  name: 'present-choose',
  screen: 'Your day: Presenting: choose what to show',
  release: 'all',
  given: 'map:Presenting: choose what to show',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: [
      'only one workspace',
      'Client site',
      'The page you are on always shows',
      'Start presenting',
    ],
  },
};
