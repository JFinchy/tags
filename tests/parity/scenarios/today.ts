import type { Scenario } from '../scenario';

/** The pages used today as text to change and copy. */
export const scenario: Scenario = {
  name: 'today',
  screen: 'Tabs: What I did today',
  release: 'all',
  given: 'map:What I did today',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: {
    words: [
      'Pages you used today, sorted.',
      'Mail and private sites are left out.',
      'Include links',
      'It knows which pages you used, not what you did on them.',
    ],
  },
};
