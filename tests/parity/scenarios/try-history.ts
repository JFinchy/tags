import type { Scenario } from '../scenario';

/** One step is undone from the list. */
export const scenario: Scenario = {
  name: 'try-history',
  screen: 'What to try: History',
  given: 'history',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Undo"' }],
  expect: { message: /./ },
};
