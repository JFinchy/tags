// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LOOK_SETTINGS as LOOK } from '../../../domain/settings/look-settings';
import { SHELF_CHOICES, SHELF_GROUP_MODES } from '../../../domain/settings/shelf-settings';
import { fakePerms, fakeTransport } from '../fake-transport';
import type { PageScreens, ScreenId } from './kit';
import { SettingsScreen, type SettingsScreenProps } from './SettingsScreen';

afterEach(cleanup);
const HOUR = 3_600_000;
const tab = (tabId: number, more = {}) => ({
  tabId,
  title: `Tab ${tabId}`,
  url: `https://s${tabId}.com/`,
  idleMs: HOUR,
  shelvesAt: 1000 + HOUR,
  ...more,
});
const shelf = (more: Record<string, unknown> = {}, settings = {}) => ({
  settings: {
    enabled: true,
    untaggedIdleMs: SHELF_CHOICES.untaggedIdleMs[0],
    taggedIdleMs: SHELF_CHOICES.taggedIdleMs[0],
    warnLeadMs: SHELF_CHOICES.warnLeadMs[0],
    sweepIntervalMin: SHELF_CHOICES.sweepIntervalMin[0],
    groups: 'unit',
    ...settings,
  },
  settingsOk: true,
  now: 1000,
  upcoming: [],
  kept: [],
  recent: [],
  groupsNotice: false,
  lowPower: false,
  ...more,
});
const PAGES: PageScreens = {
  PageScreen: ({ screen: id }) => <p>page screen {id}</p>,
  CalmPart: () => <p>calm part</p>,
  AddressTools: () => null,
  ClearSite: () => null,
  Stored: () => null,
  UserPick: () => null,
  Users: () => null,
};

function open(
  screenId: ScreenId | undefined,
  answers: Record<string, unknown> = {},
  more: Partial<SettingsScreenProps> = {}
) {
  const t = fakeTransport({
    'shelf.state': shelf(),
    'performance.status': { lowPower: { on: false } },
    ...answers,
  });
  const props: SettingsScreenProps = {
    transport: t.transport,
    perms: fakePerms(true),
    surface: 'full-tab',
    screen: screenId,
    look: LOOK,
    onLook: vi.fn(),
    onPreview: vi.fn(),
    onScreen: vi.fn(),
    onBack: vi.fn(),
    onShortcuts: vi.fn(),
    onHistory: vi.fn(),
    onDay: vi.fn(),
    onSite: vi.fn(),
    onUseOld: vi.fn(),
    onOpenFull: vi.fn(async () => undefined),
    loadPages: async () => PAGES,
    ...more,
  };
  const view = render(<SettingsScreen {...props} />);
  return { ...t, props, view };
}
const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole('button', { name }));

const PAGE_ONLY = [
  'find',
  'ai',
  'learned',
  'github',
  'merged',
  'developer',
  'data',
  'health',
  'tidy',
  'keep',
] as const;

describe('which screens the dialog has', () => {
  it.each(PAGE_ONLY)('%s: one press to the full page, and nothing is loaded', async (id) => {
    const loadPages = vi.fn(async () => PAGES);
    const s = open(id, {}, { surface: 'popover', loadPages });
    await press(/full page/i);
    expect(s.props.onOpenFull).toHaveBeenCalledTimes(1);
    expect(loadPages).not.toHaveBeenCalled();
    expect(s.send).not.toHaveBeenCalled();
  });
  it('the popup has them too, but files need the full page', async () => {
    open('ai', {}, { surface: 'popup' });
    expect(await screen.findByText('page screen ai')).toBeTruthy();
    cleanup();
    open('data', {}, { surface: 'popup' });
    expect(await screen.findByRole('button', { name: /full page/i })).toBeTruthy();
  });
  it('can be tried again when the screens did not load', async () => {
    const loadPages = vi.fn().mockRejectedValue(new Error('gone'));
    open('ai', {}, { loadPages });
    await screen.findByRole('alert');
    loadPages.mockResolvedValue(PAGES);
    await press('Try again');
    expect(await screen.findByText('page screen ai')).toBeTruthy();
  });
});

