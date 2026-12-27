import type { Scenario } from '../scenario';

/** Settings are grouped by subject. */
export const scenario: Scenario = {
  name: 'try-settings',
  screen: 'What to try: Settings, all of them',
  given: 'settings',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Look and keys', 'Keeping tabs tidy', 'Your data'] },
};
