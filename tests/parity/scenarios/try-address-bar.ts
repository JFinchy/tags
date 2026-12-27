import type { Scenario } from '../scenario';

/** The same, from its own entry; nothing found leads to Tagged. */
export const scenario: Scenario = {
  name: 'try-address-bar',
  screen: 'What to try: Search from the address bar',
  given: 'omni',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  root: 'address-search',
  steps: [{ type: 'no such page' }],
  expect: { words: ['Nothing found. Enter opens Tagged with this search.'] },
};
