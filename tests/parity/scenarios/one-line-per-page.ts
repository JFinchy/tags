import type { Scenario } from '../scenario';

/** Move down one, then tick the row the highlight is on: the icon turns into a checkbox. */
export const scenario: Scenario = {
  name: 'one-line-per-page',
  screen: 'What to try: New: one line per page',
  sizes: ['dialog', 'page', 'narrow'],
  themes: ['dark', 'light'],
  steps: [{ press: 'ArrowDown' }, { press: 'Alt+Enter' }],
  expect: { words: ['1 selected', 'Save and close'] },
};
