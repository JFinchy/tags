// @vitest-environment happy-dom
import { DUPLICATE_MATCH_MODES } from '@tag-manager/url';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORK_PROVIDERS } from '../../../../domain/settings/developer-settings';
import { GLOBAL_DUPLICATE_ACTIONS } from '../../../../domain/settings/duplicates-settings';
import {
  COLLAPSED_SUSPEND_CHOICES,
  WORKSPACE_OPEN_CHOICES,
} from '../../../../domain/settings/group-settings';
import {
  BATTERY_TRIGGERS,
  CPU_THRESHOLDS,
  FREE_THRESHOLDS,
  LOW_POWER_MODES,
  MEMORY_ACTIONS,
  SUSPEND_IDLE_MINUTES,
  TAB_BUDGETS,
} from '../../../../domain/settings/performance-settings';
import { PROVIDERS } from '../../../DeveloperOptions';
import { fakePerms, fakeTransport } from '../../fake-transport';
import type { ScreenId, ScreenProps } from '../kit';
import { SettingsScreen } from '../SettingsScreen';
import { pages } from '.';
import { allowCommand } from './AiSteps';
import { BATCH, OLD, sortTab } from './KeepScreen';

afterEach(cleanup);

function open(
  screenId: ScreenId,
  answers: Record<string, unknown>,
  perms = fakePerms(true),
  surface: ScreenProps['surface'] = 'full-tab'
) {
  const t = fakeTransport(answers);
  const props: ScreenProps = {
    transport: t.transport,
    perms,
    onBack: vi.fn(),
    onScreen: vi.fn(),
    surface,
    onOpenFull: vi.fn(async () => undefined),
  };
  const view = render(
    <SettingsScreen
      {...props}
      screen={screenId}
      loadPages={async () => pages}
      look={undefined}
      onLook={vi.fn()}
      onPreview={vi.fn()}
      onHistory={vi.fn()}
      onDay={vi.fn()}
      onShortcuts={vi.fn()}
      onSite={vi.fn()}
      onScreen={vi.fn()}
      onUseOld={vi.fn()}
    />
  );
  return { ...t, perms, props, view };
}
const button = (name: string | RegExp) => screen.findByRole<HTMLButtonElement>('button', { name });
const press = async (name: string | RegExp) => fireEvent.click(await button(name));
const box = (name: RegExp) => screen.findByRole<HTMLInputElement>('checkbox', { name });
const values = async (name: RegExp) =>
  [...(await screen.findByLabelText<HTMLSelectElement>(name)).options].map((o) => o.value);
const strings = (list: readonly unknown[]) => list.map(String);

/** Presses, and checks Chrome was asked before the press returned, so inside the click. */
async function asksInTheClick(perms: ReturnType<typeof fakePerms>, what: HTMLElement) {
  expect(perms.request).not.toHaveBeenCalled();
  fireEvent.click(what);
  expect(perms.request).toHaveBeenCalledTimes(1);
}

const power = (more: Record<string, unknown> = {}, lowPower = {}) => ({
  view: {
    settings: {
      memory: { freeThreshold: 'off', action: 'flag', tabBudget: 'off' },
      lowPower: {
        mode: 'auto',
        battery: 'off',
        cpuThreshold: 'off',
        suspendIdleMin: SUSPEND_IDLE_MINUTES[0],
        lightenPages: false,
        pauseExtensions: false,
        ...lowPower,
      },
    },
    settingsOk: true,
    memory: { status: 'unavailable' },
    cpu: {},
    battery: {},
    lowPower: { state: { on: false, reasons: [] } },
    flagged: [],
    audio: [],
    idleOverDay: [],
    overBudget: [],
    kept: {},
    duplicates: 0,
    memoryStalled: false,
    ...more,
  },
});
const calm = { extensions: [], granted: false, paused: 0 };

