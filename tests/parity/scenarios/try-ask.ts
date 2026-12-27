import type { Scenario } from '../scenario';

/** What would happen is shown before anything does. */
export const scenario: Scenario = {
  name: 'try-ask',
  screen: 'What to try: Say what you want done',
  given: 'ask',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: [
      'What do you want done?',
      'Leave out',
      'Do it',
      'Nothing happens before you press this',
    ],
  },
};
