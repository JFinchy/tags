import type { Scenario } from '../scenario';

/** Jumping to a workspace with the @ prefix in Tabs search. */
export const scenario: Scenario = {
  name: 'workspaces-at',
  screen: 'Workspaces: @ to jump to one',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ type: '@' }],
  expect: { words: ['Client site'] },
};
