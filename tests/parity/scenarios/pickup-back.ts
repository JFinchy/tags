import type { Scenario } from '../scenario';

/** The note, and what happened to its pages since. */
export const scenario: Scenario = {
  name: 'pickup-back',
  screen: 'Workspaces: Welcome back, with your note',
  release: 'all',
  given: 'map:Welcome back, with your note',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: [
      'Welcome back to Client site.',
      'Your note: “Waiting on Sam’s review”',
      'Done with this note',
      'Hide',
    ],
  },
};
