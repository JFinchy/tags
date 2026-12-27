import type { Scenario } from '../scenario';

/** ⌥H opens History, which says what will show up there. */
export const scenario: Scenario = {
  name: 'history',
  screen: 'Tabs: History, undo any step (⌥H)',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ press: 'Alt+KeyH' }],
  expect: { words: ['History', 'ready to undo'] },
};
