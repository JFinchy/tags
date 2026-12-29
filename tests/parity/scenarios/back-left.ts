import type { Scenario } from '../scenario';

/** The left arrow does what the back arrow does: from Settings to the tabs. */
export const scenario: Scenario = {
  name: 'back-left',
  screen: 'What to try: Settings in the palette',
  given: 'gear',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ press: 'ArrowLeft' }],
  expect: { words: ['Tabs', 'Tags', 'Workspaces', 'Site'] },
};
