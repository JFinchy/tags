import type { Scenario } from '../scenario';

/** AI is a choice, and going on without it is one too. */
export const scenario: Scenario = {
  name: 'settings-ai',
  screen: 'Settings: AI',
  given: 'settings',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'setting:"Suggests tags and what to keep"' }],
  expect: { words: ['Set up AI', 'Continue without AI'] },
};
