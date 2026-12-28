import type { Scenario } from '../scenario';

/** All of them saved with a tag, and a workspace made of it, in one step. */
export const scenario: Scenario = {
  name: 'try-pile',
  screen: 'What to try: Paste a pile of links',
  release: 'all',
  given: 'pile',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [
    { click: 'input[1]' },
    { type: 'Lisbon plan, trip' },
    { click: 'button:"Make a workspace"' },
  ],
  expect: { message: /Saved 4 pages with #lisbon-plan #trip, now a workspace/ },
};
