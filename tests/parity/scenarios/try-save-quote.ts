import type { Scenario } from '../scenario';

/** One press keeps what was selected. */
export const scenario: Scenario = {
  name: 'try-save-quote',
  screen: 'What to try: Save a quote',
  release: 'all',
  given: 'quote',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'button:"Save this quote"' }],
  expect: { message: /^Saved the quote with this page/ },
};