describe('memory and low power', () => {
  it('offers exactly what the worker accepts', async () => {
    open('power', { 'performance.get': power(), 'calm.extensions': calm });
    expect(await values(/^Low power$/)).toEqual(strings(LOW_POWER_MODES));
    expect(await values(/^On battery/)).toEqual(strings(BATTERY_TRIGGERS));
    expect(await values(/^When the computer is busy/)).toEqual(strings(CPU_THRESHOLDS));
    expect(await values(/^In low power, suspend/)).toEqual(strings(SUSPEND_IDLE_MINUTES));
    expect(await values(/^Memory is low/)).toEqual(strings(FREE_THRESHOLDS));
    expect(await values(/^When memory runs low/)).toEqual(strings(MEMORY_ACTIONS));
    expect(await values(/^Tell me when I pass/)).toEqual(strings(TAB_BUDGETS));
  });
  it('sends a number as a number', async () => {
    const s = open('power', {
      'performance.get': power(),
      'performance.set': {},
      'calm.extensions': calm,
    });
    fireEvent.change(await screen.findByLabelText(/^Tell me when I pass/), {
      target: { value: '50' },
    });
    await waitFor(() =>
      expect(s.argsOf('performance.set')).toEqual([{ patch: { memory: { tabBudget: 50 } } }])
    );
  });
  it.each([
    ['Lighten open pages', { origins: ['<all_urls>'] }],
    ['Pause extensions', { permissions: ['management'] }],
  ])('%s: asked inside the click, and a no changes nothing', async (name, what) => {
    const perms = fakePerms(false, false);
    const s = open('power', { 'performance.get': power(), 'calm.extensions': calm }, perms);
    const tick = await box(new RegExp(`^${name}`));
    await waitFor(() => expect(tick.disabled).toBe(false));
    await asksInTheClick(perms, tick);
    expect(perms.request).toHaveBeenCalledWith(what);
    await screen.findByText(/Chrome said no/);
    expect(s.argsOf('performance.set')).toEqual([]);
  });
  it('the dialog has all of it but the two switches that need access', async () => {
    const s = open('power', { 'performance.get': power() }, fakePerms(true), 'popover');
    expect(await values(/^Low power$/)).toEqual(strings(LOW_POWER_MODES));
    expect(screen.queryByRole('checkbox')).toBeNull();
    await press('Open the full page');
    expect(s.props.onOpenFull).toHaveBeenCalledWith('extensions');
    expect(s.argsOf('calm.extensions')).toEqual([]);
  });
  it('warns when extensions are paused and can no longer be turned on', async () => {
    open('power', {
      'performance.get': power(),
      'calm.extensions': { ...calm, paused: 2, granted: false },
    });
    expect((await screen.findByRole('alert')).textContent).toContain('chrome://extensions');
  });
});

describe('duplicates, groups and developer options', () => {
  it('offer exactly what the worker accepts', async () => {
    open('habits', {
      'duplicates.get': {
        settings: { action: 'flag', match: 'exact' },
        noTwins: { installed: false, dedupeEnabled: false },
      },
      'duplicates.refresh': {},
      'groups.settings.get': { settings: { workspaceOpen: 'group', suspendCollapsed: 'off' } },
    });
    await screen.findAllByRole('combobox');
    const offered = screen
      .getAllByRole<HTMLSelectElement>('combobox')
      .map((s) => [...s.options].map((o) => o.value));
    expect(offered).toContainEqual(strings(GLOBAL_DUPLICATE_ACTIONS));
    expect(offered).toContainEqual(strings(DUPLICATE_MATCH_MODES));
    expect(offered).toContainEqual(strings(WORKSPACE_OPEN_CHOICES));
    expect(offered).toContainEqual(strings(COLLAPSED_SUSPEND_CHOICES));
  });
  it('names every provider', () => {
    expect(PROVIDERS.map(([id]) => id).sort()).toEqual([...WORK_PROVIDERS].sort());
  });
});

