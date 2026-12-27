import type { Scenario } from '../scenario';

/** One place for everything about a website. */
export const scenario: Scenario = {
  name: 'try-site',
  screen: 'What to try: Site instead of Developer',
  given: 'site',
  release: 'all',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['localhost:3000', 'Test users'] },
};
