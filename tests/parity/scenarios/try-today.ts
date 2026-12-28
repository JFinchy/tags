import type { Scenario } from '../scenario';

/** With links. A test browser may not copy: `today.test.tsx` and the manual pass cover that. */
export const scenario: Scenario = {
  name: 'try-today',
  screen: 'What to try: What I did today',
  release: 'all',
  given: 'today',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'checkbox' }],
  expect: { words: ['Include links', 'Copy'] },
};
