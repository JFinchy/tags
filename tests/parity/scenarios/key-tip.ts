import type { Scenario } from '../scenario';

/** The third click on a button with a key mentions it. */
export const scenario: Scenario = {
  name: 'key-tip',
  screen: 'When something happens: Clicked it three times: learn the key',
  release: 'all',
  given: 'map:Clicked it three times: learn the key',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Save and close"' }],
  expect: { message: /Next time, press ⌥S/ },
};
