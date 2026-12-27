import type { Scenario } from '../scenario';

/** The first time, it offers AI and a way on without it. */
export const scenario: Scenario = {
  name: 'try-keep',
  screen: 'What to try: What’s worth keeping?',
  given: 'keep',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Set up AI', 'Continue without AI'] },
};
