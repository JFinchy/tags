import type { Scenario } from '../scenario';

/** The dialog sends files and reset to the full page. */
export const scenario: Scenario = {
  name: 'settings-data',
  screen: 'Settings: Back up, import and reset',
  given: 'settings',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'setting:"Back up, import and reset"' }],
  expect: { words: ['Open the full page'] },
};
