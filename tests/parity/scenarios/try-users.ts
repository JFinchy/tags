import type { Scenario } from '../scenario';

/** Switch between test users, or save what is stored now as a new one. */
export const scenario: Scenario = {
  name: 'try-users',
  screen: 'What to try: Site: test users',
  given: 'profiles',
  release: 'all',
  sizes: ['page'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Open the full page"' }],
  expect: { words: ['New test user', 'When you choose', 'Use now'] },
};