describe('AI', () => {
  const status = (more = {}) => ({
    server: 'off',
    url: '',
    model: '',
    hasKey: false,
    granted: false,
    builtin: { prompt: false, summary: false },
    ...more,
  });
  it('asks for that one address inside the click, and drops the key from the page', async () => {
    const perms = fakePerms(false);
    const on = status({
      server: 'custom',
      url: 'http://localhost:9/v1',
      granted: true,
      hasKey: true,
    });
    const s = open(
      'ai',
      {
        'ai.status': status(),
        'ai.set': { status: on },
        'ai.models': { models: ['m'], hidden: 1 },
      },
      perms
    );
    await press(/^Another app/);
    fireEvent.change(screen.getByLabelText('Address'), {
      target: { value: 'http://localhost:9/v1' },
    });
    const key = screen.getByLabelText<HTMLInputElement>(/^Key/);
    fireEvent.change(key, { target: { value: 'sk-1' } });
    await asksInTheClick(perms, await button('Connect'));
    await screen.findByText('Choose a model to finish.');
    expect(screen.queryByLabelText(/^Key/)).toBeNull();
    expect(s.argsOf('ai.set')).toEqual([
      { server: 'custom', url: 'http://localhost:9/v1', apiKey: 'sk-1' },
    ]);
    expect(screen.getByText(/someone else’s computer/)).toBeTruthy();
  });
  const ollama = { server: 'ollama', url: 'http://localhost:11434/v1', granted: true };
  it.each([
    [{ models: [], hidden: 0, problem: 'forbidden-origin' }, /refused Tagged/],
    [{ models: [], hidden: 0, problem: 'unreachable' }, /Ollama is not answering/],
    [{ models: [], hidden: 0 }, /has no model/],
    [{ models: [], hidden: 2 }, /has no model/],
  ])('never says to choose a model when there is none to choose: %j', async (answer, text) => {
    open('ai', {
      'ai.status': status(),
      'ai.set': { status: status(ollama) },
      'ai.models': answer,
    });
    await press(/^Ollama/);
    await press('Connect');
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByText(/Choose a model/)).toBeNull();
    expect(screen.queryByText('AI is ready')).toBeNull();
    expect(screen.queryByLabelText('Model')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try it' })).toBeNull();
  });
  it('looks again by itself on coming back from the app, and keeps the steps meanwhile', async () => {
    let answer: unknown = { models: [], hidden: 0, problem: 'forbidden-origin' };
    open('ai', { 'ai.status': status(ollama), 'ai.models': () => answer });
    await screen.findByText(/refused Tagged/);
    expect(screen.getByText(/OLLAMA_ORIGINS=|OLLAMA_ORIGINS "/)).toBeTruthy();
    let say: (v: unknown) => void = () => undefined;
    answer = new Promise((resolve) => {
      say = resolve;
    });
    fireEvent.focus(window);
    expect(screen.getByText(/refused Tagged/)).toBeTruthy();
    say({ models: ['m'], hidden: 0 });
    expect(await screen.findByLabelText('Model')).toBeTruthy();
    expect(screen.queryByText(/refused Tagged/)).toBeNull();
  });
  it('says it is ready only when the app still has the chosen model', async () => {
    open('ai', {
      'ai.status': status({ ...ollama, model: 'gone' }),
      'ai.models': { models: ['m'], hidden: 0 },
    });
    expect(await screen.findByText(/no longer has gone/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Where to use it' })).toBeNull();
    expect(screen.queryByText('AI is ready')).toBeNull();
    cleanup();
    open('ai', {
      'ai.status': status({ ...ollama, model: 'm' }),
      'ai.models': { models: ['m'], hidden: 0 },
    });
    expect(await screen.findByText('AI is ready')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Where to use it' })).toBeTruthy();
    expect(screen.getByText('Ollama is connected and uses m.')).toBeTruthy();
    // The form is out of the way until it is asked for.
    expect(screen.queryByLabelText('Address')).toBeNull();
    await press('Change app or address');
    expect(screen.getByLabelText<HTMLInputElement>('Address').value).toBe(ollama.url);
  });
  it.each([
    [{ tags: ['cake'], source: 'local', model: 'm' }, /It works\..*cake\. From m on this computer/],
    [{ tags: [], source: 'local', model: 'm' }, /It works\..*no tags this time/],
    [{ tags: [], problem: 'timeout' }, /^The model took too long\.$/],
    // Ollama failed and Chrome's own answered: both are said.
    [{ tags: ['cake'], source: 'builtin', problem: 'unreachable' }, /did not answer.*built-in AI/],
    [{ tags: [] }, /^No model answered\.$/],
  ])('tries the model on a made-up page: %j', async (answer, text) => {
    const s = open('ai', {
      'ai.status': status({ ...ollama, model: 'm' }),
      'ai.models': { models: ['m'], hidden: 0 },
      'ai.suggestTags': answer,
    });
    await press('Try it');
    expect(await screen.findByText(text)).toBeTruthy();
    expect(s.argsOf('ai.suggestTags')).toEqual([
      expect.objectContaining({ url: 'https://example.com/lemon-cake', kind: 'model' }),
    ]);
  });
  it('asks Chrome again inside the click when access was taken away', async () => {
    const perms = fakePerms(true);
    const s = open(
      'ai',
      {
        'ai.status': status({ ...ollama, granted: false }),
        'ai.set': { status: status(ollama) },
        'ai.models': { models: ['m'], hidden: 0 },
      },
      perms
    );
    expect(await screen.findByText('Ollama is not connected')).toBeTruthy();
    expect(s.argsOf('ai.models')).toEqual([]);
    await asksInTheClick(perms, await button('Allow and reconnect'));
    expect(await screen.findByLabelText('Model')).toBeTruthy();
  });
  it('gives each system the command that lasts there', () => {
    const o = 'chrome-extension://x';
    expect(allowCommand(o, 'mac')).toBe(`launchctl setenv OLLAMA_ORIGINS "${o}"`);
    expect(allowCommand(o, 'windows')).toBe(`setx OLLAMA_ORIGINS "${o}"`);
    expect(allowCommand(o, 'other')).toBe(`OLLAMA_ORIGINS="${o}" ollama serve`);
  });
  it.each([
    'https://api.openai.com/v1',
    'http://192.168.1.2:11434',
    'http://localhost.evil.com',
  ])('never asks for %s', async (url) => {
    const perms = fakePerms(false);
    const s = open('ai', { 'ai.status': status() }, perms);
    await press(/^Another app/);
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: url } });
    await press('Connect');
    expect(await screen.findByText(/Only an http address on this computer/)).toBeTruthy();
    expect(perms.request).not.toHaveBeenCalled();
    expect(s.argsOf('ai.set')).toEqual([]);
  });
  it('says that Chrome’s own AI is used when it is there', async () => {
    open('ai', { 'ai.status': status({ builtin: { prompt: true, summary: false } }) });
    expect(await screen.findByText(/uses it by itself/)).toBeTruthy();
  });
});

describe('what Tagged has learned', () => {
  const rule = (more = {}) => ({
    id: 'r',
    kind: 'tag',
    host: 'a.com',
    value: 'news',
    count: 3,
    status: 'offered',
    ...more,
  });
  it('changing one that waits for a yes accepts it first', async () => {
    const s = open('learned', {
      'learned.list': { rules: [rule()] },
      'learned.answer': { done: true },
      'learned.edit': { done: true },
      'tags.suggest': [],
    });
    await press(/^Change/);
    fireEvent.change(screen.getByLabelText('Tag for a.com'), { target: { value: 'press' } });
    await press('Save');
    await screen.findByText('Changed.');
    expect(s.send.mock.calls.map(([op]) => op).filter((op) => /answer|edit/.test(op))).toEqual([
      'learned.answer',
      'learned.edit',
    ]);
    expect(s.argsOf('learned.edit')).toEqual([{ id: 'r', value: 'news', replacement: 'press' }]);
  });
  it('does not claim a change to one that is gone', async () => {
    open('learned', {
      'learned.list': { rules: [rule({ status: 'accepted' })] },
      'learned.delete': { done: false },
      'tags.suggest': [],
    });
    expect(screen.queryByRole('button', { name: /^Always/ })).toBeNull();
    await press(/^Forget/);
    expect(await screen.findByText(/That habit has changed/)).toBeTruthy();
  });
});

describe('GitHub', () => {
  const off = {
    connected: false,
    off: false,
    settings: { offerShelve: false, reviewQueue: false },
  };
  it('asks inside the click, and never leaves the key on the page', async () => {
    const perms = fakePerms(false, false);
    const s = open('github', { 'github.status': off }, perms);
    const field = await screen.findByLabelText<HTMLInputElement>(/^Your key/);
    fireEvent.change(field, { target: { value: ' github_pat_x ' } });
    await asksInTheClick(perms, await button('Connect'));
    expect(field.value).toBe('');
    await screen.findByText(/Chrome said no/);
    expect(s.argsOf('github.connect')).toEqual([]);
  });
  it('finished tabs: sends only what is ticked, with the address that was shown', async () => {
    const t = (tabId: number, ticked: boolean) => ({
      tabId,
      url: `https://github.com/a/b/pull/${tabId}`,
      title: `PR ${tabId}`,
      name: `a/b#${tabId}`,
      state: 'merged',
      ticked,
      reason: ticked ? undefined : 'pinned',
    });
    const s = open('merged', {
      'github.finished': { tabs: [t(1, true), t(2, false)], more: 0 },
      'github.shelve': { summary: 'Saved and closed 1 tab.' },
      'history.list': { entries: [] },
    });
    await press('Save and close 1 tab');
    await screen.findByText('Saved and closed 1 tab.');
    expect(s.argsOf('github.shelve')).toEqual([
      { tabs: [{ tabId: 1, url: 'https://github.com/a/b/pull/1' }] },
    ]);
  });
});

describe('checking saved pages', () => {
  const links = (more = {}) => ({
    status: 'done',
    dead: [],
    notChecked: [],
    unknown: 0,
    total: 3,
    ...more,
  });
  it('goes on from where each batch ended, and adds up what was found', async () => {
    const dead = [{ url: 'https://x.com/', title: 'X' }];
    const s = open('health', {
      'health.duplicates': { groups: [] },
      'health.checkLinks': ({ offset }: { offset: number }) =>
        offset === 0 ? links({ next: 2, dead }) : links({ unknown: 1 }),
    });
    await waitFor(async () => expect((await button('Check links')).disabled).toBe(false));
    await press('Check links');
    await screen.findByText('Every link was looked at.');
    expect(s.argsOf('health.checkLinks')).toEqual([{ offset: 0 }, { offset: 2 }]);
    expect(screen.getByText('3 of 3: 1 broken, 1 did not answer')).toBeTruthy();
  });
  it('leaving stops the check', async () => {
    let answer: (r: unknown) => void = () => undefined;
    const s = open('health', {
      'health.duplicates': { groups: [] },
      'health.checkLinks': () =>
        new Promise((r) => {
          answer = r;
        }),
      'health.cancelLinks': { done: true },
    });
    await waitFor(async () => expect((await button('Check links')).disabled).toBe(false));
    await press('Check links');
    await waitFor(() => expect(s.argsOf('health.checkLinks')).toHaveLength(1));
    s.view.unmount();
    expect(s.argsOf('health.cancelLinks')).toHaveLength(1);
    answer(links({ next: 2 }));
    await new Promise((r) => setTimeout(r, 0));
    expect(s.argsOf('health.checkLinks')).toHaveLength(1);
  });
  it('does not go round for ever when a batch gets no further', async () => {
    const s = open('health', {
      'health.duplicates': { groups: [] },
      'health.checkLinks': links({ next: 0 }),
    });
    await waitFor(async () => expect((await button('Check links')).disabled).toBe(false));
    await press('Check links');
    await screen.findByText('Every link was looked at.');
    expect(s.argsOf('health.checkLinks')).toHaveLength(1);
  });
  it('asks inside the click when it has no access, and checks nothing after a no', async () => {
    const perms = fakePerms(false, false);
    const s = open('health', { 'health.duplicates': { groups: [] } }, perms);
    const check = await button('Check links');
    await waitFor(() => expect(check.disabled).toBe(false));
    await asksInTheClick(perms, check);
    await screen.findByText(/no link was checked/);
    expect(s.argsOf('health.checkLinks')).toEqual([]);
  });
});

describe('suggesting tab groups', () => {
  const plan = (windowId: number, ...groups: string[]) => ({
    status: 'ok',
    windowId,
    method: 'site',
    left: 0,
    groups: groups.map((name, i) => ({
      name,
      source: 'site',
      tabs: [1, 2].map((n) => ({
        tabId: windowId * 100 + i * 10 + n,
        url: `https://${name}.com/${n}`,
        title: `${name} ${n}`,
      })),
    })),
  });
  it('makes only what is left, with the names that were typed', async () => {
    const s = open('tidy', {
      'tidy.windows': { others: 0 },
      'tidy.plan': plan(1, 'news', 'work'),
      'tidy.apply': { summary: 'Made 1 group.', undo: { kind: 'group', id: 'u' } },
      'tidy.undo': { summary: 'Undone.' },
      'ai.cancel': {},
    });
    await press('Not this group: news');
    await press('Leave work 1 out');
    fireEvent.change(screen.getByLabelText('Name of group 1'), { target: { value: 'Job' } });
    await press('Make 1 group');
    await press('Undo');
    await waitFor(() => expect(s.argsOf('tidy.undo')).toEqual([{ id: 'u' }]));
    expect(s.argsOf('tidy.apply')).toEqual([
      {
        windowId: 1,
        mode: 'group',
        groups: [{ name: 'Job', tabs: [{ tabId: 112, url: 'https://work.com/2' }] }],
      },
    ]);
  });
  it('leaving stops the model', async () => {
    const s = open('tidy', {
      'tidy.windows': { others: 0 },
      'tidy.plan': plan(1, 'news'),
      'ai.cancel': {},
    });
    await button('Make 1 group');
    s.view.unmount();
    expect(s.argsOf('ai.cancel')).toHaveLength(1);
  });
});

describe('what’s worth keeping', () => {
  const NOW = 1e12;
  const item = (tabId: number, more = {}) =>
    ({
      tabId,
      title: `Tab ${tabId}`,
      site: 'a.com',
      tags: [],
      lastUsed: NOW,
      ...more,
    }) as never;
  it.each([
    ['the tab you are on, however old', { active: true, lastUsed: 1 }, 'keep'],
    ['a pinned duplicate', { pinned: true, duplicate: true }, 'keep'],
    ['one playing sound', { audible: true, lastUsed: 1 }, 'keep'],
    ['a duplicate', { duplicate: true }, 'save'],
    ['an old one', { lastUsed: NOW - OLD - 1 }, 'save'],
    ['one whose last use is unknown', { lastUsed: 0 }, 'keep'],
  ])('%s', (_, more, pile) => {
    expect(sortTab(item(1, more), NOW, '').to).toBe(pile);
  });
  it('what matters wins over age, but small words do not count', () => {
    const old = item(1, { title: 'The login page', lastUsed: 1 });
    expect(sortTab(old, NOW, 'login work').to).toBe('keep');
    expect(sortTab(old, NOW, 'the').to).toBe('save');
  });
  it('closes in batches and undoes every one, newest first', async () => {
    let at = 0;
    const s = open('keep', {
      'tabs.list': {
        open: Array.from({ length: BATCH + 1 }, (_, i) => item(i + 1, { duplicate: true })),
      },
      'stash.tabs': ({ tabIds }: { tabIds: number[] }) => {
        at++;
        return { summary: `Saved ${tabIds.length}.`, stashed: tabIds.length };
      },
      'history.list': () => ({
        entries: [{ id: `s${at}`, at: Date.now() + 1000, status: 'done' }],
      }),
      'history.undo': { ok: true, notes: [] },
    });
    await press(`Save and close ${BATCH + 1} tabs`);
    await screen.findByText(`Saved ${BATCH}. Saved 1.`);
    await press('Undo');
    await waitFor(() => expect(s.argsOf('history.undo')).toEqual([{ id: 's2' }, { id: 's1' }]));
  });
  it('moving a tab back keeps it open', async () => {
    const s = open('keep', {
      'tabs.list': { open: [item(1, { duplicate: true }), item(2, { duplicate: true })] },
      'stash.tabs': { summary: 'Saved 1.', stashed: 0 },
    });
    await press('Keep: Tab 1');
    await press('Save and close 1 tab');
    await waitFor(() => expect(s.argsOf('stash.tabs')).toEqual([{ tabIds: [2], exact: true }]));
  });
});

describe('backup, import and reset', () => {
  const base = { 'importers.status': { state: null }, 'folderTags.status': { job: null } };
  it('resets only after the word is typed exactly', async () => {
    const s = open('data', { ...base, 'data.reset': { status: 'done' } });
    const field = await screen.findByLabelText(/^Type reset/);
    const go = screen.getByRole<HTMLButtonElement>('button', { name: 'Reset' });
    for (const value of ['', 'Reset', 'reset ']) {
      fireEvent.change(field, { target: { value } });
      expect(go.disabled).toBe(true);
      fireEvent.submit(field.closest('form') as HTMLFormElement);
    }
    expect(s.argsOf('data.reset')).toEqual([]);
    fireEvent.change(field, { target: { value: 'reset' } });
    fireEvent.click(go);
    await screen.findByText(/Tagged is reset/);
    expect(s.argsOf('data.reset')).toEqual([{ confirm: 'reset' }]);
  });
  it('says why a reset is blocked, and does not say it is done', async () => {
    open('data', {
      ...base,
      'data.reset': { status: 'blocked', message: 'An import is running.' },
    });
    fireEvent.change(await screen.findByLabelText(/^Type reset/), { target: { value: 'reset' } });
    await press('Reset');
    expect(await screen.findByText('An import is running.')).toBeTruthy();
    expect(screen.queryByText(/Tagged is reset/)).toBeNull();
  });
  it('an import goes on until it is done, and undo until all is gone', async () => {
    const job = (status: string, done: number) => ({
      id: 'i',
      status,
      format: 'onetab',
      done,
      total: 2,
      counts: {
        added: 1,
        updated: 0,
        unchanged: 0,
        failed: 0,
        private: 0,
        kept: 0,
        removed: 0,
        left: 0,
      },
    });
    let undos = 0;
    const s = open('data', {
      ...base,
      'importers.status': { state: job('running', 0) },
      'importers.step': () => ({
        state: job(s.argsOf('importers.step').length < 2 ? 'running' : 'done', 1),
      }),
      'importers.undo': () =>
        ++undos < 2
          ? { status: 'undoing', counts: { ...job('done', 1).counts, removed: 1 } }
          : { status: 'undone', counts: { ...job('done', 1).counts, removed: 2 } },
    });
    await press('Go on');
    await press('Undo this import');
    await waitFor(() => expect(undos).toBe(2));
    expect(s.argsOf('importers.step')).toHaveLength(2);
  });
});

describe('search', () => {
  const meaning = (more = {}) => ({
    enabled: true,
    indexAll: false,
    allSitesGranted: false,
    model: { state: 'ready', received: 0, total: 3e7 },
    indexed: 1,
    pages: 1,
    excerpts: 0,
    paused: false,
    lightening: false,
    ...more,
  });
  const base = {
    'adopt.tree': {
      folders: [{ id: '1', title: 'Bar', children: [{ id: '2', title: '', children: [] }] }],
    },
    'adopt.get': { selection: { all: false, folderIds: ['1'] } },
    'meaning.status': meaning(),
    'retrieval.stats': { enabled: true, weeks: [], total: 0 },
    'folderTags.status': { job: null },
  };
  it('folders cannot be saved until something changed, and are sent as ticked', async () => {
    const s = open('find', {
      ...base,
      'adopt.set': { result: { status: 'ok' } },
      'adopt.status': { progress: { state: 'idle' } },
    });
    const save = await button('Search these');
    expect(save.disabled).toBe(true);
    fireEvent.click(await box(/^Folder without a name/));
    fireEvent.click(save);
    await waitFor(() =>
      expect(s.argsOf('adopt.set')).toEqual([{ all: false, folderIds: ['1', '2'] }])
    );
  });
  it('every page: asked inside the click, and a no changes nothing', async () => {
    const perms = fakePerms(false, false);
    const s = open('find', base, perms);
    await asksInTheClick(perms, await box(/^Search inside every saved page/));
    await screen.findByText(/Chrome said no, so nothing changed/);
    expect(s.argsOf('meaning.set')).toEqual([]);
  });
  it('taking access back says what it turns off, and needs two presses', async () => {
    const s = open('find', {
      ...base,
      'meaning.status': meaning({ indexAll: true, allSitesGranted: true, lightening: true }),
      'access.removeAllSites': { removed: true },
    });
    const part = await screen.findByRole('region', { name: 'What search understands' });
    await within(part).findByText(/Turns off: Lighten open pages in low power, Search inside/);
    await press('Take back access to all sites');
    expect(s.argsOf('access.removeAllSites')).toEqual([]);
    await press('Take it back?');
    await waitFor(() => expect(s.argsOf('access.removeAllSites')).toHaveLength(1));
  });
});
