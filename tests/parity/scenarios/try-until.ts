import type { Scenario } from '../scenario';

/** Snoozed until a workspace is switched to. */
export const scenario: Scenario = {
  name: 'try-until',
  screen: 'What to try: Snooze until something happens',
  release: 'all',
  given: 'until',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'choice:"I switch to Lisbon trip"' }],
  expect: { message: /Snoozed “Session cookies and SameSite” until you switch to Lisbon trip/ },
};
