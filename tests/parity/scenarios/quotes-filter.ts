import type { Scenario } from '../scenario';

/** The filter that lists only the pages with a quote. */
export const scenario: Scenario = {
  name: 'quotes-filter',
  screen: 'Tabs: Pages with quotes',
  release: 'all',
  given: 'map:Pages with quotes',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Quotes', '1 quote'] },
};
