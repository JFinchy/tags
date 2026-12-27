import type { Scenario } from '../scenario';

/** One line, and “Not now” leaves none. */
export const scenario: Scenario = {
  name: 'try-news',
  screen: 'What to try: One quiet line for news',
  given: 'offers',
  sizes: ['dialog', 'page'],
  themes: ['dark', 'light'],
  steps: [{ waitFor: 'offer:"Pull request 482 was merged"' }],
  expect: { words: ['about it', 'Not now'] },
};
