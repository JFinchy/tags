import type { Scenario } from '../scenario';

/** Switching to a workspace with a safety warning. */
export const scenario: Scenario = {
  name: 'workspaces-switch',
  screen: 'Workspaces: Switch to one, put the rest away',
  sizes: ['dialog'],
  themes: ['dark', 'light'],
  steps: [{ click: 'nav-tab:"Workspaces"' }],
  expect: { words: ['Client site', 'Switch'] },
};
