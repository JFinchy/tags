import type { Scenario } from '../scenario';

/** Pages saved twice, and pages that are gone. */
export const scenario: Scenario = {
  name: 'settings-health',
  screen: 'Settings: Check saved pages',
  given: 'settings',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'setting:"Check saved pages"' }],
  expect: { words: ['Join them', 'Private sites are never visited'] },
};
