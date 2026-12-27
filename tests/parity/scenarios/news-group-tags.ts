import type { Scenario } from '../scenario';

/** Tabs dropped into a workspace’s group. */
export const scenario: Scenario = {
  name: 'news-group-tags',
  screen: 'When something happens: Tabs that belong to a workspace',
  given: 'map:Tabs that belong to a workspace',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['2 tabs in the group Trip have no #travel tag yet.', 'Not now'] },
};
