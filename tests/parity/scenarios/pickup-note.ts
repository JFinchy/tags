import type { Scenario } from '../scenario';

/** Asked after leaving, and never in the way. */
export const scenario: Scenario = {
  name: 'pickup-note',
  screen: 'Workspaces: Leave yourself a note',
  release: 'all',
  given: 'map:Leave yourself a note',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['You left Client site. What were you in the middle of?', 'Save note', 'Skip'] },
};
