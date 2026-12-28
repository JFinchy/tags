import type { Page } from '@playwright/test';
import type { Scenario, Size } from './scenario';

/**
 * Where the new interface has to be before a scenario's own steps, reached as a person gets there.
 * The prototype jumps there by the scenario's `given`.
 */
const settings = (row?: string) => async (page: Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  if (row) await page.locator('[data-part="setting"]').filter({ hasText: row }).click();
};
const site = (tab?: string) => async (page: Page) => {
  await page.locator('[data-part="nav-tab"]').filter({ hasText: 'Site' }).click();
  if (tab) await page.locator('[data-part="segment"]').filter({ hasText: tab }).click();
};
const choosePresenting = async (page: Page) => {
  await page.keyboard.press('Alt+KeyK');
  await page.getByRole('button', { name: 'Start presenting' }).waitFor();
};
const askAbout = async (page: Page) => {
  await page.locator('[data-part="row"]').first().waitFor();
  await page.keyboard.press('Alt+KeyJ');
  await page.getByRole('button', { name: /^Make a workspace with/ }).waitFor();
};
const makeProject = async (page: Page) => {
  await askAbout(page);
  await page.getByRole('button', { name: /^Make a workspace with/ }).click();
  await page.getByRole('heading', { name: 'Pull requests' }).waitFor();
};
const showSteps = async (page: Page) => {
  await page.locator('[data-part="row"]').first().waitFor();
  await page.getByText('Workspaces', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Start: Push to production' }).click();
  await page.getByRole('button', { name: /^Start, and open/ }).waitFor();
};
const search = (text: string) => async (page: Page) => {
  await page.locator('[data-part="row"]').first().waitFor();
  await page.keyboard.type(text);
  await page.locator('.whenline').waitFor();
};
/** The prototype's own sample text, pasted into the search box. */
const PILE =
  'Hey! For the trip:\n1. https://www.visitlisboa.com/en/places/belem-tower (go early)\n2. https://timeout.com/lisbon/stay\n3. https://www.metrolisboa.pt/map, and https://carris.pt/tram-28.\nTickets: https://www.visitlisboa.com/en/places/belem-tower';
const paste = async (page: Page) => {
  await page.locator('[data-part="row"]').first().waitFor();
  await page.locator('[data-part="search-input"]').evaluate((box, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text', text);
    box.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    );
  }, PILE);
  await page.getByText('4 links').waitFor();
};
const snooze = async (page: Page) => {
  await page.locator('[data-part="row"]').first().waitFor();
  await page.keyboard.type('Session cookies');
  const others = page.locator('[data-part="row"]', { hasText: 'pull request 482' });
  await others.first().waitFor({ state: 'detached' });
  await page.keyboard.press('Alt+KeyZ');
  await page.getByText('Or until something happens').waitFor();
};
const whyOpen = async (page: Page) => {
  await page.locator('[data-part="row"]').first().waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Alt+KeyY');
  await page.getByText('When you opened it').waitFor();
};
/** The first two pages, not by a button that has a key. */
const selectTwo = async (page: Page) => {
  const boxes = page.locator('[data-part="row"] [data-part="row-check"]');
  await boxes.nth(1).click({ force: true });
  await boxes.nth(2).click({ force: true });
};
/** Through the list of commands, which has every screen that has no button. */
const command = (words: string) => async (page: Page) => {
  await page.locator('[data-part="row"]').first().waitFor();
  await page.keyboard.type(`>${words}`);
  await page.locator('[data-part="row"]').filter({ hasText: words }).first().click();
  await page.locator('[data-part="panel-title"]').filter({ hasText: words }).waitFor();
};
export const STARTS: Record<string, (page: Page) => Promise<void>> = {
  gear: settings(),
  settings: settings(),
  idle: settings('Closing idle tabs'),
  power: settings('Memory and low power'),
  ai: settings('Suggests tags and what to keep'),
  look: settings('Colors'),
  data: settings('Back up, import and reset'),
  keep: settings('What’s worth keeping?'),
  setup: settings('setup'),
  'n-space': async (page) => {
    await page.locator('[data-part="row"]').first().waitFor();
    await page.keyboard.press('Alt+Shift+Digit1');
    await page.getByRole('button', { name: /^Switch to/ }).click();
    await page.locator('[data-part="workspace-bar"]').waitFor();
  },
  'n-close': selectTwo,
  'n-books': async (page) => {
    await settings('setup')(page);
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByRole('button', { name: 'Look through them' }).waitFor();
  },
  present: (page) => choosePresenting(page),
  'map:Presenting: choose what to show': (page) => choosePresenting(page),
  'map:While you present': async (page) => {
    await choosePresenting(page);
    await page.getByRole('button', { name: 'Start presenting' }).click();
    await page.getByRole('button', { name: 'Presenting', exact: true }).waitFor();
  },
  about: askAbout,
  project: makeProject,
  push: showSteps,
  'map:Steps, for a push to production': showSteps,
  'map:A project, sorted by kind': makeProject,
  'map:Everything about this page (⌥J)': askAbout,
  'map:Search by when': search('last week'),
  when: search('yesterday'),
  'map:Paste a pile of links': paste,
  pile: paste,
  'map:Snooze until something happens': snooze,
  until: snooze,
  trail: whyOpen,
  'map:Why is this open? (⌥Y)': whyOpen,
  'map:Your week, on Mondays': async (page) => {
    await page.locator('[data-part="row"]').first().waitFor();
    await page.keyboard.type('>your week');
    await page.locator('[data-part="row"]').filter({ hasText: 'Your week' }).click();
    await page.getByText('Show this on Mondays').waitFor();
  },
  tips: selectTwo,
  'map:Clicked it three times: learn the key': selectTwo,
  'map:Pages with quotes': async (page) => {
    await page.locator('[data-part="filter"]').filter({ hasText: 'Quotes' }).click();
  },
  today: command('What I did today'),
  eod: command('End of day'),
  'map:End of day': command('End of day'),
  'map:What I did today': command('What I did today'),
  history: (page) => page.keyboard.press('Alt+KeyH'),
  rules: site(),
  site: site(),
  paths: site('Paths'),
  store: site('Stored data'),
  secret: site('Stored data'),
  profiles: site('Test users'),
  ask: async (page) => {
    await page.locator('[data-part="row"]').first().waitFor();
    await page.keyboard.type('>own words');
    await page.locator('[data-part="row"]').filter({ hasText: 'your own words' }).click();
    await page.getByRole('textbox', { name: 'What do you want done?' }).waitFor();
    await page.keyboard.type('suspend everything except github');
    await page.getByRole('button', { name: 'Do it' }).waitFor();
  },
  suggest: async (page) => {
    await page.locator('[data-part="row"]').first().waitFor();
    await page.keyboard.press('Alt+KeyL');
    const input = page.getByRole('combobox', { name: 'Tags' });
    await input.waitFor();
    await input.click();
    await page.keyboard.type('re');
  },
};

