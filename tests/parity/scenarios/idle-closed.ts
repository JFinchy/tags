import type { Scenario } from '../scenario';

/**
 * Idle tabs are saved and closed, and it says so. The line on the first screen has no named state in the
 * prototype, so this starts from the settings screen that does the same.
 */
export const scenario: Scenario = {
  name: 'idle-closed',
  screen: 'When something happens: Idle tabs were closed',
  given: 'idle',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Save and close now"' }],
  expect: { message: /./ },
};
