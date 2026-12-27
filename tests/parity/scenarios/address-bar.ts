import type { Scenario } from '../scenario';

/** `t`, space, words: open tabs first, then saved pages. */
export const scenario: Scenario = {
  name: 'address-bar',
  screen: 'Ways in: Address bar: t, space, search',
  given: 'map:Address bar: t, space, search',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  root: 'address-search',
  steps: [{ type: 'lisbon' }],
  expect: { words: ['Flights to Lisbon in March', 'Go to this tab'] },
};
