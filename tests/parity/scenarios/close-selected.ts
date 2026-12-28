import type { Scenario } from '../scenario';

/** What is ticked closes with one key, and can be undone. */
export const scenario: Scenario = {
  name: 'close-selected',
  screen: 'What to try: A red Close button',
  release: 'all',
  given: 'n-close',
  sizes: ['dialog', 'narrow'],
  themes: ['dark', 'light'],
  steps: [{ press: 'Alt+KeyX' }],
  expect: { message: /Closed \d/ },
};
