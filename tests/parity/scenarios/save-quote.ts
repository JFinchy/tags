import type { Scenario } from '../scenario';

/** Text was selected on the page when Tagged was opened. */
export const scenario: Scenario = {
  name: 'save-quote',
  screen: 'Tabs: Save a quote',
  release: 'all',
  given: 'map:Save a quote',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: ['You selected “A redirect address must match exactly', 'Save this quote', 'Not now'],
  },
};
