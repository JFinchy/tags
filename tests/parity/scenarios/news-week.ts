import type { Scenario } from '../scenario';

/** The line above the list on a Monday. */
export const scenario: Scenario = {
  name: 'news-week',
  screen: 'What to try: Your week',
  release: 'all',
  given: 'week',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Look back"' }],
  expect: { words: ['closed for you', 'Show this on Mondays'] },
};
