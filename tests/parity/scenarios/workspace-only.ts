import type { Scenario } from '../scenario';

/** In a workspace a bar says so, and one press shows the rest without leaving it. */
export const scenario: Scenario = {
  name: 'workspace-only',
  screen: 'What to try: A workspace that means it',
  release: 'all',
  given: 'n-space',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'workspace-bar button:"Show everything"' }],
  expect: { words: ['Client site', 'Showing everything', 'Leave'] },
};
