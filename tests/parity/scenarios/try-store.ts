import type { Scenario } from '../scenario';

/** See, change and delete what a site has stored. Flip true or false in one click. */
export const scenario: Scenario = {
  name: 'try-store',
  screen: 'What to try: Site: stored data',
  given: 'store',
  release: 'all',
  sizes: ['page'],
  themes: ['dark', 'light'],
  steps: [
    { click: 'button:"Open the full page"' },
    { click: 'button:"Clear all"' },
    { click: 'button:"Cancel"' },
    { click: 'link:"Turn off"' },
  ],
  expect: { message: /debug_mode is now false/ },
};
