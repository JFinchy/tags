import type { Scenario } from '../scenario';

/** The page in front stays first, and an arrow swaps the open tabs for the saved pages. */
export const scenario: Scenario = {
  name: 'open-and-saved',
  screen: 'What to try: Open now and Saved',
  release: 'all',
  given: 'n-split-b',
  sizes: ['dialog', 'narrow'],
  themes: ['dark', 'light'],
  steps: [{ press: 'ArrowRight' }],
  expect: { focus: 'search-input', words: ['This page', 'Open now', 'Saved'] },
};
