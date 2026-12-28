import type { Scenario } from '../scenario';

/** The next step above the list, with two done. */
export const scenario: Scenario = {
  name: 'news-push',
  screen: 'When something happens: A push is under way',
  release: 'all',
  given: 'map:A push is under way',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: ['Push to production: 2 of 6.', 'Next: Run the deploy', 'Open it', 'Done', 'All steps'],
  },
};
