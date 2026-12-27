import type { Scenario } from '../scenario';

/** Colors has the dark and the light themes. */
export const scenario: Scenario = {
  name: 'settings-colors',
  screen: 'Settings: Color themes',
  given: 'settings',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'setting:"Colors"' }],
  expect: { words: ['Graphite', 'Porcelain', 'Valentine'] },
};
