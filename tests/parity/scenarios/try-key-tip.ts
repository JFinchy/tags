import type { Scenario } from '../scenario';

/** The third click on a button with a key mentions it. */
export const scenario: Scenario = {
  name: 'try-key-tip',
  screen: 'What to try: Learn keys as you go',
  release: 'all',
  given: 'tips',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Save and close"' }],
  expect: { message: /Next time, press ⌥S/ },
};
