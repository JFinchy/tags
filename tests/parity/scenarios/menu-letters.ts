import type { Scenario } from '../scenario';

/** A letter printed in the actions menu does what it says, without Option. */
export const scenario: Scenario = {
  name: 'menu-letters',
  screen: 'What to try: Open now and Saved',
  release: 'all',
  given: 'n-split-b',
  sizes: ['dialog', 'narrow'],
  themes: ['dark', 'light'],
  steps: [{ press: 'ControlOrMeta+k' }, { press: 'n' }],
  expect: { words: ['Save', 'Cancel'] },
};
