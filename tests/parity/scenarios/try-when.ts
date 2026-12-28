import type { Scenario } from '../scenario';

/** Yesterday finds pages that were never saved; the word itself can be searched for too. */
export const scenario: Scenario = {
  name: 'try-when',
  screen: 'What to try: Search by when',
  release: 'all',
  given: 'when',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ waitFor: 'badge:"Wednesday, Dec 23"' }, { click: 'link:"Search for the word"' }],
  expect: { words: ['Use it as a date', 'Create workspace “yesterday”'] },
};