/** Screens the dialog only points to (agreed with the user): checked in the full page. */
const FULL_PAGE = [
  'settings-ai',
  'settings-github',
  'settings-health',
  'settings-learned',
  'settings-search',
  'setup',
  'try-ai',
  'try-data',
  'try-keep',
  'try-setup',
  'worth-keeping',
];
export const sizesOf = (s: Scenario): Size[] => (FULL_PAGE.includes(s.name) ? ['page'] : s.sizes);

/** Where the extension says something else than the prototype on purpose. */
const NO_INBOX = 'The made-up Chrome has no Inbox tab before the page that is looked at.';
export const INSTEAD: Record<
  string,
  { why: string; expect?: Scenario['expect']; steps?: Scenario['steps'] }
> = {
  peek: { why: NO_INBOX, steps: [{ press: 'ArrowDown' }, { press: 'Space' }] },
  'tags-that-land': { why: NO_INBOX, steps: [{ press: 'ArrowDown' }, { press: 'Alt+Digit2' }] },
  'settings-health': {
    why: 'It also never visits addresses on your own network, and says so.',
    expect: { words: ['Join them', 'Private sites and addresses on your own network are never'] },
  },
  'site-compare': {
    why: 'Side by side needs Chrome’s split view; the made-up Chrome has none and uses two windows.',
    expect: { message: /in two windows, on the same page/ },
  },
  'settings-search': {
    why: 'Search by meaning needs a model, which the test page does not load.',
    expect: { words: ['Bookmarks to search', 'All bookmarks'] },
  },
  'site-paths': {
    why: 'Addresses are added in the full page: the dialog has a size limit.',
    expect: { words: ['Add path', 'Dashboard'] },
  },
  'site-users': {
    why: 'The test page has no Chrome that could have given access.',
    expect: { words: ['New test user', 'When you choose', 'Allow access'] },
  },
  'try-users': {
    why: 'The test page has no Chrome that could have given access.',
    expect: { words: ['New test user', 'When you choose', 'Allow access'] },
  },
};

/**
 * What Chrome draws itself, where the test page has nothing to show. Each names the test that holds
 * the words and the order to the dialog's.
 */
export const CHROME_DRAWS: Record<string, string> = {
  'address-bar': 'tests/tagged-ui5-address-bar.spec.ts',
  'try-address-bar': 'tests/tagged-ui5-address-bar.spec.ts',
  'small-window': 'tests/tagged-small-window.spec.ts',
};

/**
 * Scenarios that need something nobody has built yet, with its ticket. One that starts to pass
 * fails here until its line is taken out.
 */
export const WAITING: Record<string, string> = {
  'site-pages': 'tags-mhr6',
  'try-keep': 'tags-5vwx',
  'worth-keeping': 'tags-5vwx',
  'suggest-tab-groups': 'tags-zrwy',
};
