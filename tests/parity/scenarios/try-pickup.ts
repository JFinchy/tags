import type { Scenario } from '../scenario';

/** The note is done with, and can be undone. */
export const scenario: Scenario = {
  name: 'try-pickup',
  screen: 'What to try: Pick up where you left off',
  release: 'all',
  given: 'pickup',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Done with this note"' }],
  expect: { message: /Cleared the note/ },
};
