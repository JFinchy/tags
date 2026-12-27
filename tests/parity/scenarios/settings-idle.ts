import type { Scenario } from '../scenario';

/** Closing idle tabs opens from the list. */
export const scenario: Scenario = {
  name: 'settings-idle',
  screen: 'Settings: Closing idle tabs',
  given: 'settings',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'setting:"Closing idle tabs"' }],
  expect: { words: ['Closing idle tabs'] },
};
