import type { Scenario } from '../scenario';

/** Over a website, stored data and test users only lead to the full page. */
export const scenario: Scenario = {
  name: 'try-secret',
  screen: 'What to try: Private values stay off websites',
  given: 'secret',
  release: 'all',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: ['Stored data and test users open in the full page only.', 'Open the full page'],
  },
};
