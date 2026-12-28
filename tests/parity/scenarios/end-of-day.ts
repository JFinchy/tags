import type { Scenario } from '../scenario';

/** The form, before anything is done. */
export const scenario: Scenario = {
  name: 'end-of-day',
  screen: 'Your day: End of day',
  release: 'all',
  given: 'map:End of day',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: [
      'Where are you leaving off?',
      'Tagged cannot see half-written text, so send it first.',
      'Copy what I did today',
      'One Undo brings everything back.',
      'One quiet line in Tagged, never a pop-up',
    ],
  },
};
