import type { Scenario } from '../scenario';

/** GitHub before it is connected. */
export const scenario: Scenario = {
  name: 'settings-github',
  screen: 'Settings: GitHub',
  given: 'settings',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'setting:"Pull request states"' }],
  expect: { words: ['Connect'] },
};
