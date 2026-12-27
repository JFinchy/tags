import type { Scenario } from '../scenario';

/** A renamed tab group: the workspace takes the name. */
export const scenario: Scenario = {
  name: 'news-renamed',
  screen: 'When something happens: You renamed a tab group',
  given: 'map:You renamed a tab group',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Rename it"' }],
  expect: { message: /Renamed the workspace to Client/ },
};
