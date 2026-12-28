import type { Scenario } from '../scenario';

/** What a page led to is saved and closed in one press. */
export const scenario: Scenario = {
  name: 'try-why-open',
  screen: 'What to try: Why is this open?',
  release: 'all',
  given: 'trail',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Save and close the tab it led to"' }],
  // Saving and closing has said “Stashed” since the first release.
  expect: { message: /^(Saved and closed 1 tab|Stashed 1\b)/ },
};
