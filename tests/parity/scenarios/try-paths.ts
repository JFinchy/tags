import type { Scenario } from '../scenario';

/** Pages you build, on any of the site’s addresses. */
export const scenario: Scenario = {
  name: 'try-paths',
  screen: 'What to try: Site: paths',
  given: 'paths',
  release: 'all',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Compare side by side', 'Products admin'] },
};
