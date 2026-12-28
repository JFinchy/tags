import type { Scenario } from '../scenario';

/** The real page in a small window of its own, over the list. */
export const scenario: Scenario = {
  name: 'small-window',
  screen: 'What to try: See the page in a small window',
  release: 'all',
  given: 'n-mini',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['See the page'] },
};
