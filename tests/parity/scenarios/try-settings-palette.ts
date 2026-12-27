import type { Scenario } from '../scenario';

/** Escape goes from Settings back to the tabs. */
export const scenario: Scenario = {
  name: 'try-settings-palette',
  screen: 'What to try: Settings in the palette',
  given: 'gear',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ press: 'Escape' }],
  expect: { words: ['Tabs', 'Tags', 'Workspaces', 'Site'] },
};
