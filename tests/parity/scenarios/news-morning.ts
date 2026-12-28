import type { Scenario } from '../scenario';

/** The line that offers the tabs of the day before. */
export const scenario: Scenario = {
  name: 'news-morning',
  screen: 'Your day: The next morning',
  release: 'all',
  given: 'map:The next morning',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Good morning.', 'You left off at:', 'Start fresh'] },
};
