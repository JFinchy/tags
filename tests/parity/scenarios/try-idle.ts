import type { Scenario } from '../scenario';

/** What closes next, and how to stop it. */
export const scenario: Scenario = {
  name: 'try-idle',
  screen: 'What to try: Closing idle tabs',
  given: 'idle',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Next to go', 'Keep open'] },
};
