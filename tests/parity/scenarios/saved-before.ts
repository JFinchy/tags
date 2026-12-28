import type { Scenario } from '../scenario';

/** The page Tagged was opened over was saved some time ago. */
export const scenario: Scenario = {
  name: 'saved-before',
  screen: 'When something happens: A page you saved before',
  release: 'all',
  given: 'map:A page you saved before',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['You saved this page 17 days ago. Your note: “Share with the team”', 'Hide'] },
};