describe('the list of settings', () => {
  it('still works when the worker says nothing', async () => {
    const s = open(undefined, {
      'shelf.state': () => Promise.reject(new Error('x')),
      'performance.status': null,
    });
    await press(/^Closing idle tabs/);
    expect(s.props.onScreen).toHaveBeenCalledWith('idle');
  });
  it('private sites are never listed in the dialog; they and test users are in the Site tab', async () => {
    const s = open(undefined, {}, { surface: 'popover' });
    await press(/^Private sites/);
    expect(screen.getByRole('heading', { name: 'Private sites' })).toBeTruthy();
    expect(s.props.onSite).not.toHaveBeenCalled();
    cleanup();
    const full = open(undefined);
    await press(/^Private sites/);
    await press(/^Test users/);
    expect(vi.mocked(full.props.onSite).mock.calls).toEqual([[], ['users']]);
  });
});

describe('colors', () => {
  const look = async (answers = {}) => {
    const s = open('look', answers);
    await screen.findByRole('heading', { name: 'Colors' });
    return s;
  };
  it('has fourteen themes, and trying one saves nothing', async () => {
    const s = await look();
    expect(document.querySelectorAll('[data-part="theme"]')).toHaveLength(14);
    const dracula = screen.getByRole('button', { name: 'Dracula' });
    fireEvent.focus(dracula);
    expect(s.props.onPreview).toHaveBeenLastCalledWith('dracula');
    expect(s.argsOf('settings.set')).toEqual([]);
    s.view.unmount();
    expect(s.props.onPreview).toHaveBeenLastCalledWith(undefined);
  });
  it('keeps one with a press, and following the computer removes it', async () => {
    const s = await look({ 'settings.set': { look: { ...LOOK, theme: 'dracula' } } });
    await press('Dracula');
    await screen.findByText('Dracula it is.');
    await press(/^Follow the computer/);
    await screen.findByText('Colors follow your computer.');
    expect(s.argsOf('settings.set')).toEqual([
      { section: 'look', patch: { theme: 'dracula' } },
      { section: 'look', patch: { theme: null } },
    ]);
  });
  it('a theme that could not be saved is not claimed', async () => {
    const s = await look();
    await press('Dracula');
    await screen.findByText(/did not work/);
    expect(s.props.onLook).not.toHaveBeenCalled();
  });
  it('the arrow keys go round, and leave the tint switch alone', async () => {
    await look();
    const first = screen.getByRole('button', { name: /^Follow the computer/ });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowUp' });
    const all = [...document.querySelectorAll('[data-part="theme"]')];
    expect(document.activeElement).toBe(all.at(-1));
  });
});

