import type { Scenario } from '../scenario';

/** Low power is off until it is turned on. */
export const scenario: Scenario = {
  name: 'settings-power',
  screen: 'Settings: Memory and low power',
  given: 'settings',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'setting:"Memory and low power"' }],
  expect: { words: ['Low power is off', 'Turn on now'] },
};
