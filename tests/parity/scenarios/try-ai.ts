import type { Scenario } from '../scenario';

/** The ways to have AI. */
export const scenario: Scenario = {
  name: 'try-ai',
  screen: 'What to try: Setting up AI',
  given: 'ai',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Chrome’s built-in AI', 'Ollama'] },
};
