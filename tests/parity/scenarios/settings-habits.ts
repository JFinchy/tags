import type { Scenario } from '../scenario';

/** What happens with a page that is already open. */
export const scenario: Scenario = {
  name: 'settings-habits',
  screen: 'Settings: Duplicates, groups and snooze',
  given: 'settings',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'setting:"Duplicates, groups and snooze"' }],
  expect: { words: ['If a page is already open', 'Mark both'] },
};
