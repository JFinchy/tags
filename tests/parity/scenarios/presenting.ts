import type { Scenario } from '../scenario';

/** A red mark says it is on. History is held back. */
export const scenario: Scenario = {
  name: 'presenting',
  screen: 'Your day: While you present',
  release: 'all',
  given: 'map:While you present',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ press: 'Alt+KeyH' }],
  expect: { words: ['Presenting', 'Not shown while you present', 'Go back'] },
};
