import type { Scenario } from '../scenario';

/** Rules, one press from any page. */
export const scenario: Scenario = {
  name: 'try-rules',
  screen: 'What to try: Rules for this site',
  given: 'rules',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['When I save a page, add', 'Changes save as you make them'] },
};
