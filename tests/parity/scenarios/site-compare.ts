import type { Scenario } from '../scenario';

/** The same page on two addresses, side by side. */
export const scenario: Scenario = {
  name: 'site-compare',
  screen: 'Site: Compare two addresses',
  given: 'paths',
  release: 'all',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Compare side by side"' }],
  expect: { message: /side by side/ },
};
