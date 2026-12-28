import type { Scenario } from '../scenario';

/** Start it, then the list has only what may be seen. */
export const scenario: Scenario = {
  name: 'try-present',
  screen: 'What to try: Presenting',
  release: 'all',
  given: 'present',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Start presenting"' }],
  expect: { rows: ['Fix login redirect loop, pull request 482'] },
};
