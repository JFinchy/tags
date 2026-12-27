import type { Scenario } from '../scenario';

/** Setup counts what you have before it asks anything. */
export const scenario: Scenario = {
  name: 'setup',
  screen: 'Ways in: First-time setup',
  given: 'setup',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Welcome', 'open tabs', 'Step 1 of 6'] },
};
