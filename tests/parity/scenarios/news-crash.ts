import type { Scenario } from '../scenario';

/** After a crash: the line for news, and “Not now” takes it away. */
export const scenario: Scenario = {
  name: 'news-crash',
  screen: 'When something happens: After a crash',
  given: 'map:After a crash',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Chrome closed unexpectedly', 'Not now'] },
};
