import type { Scenario } from '../scenario';

/** Workspaces defined by included and excluded tags. */
export const scenario: Scenario = {
  name: 'workspaces-view',
  screen: 'Workspaces: Tags in, tags left out',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'nav-tab:"Workspaces"' }],
  expect: { words: ['New workspace', 'Pages tagged'] },
};
