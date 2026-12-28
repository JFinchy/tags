import type { Scenario } from '../scenario';

/** What goes with it is one press away. */
export const scenario: Scenario = {
  name: 'try-saved-before',
  screen: 'What to try: You have been here before',
  release: 'all',
  given: 'been',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'offer button' }],
  expect: { words: ['Goes with'] },
};
