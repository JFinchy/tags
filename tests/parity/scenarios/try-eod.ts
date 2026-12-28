import type { Scenario } from '../scenario';

/** Wrapped up without closing the tabs: what was done, and Undo. */
export const scenario: Scenario = {
  name: 'try-eod',
  screen: 'What to try: End of day',
  release: 'all',
  given: 'eod',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'checkbox[0]' }, { click: 'checkbox[1]' }, { click: 'button:"Wrap up"' }],
  expect: { words: ['Wrapped up.', 'Your session is saved.'], focus: 'button' },
};
