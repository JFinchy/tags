import type { Scenario } from '../scenario';

/** Habits wait for a yes. */
export const scenario: Scenario = {
  name: 'settings-learned',
  screen: 'Settings: What Tagged has learned',
  given: 'settings',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'setting:"What Tagged has learned"' }],
  expect: { words: ['Nothing here happens until you accept it', 'Always do this'] },
};
