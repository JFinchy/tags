import type { Scenario } from '../scenario';

/** What is slowing Chrome down. */
export const scenario: Scenario = {
  name: 'try-power',
  screen: 'What to try: Memory and low power',
  given: 'power',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [],
  expect: { words: ['Low power is off', 'Suspend'] },
};
