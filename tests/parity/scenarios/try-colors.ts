import type { Scenario } from '../scenario';

/** A press keeps a theme. */
export const scenario: Scenario = {
  name: 'try-colors',
  screen: 'What to try: Color themes',
  given: 'look',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'theme:"Dracula"' }],
  expect: { words: ['Dracula'] },
};
