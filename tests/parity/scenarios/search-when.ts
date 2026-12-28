import type { Scenario } from '../scenario';

/** A day in the search is a day, and nothing is offered to be made with it. */
export const scenario: Scenario = {
  name: 'search-when',
  screen: 'Tabs: Search by when',
  release: 'all',
  given: 'map:Search by when',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Last week', 'Search for the word “last week” instead', 'Trending'] },
};
