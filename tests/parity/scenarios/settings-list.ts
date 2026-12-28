import type { Scenario } from '../scenario';

/** Every setting is in one list. */
export const scenario: Scenario = {
  name: 'settings-list',
  screen: 'Settings: All settings',
  given: 'gear',
  release: 'all',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: ['Colors', 'Closing idle tabs', 'Memory and low power', 'Back up, import and reset'],
  },
};
