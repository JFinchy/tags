import type { Scenario } from '../scenario';

/** Without AI the piles are sorted by simple rules. */
export const scenario: Scenario = {
  name: 'worth-keeping',
  screen: 'Tabs: What’s worth keeping?',
  given: 'keep',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Continue without AI"' }],
  expect: { words: ['Sorted with simple rules', 'findable later in search'] },
};
