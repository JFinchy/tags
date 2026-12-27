import type { Scenario } from '../scenario';

/** A habit it noticed. */
export const scenario: Scenario = {
  name: 'news-habit',
  screen: 'When something happens: A habit it noticed',
  given: 'map:A habit it noticed',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['You often', 'Not now'] },
};