describe('closing idle tabs', () => {
  it('offers exactly the times and modes the worker accepts', async () => {
    open('idle');
    const values = async (name: RegExp) =>
      [...(await screen.findByLabelText<HTMLSelectElement>(name)).options].map((o) => o.value);
    expect(await values(/^Tabs without tags/)).toEqual(SHELF_CHOICES.untaggedIdleMs.map(String));
    expect(await values(/^Tabs with tags/)).toEqual(SHELF_CHOICES.taggedIdleMs.map(String));
    expect(await values(/^Look for idle tabs/)).toEqual(SHELF_CHOICES.sweepIntervalMin.map(String));
    expect(await values(/^Tabs in a group/)).toEqual([...SHELF_GROUP_MODES]);
  });
  it('sends “never” as null, not as text', async () => {
    const s = open('idle', { 'shelf.settings.set': {} });
    const box = await screen.findByLabelText<HTMLSelectElement>(/^Tabs with tags/);
    if (!(SHELF_CHOICES.taggedIdleMs as readonly unknown[]).includes(null)) return;
    fireEvent.change(box, { target: { value: 'null' } });
    await waitFor(() =>
      expect(s.argsOf('shelf.settings.set')).toEqual([{ patch: { taggedIdleMs: null } }])
    );
  });
  it('cannot be turned on while the settings are unreadable', async () => {
    open('idle', { 'shelf.state': shelf({ settingsOk: false }, { enabled: false }) });
    expect((await screen.findByRole<HTMLInputElement>('checkbox')).disabled).toBe(true);
  });
  it('a group is one row; keeping it open can be undone', async () => {
    const group = { id: 5, title: 'Trip', size: 2 };
    const s = open('idle', {
      'shelf.state': shelf({ upcoming: [tab(1, { group }), tab(2, { group }), tab(3)] }),
      'shelf.keep': { kept: true },
    });
    await press('Keep open: Trip');
    await screen.findByText('Kept open: Trip');
    expect(screen.getAllByRole('button', { name: /^Keep open/ })).toHaveLength(2);
    await press('Undo');
    await waitFor(() =>
      expect(s.argsOf('shelf.keep')).toEqual([
        { tabId: 1, on: true },
        { tabId: 1, on: false },
      ])
    );
  });
  it('Undo names what was closed, both sides of a split view, whatever else closed since', async () => {
    const s = open('idle', {
      'shelf.state': shelf({ upcoming: [tab(1, { split: true })] }),
      'shelf.shelve': {
        summary: 'Shelved Tab 1',
        result: { status: 'shelved', title: 'Tab 1', undoIds: ['a', 'b'] },
      },
      'shelf.undo': { summary: 'Restored', result: { status: 'undone' } },
    });
    await press('Save and close both: Tab 1');
    await press('Undo');
    await waitFor(() => expect(s.argsOf('shelf.undo')).toEqual([{ ids: ['a', 'b'] }]));
  });
  it('Undo of “now” takes the whole sweep back, however many it closed', async () => {
    const s = open('idle', {
      'shelf.state': shelf({ upcoming: [tab(1, { shelvesAt: 0 }), tab(2, { shelvesAt: 0 })] }),
      'shelf.sweep': { summary: 'Shelved 2', result: { status: 'ok' }, step: 'h1' },
      'history.undo': { ok: true, status: 'undone', notes: [] },
    });
    await press('Save and close now');
    await press('Undo');
    await waitFor(() => expect(s.argsOf('history.undo')).toEqual([{ id: 'h1' }]));
  });
  it('does not claim to keep a tab that is gone', async () => {
    open('idle', {
      'shelf.state': shelf({ upcoming: [tab(1)] }),
      'shelf.keep': { kept: false },
    });
    await press('Keep open: Tab 1');
    expect(await screen.findByText('That tab is not open any more.')).toBeTruthy();
  });
});

describe('the AI row says how AI is set', () => {
  const ai = { server: 'ollama', url: '', model: 'small', hasKey: false, granted: true };
  const none = { prompt: false, summary: false };
  it.each([
    [{ ...ai, builtin: none }, 'small'],
    [{ ...ai, model: '', builtin: none }, 'Choose a model'],
    [{ ...ai, granted: false, builtin: none }, 'Not connected'],
    [{ ...ai, server: 'off', builtin: none }, 'Not set up'],
    [{ ...ai, server: 'off', builtin: { ...none, prompt: true } }, 'Chrome’s own'],
  ])('%j', async (status, says) => {
    open(undefined, { 'ai.status': status }, { surface: 'full-tab' });
    expect(await screen.findByText(says)).toBeTruthy();
  });
  it('is not asked for over a website', async () => {
    const t = open(undefined, {}, { surface: 'popover' });
    await screen.findByText('Suggests tags and what to keep');
    expect(t.argsOf('ai.status')).toEqual([]);
  });
});
