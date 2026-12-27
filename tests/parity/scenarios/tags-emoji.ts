import type { Scenario } from '../scenario';

/** Choosing or clearing an emoji for a tag. */
export const scenario: Scenario = {
  name: 'tags-emoji',
  screen: 'Tags: Emoji',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'nav-tab:"Tags"' }, { click: 'button:"New tag"' }],
  expect: { words: ['Choose an emoji'] },
};
