import type { Scenario } from '../scenario';

/** A merged pull request: what it would close. */
export const scenario: Scenario = {
  name: 'news-merged',
  screen: 'When something happens: A pull request was merged',
  given: 'map:A pull request was merged',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Pull request 482 was merged', 'Not now'] },
};
