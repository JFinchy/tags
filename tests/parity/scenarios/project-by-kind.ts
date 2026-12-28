import type { Scenario } from '../scenario';

/** A workspace whose pages stand under what they are. */
export const scenario: Scenario = {
  name: 'project-by-kind',
  screen: 'Workspaces: A project, sorted by kind',
  release: 'all',
  given: 'map:A project, sorted by kind',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: ['Pull requests', 'Issues and tickets', 'Decisions', 'Sites and dashboards'],
  },
};
