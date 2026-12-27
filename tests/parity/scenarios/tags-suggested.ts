import type { Scenario } from '../scenario';

/** Local tag suggestions with Add and Not this. */
export const scenario: Scenario = {
  name: 'tags-suggested',
  screen: 'Tags: Suggested tags',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'nav-tab:"Tags"' }, { click: 'button:"Suggest tags"' }],
  expect: { words: ['Suggested tags'] },
};
