import type { Scenario } from '../scenario';

/** ⌥2 puts the second tag on the highlighted page and says so, with Undo. */
export const scenario: Scenario = {
  name: 'tags-that-land',
  screen: 'What to try: New: tags that land',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ press: 'ArrowDown' }, { press: 'ArrowDown' }, { press: 'Alt+Digit2' }],
  expect: {
    focus: 'search-input',
    highlight: 'Login redirect loops on Safari, issue 471',
    message: /Took #auth off/,
  },
};
