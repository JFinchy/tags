import type { Scenario } from '../scenario';

/** Your own tags are offered while you type. */
export const scenario: Scenario = {
  name: 'tag-suggestions',
  screen: 'What to try: New: tag suggestions',
  release: 'all',
  given: 'suggest',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ type: 's' }],
  expect: { words: ['research', 'New tag', '#res'] },
};
