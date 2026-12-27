import type { Scenario } from '../scenario';

/** Suggested groups are only shown: nothing has moved yet. */
export const scenario: Scenario = {
  name: 'suggest-tab-groups',
  screen: 'Tabs: Suggest tab groups',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ type: '>suggest tab groups' }, { press: 'Enter' }],
  expect: { words: ['Suggest tab groups', 'Nothing moves until you say so'] },
};
