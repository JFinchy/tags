import type { Scenario } from '../scenario';

/** A merge, a workspace or a website, and the limit of two weeks. */
export const scenario: Scenario = {
  name: 'snooze-until',
  screen: 'Tabs: Snooze until something happens',
  release: 'all',
  given: 'map:Snooze until something happens',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: [
      'Or until something happens',
      'Pull request 482 is merged or closed',
      'I switch to Lisbon trip',
      'comes back in 2 weeks anyway',
    ],
  },
};
