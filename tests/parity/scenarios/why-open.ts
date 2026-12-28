import type { Scenario } from '../scenario';

/** The pages that led to one, what it led to, and when it was opened. */
export const scenario: Scenario = {
  name: 'why-open',
  screen: 'Tabs: Why is this open? (⌥Y)',
  release: 'all',
  given: 'map:Why is this open? (⌥Y)',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: ['This page. From the page above', 'Today, 9:20 AM', 'Make a workspace of this trail'],
  },
};
