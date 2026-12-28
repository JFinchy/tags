import type { Scenario } from '../scenario';

/** The full page keeps every tab in its window's order, so it is one down there. Space shows the highlighted page's summary under the list, without leaving it. */
export const scenario: Scenario = {
  name: 'peek-page',
  screen: 'Tabs: Peek without opening (space)',
  sizes: ['page'],
  themes: ['dark', 'light'],
  steps: [{ press: 'ArrowDown' }, { press: 'Space' }],
  expect: {
    focus: 'search-input',
    highlight: 'Login redirect loops on Safari, issue 471',
    words: ['Same bug, Safari only', 'Goes with:'],
  },
};
