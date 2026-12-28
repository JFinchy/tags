import type { Scenario } from '../scenario';

/** The page is back, and Tagged says why. */
export const scenario: Scenario = {
  name: 'news-waited',
  screen: 'When something happens: Something you waited for',
  release: 'all',
  given: 'map:Something you waited for',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: ['Pull request 482 was merged', '“Session cookies and SameSite” is back, as you asked'],
  },
};
