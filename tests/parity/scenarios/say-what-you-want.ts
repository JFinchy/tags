import type { Scenario } from '../scenario';

/** Typed words show the tabs first; one of them can be left out, and only the button does it. */
export const scenario: Scenario = {
  name: 'say-what-you-want',
  screen: 'Tabs: Say what you want done',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [
    { type: 'suspend everything except github' },
    { click: 'row:"Do this"' },
    { waitFor: 'link:"Leave out"' },
    { click: 'link:"Leave out"' },
    { waitFor: 'link:"Put back"' },
    { click: 'link:"Put back"' },
    { click: 'button:"Do it"' },
  ],
  expect: { message: /^Suspended \d+ tabs?/ },
};
