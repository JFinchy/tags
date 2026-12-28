import type { Scenario } from '../scenario';

/** Space shows the highlighted page's summary under the list, without leaving it. */
export const scenario: Scenario = {
  name: 'peek',
  screen: 'Tabs: Peek without opening (space)',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ press: 'ArrowDown' }, { press: 'ArrowDown' }, { press: 'Space' }],
  expect: {
    focus: 'search-input',
    highlight: 'Login redirect loops on Safari, issue 471',
    words: ['Same bug, Safari only', 'Goes with:'],
  },
};
