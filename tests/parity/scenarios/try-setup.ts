import type { Scenario } from '../scenario';

/** Six optional steps, ending with your colors. */
export const scenario: Scenario = {
  name: 'try-setup',
  screen: 'What to try: First-time setup',
  given: 'setup',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [
    { click: 'button:"Next"' },
    { click: 'button:"Next"' },
    { click: 'button:"Next"' },
    { click: 'button:"Next"' },
    { click: 'button:"Next"' },
  ],
  expect: { words: ['Make it yours', 'Pick your colors', 'Start using Tagged'] },
};
