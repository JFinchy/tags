import type { Scenario } from '../scenario';

/** A quiet line leads to the pages; archiving all of them empties the list. */
export const scenario: Scenario = {
  name: 'old-pages',
  screen: 'What to try: Not opened for half a year',
  release: 'all',
  given: 'n-old',
  sizes: ['page'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Look at them"' }, { click: 'button:"Archive all"' }],
  expect: { words: ['Not opened for half a year', 'All done.'], message: /Archived \d pages/ },
};
