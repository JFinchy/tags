import type { Scenario } from '../scenario';

/** What Tagged does by itself on one website. */
export const scenario: Scenario = {
  name: 'site-rules',
  screen: 'Site: Rules',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'nav-tab:"Site"' }],
  expect: { words: ['When I save a page, add', 'All your rules'] },
};
