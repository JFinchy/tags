import type { Scenario } from '../scenario';

/** From the list of things to try: the same workspace. */
export const scenario: Scenario = {
  name: 'try-project',
  screen: 'What to try: A bigger project',
  release: 'all',
  given: 'project',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: ['Pull requests', 'Issues and tickets', 'Decisions', 'Sites and dashboards'],
  },
};
