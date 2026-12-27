import type { Scenario } from '../scenario';

/** Turning low power on says what it did. */
export const scenario: Scenario = {
  name: 'low-power-on',
  screen: 'When something happens: Low power is on',
  given: 'power',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Turn on now"' }],
  expect: { message: /Low power is on/ },
};
