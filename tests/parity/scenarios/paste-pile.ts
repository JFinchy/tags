import type { Scenario } from '../scenario';

/** Only the links are kept, once each, and the ones you have are marked. */
export const scenario: Scenario = {
  name: 'paste-pile',
  screen: 'Tabs: Paste a pile of links',
  release: 'all',
  given: 'map:Paste a pile of links',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['4 links', '1 you already have', 'Belem tower', 'already open', 'Tram 28'] },
};
