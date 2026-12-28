import type { Scenario } from '../scenario';

/** Offered on the bookmarks step of the setup. */
export const scenario: Scenario = {
  name: 'old-bookmarks',
  screen: 'What to try: Tidy your bookmarks during setup',
  release: 'all',
  given: 'n-books',
  sizes: ['page'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Look through them"' }],
  expect: {
    words: [
      'Tidy your bookmarks',
      'Never opened',
      'Not opened for a year',
      'Keep',
      'Archive',
      'Delete',
    ],
  },
};
