// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePerms, fakeTransport } from '../../fake-transport';
import { pages } from '.';
import { STEPS } from './SetupScreen';

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

const page = (n: number, more = {}) => ({
  id: `t${n}`,
  url: `https://a.test/${n}`,
  title: `Page ${n}`,
  tags: [],
  ...more,
});

function open(step: number, answers: Record<string, unknown> = {}, saved: object = {}) {
  let state: Record<string, unknown> = { step, status: 'active', ...saved };
  const t = fakeTransport({
    'setup.state': () => state,
    'setup.save': (patch: object) => {
      state = { ...state, ...patch };
      return state;
    },
    'setup.counts': { tabs: 12, windows: 1, duplicates: 0, bookmarks: 3000, folders: 40 },
    'adopt.tree': { folders: [{ id: 'f1', title: 'Work', children: [] }] },
    'adopt.get': { selection: { all: false, folderIds: [] } },
    'adopt.set': { result: { added: 3, existing: 0, skipped: 0, duplicates: 0, removed: 0 } },
    'adopt.status': { progress: { state: 'idle', done: 0, total: 0 } },
    'folderTags.status': { state: null },
    'folderTags.preview': {
      folders: [{ folderId: 'f1', folder: 'Work', tag: 'work', pages: 3, ticked: true }],
    },
    'tabs.list': { open: [], saved: [] },
    'tags.suggestForPage': [],
    'importers.status': { state: null },
    'setup.shortcut': { shortcut: '', pressedAt: 0 },
    'palette.query': { results: [] },
    'settings.get': { look: {} },
    'shelf.state': { settings: { enabled: false }, settingsOk: true },
    'duplicates.get': { settings: { action: 'flag' } },
    'performance.get': { view: { settings: { memory: { action: 'flag' } } } },
    ...answers,
  });
  const onHome = vi.fn();
  const onScreen = vi.fn();
  const show = () =>
    render(
      <pages.PageScreen
        screen="setup"
        transport={t.transport}
        perms={fakePerms(true)}
        surface="full-tab"
        onBack={vi.fn()}
        onScreen={onScreen}
        onOpenFull={vi.fn()}
        onHome={onHome}
      />
    );
  show();
  return { ...t, onHome, onScreen, show };
}
const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole('button', { name }));
const title = (step: number) => screen.findByRole('heading', { name: STEPS[step] });

describe('going through it', () => {
  it('has six steps, and changes nothing by only pressing Next', async () => {
    const t = open(0);
    expect(await screen.findByText('3,000')).toBeTruthy();
    for (let step = 0; step < 5; step += 1) {
      await title(step);
      expect(screen.getByText(new RegExp(`Step ${step + 1} of 6`))).toBeTruthy();
      await press('Next');
    }
    await title(5);
    const idle = screen.getByLabelText(/Save and close tabs/) as HTMLInputElement;
    await waitFor(() => expect(idle.disabled).toBe(false));
    expect(idle.checked).toBe(false);
    await press('Start using Tagged');
    await waitFor(() =>
      expect(t.onHome).toHaveBeenCalledWith(expect.stringContaining('You are set'))
    );
    const sent = new Set(t.send.mock.calls.map(([op]) => op));
    for (const op of ['adopt.set', 'commands.run', 'shelf.settings.set', 'settings.set']) {
      expect(sent.has(op), op).toBe(false);
    }
    expect(t.argsOf('setup.save').at(-1)).toEqual({ step: 0, status: 'done' });
  });

  it('comes back to the step it was left at', async () => {
    const t = open(3);
    await title(3);
    await press('Finish later');
    expect(t.argsOf('setup.save')).toEqual([{ step: 3, status: 'active' }]);
    await waitFor(() =>
      expect(t.onHome).toHaveBeenCalledWith(expect.stringContaining('Saved your place'))
    );
  });

  it.each([
    ['Start using Tagged', true],
    ['Finish later', true],
    ['Start using Tagged', false],
  ])('%s leaves when that is written down, so the next screen does not ask again (answers: %s)', async (button, answers) => {
    let settle = () => {};
    const t = open(5, {
      'setup.save': () =>
        new Promise((done, fail) => {
          settle = () => (answers ? done({}) : fail(new Error('no worker')));
        }),
    });
    await title(5);
    await press(button);
    await waitFor(() => expect(t.argsOf('setup.save')).toHaveLength(1));
    expect(t.onHome).not.toHaveBeenCalled();
    // The first step does not flash by.
    expect(screen.getByText(/Step 6 of 6/)).toBeTruthy();
    settle();
    await waitFor(() => expect(t.onHome).toHaveBeenCalledTimes(1));
  });

  it('starts over once finished, and opens on the last step for the old one after it', async () => {
    open(4, {}, { status: 'done' });
    await title(0);
    cleanup();
    open(6);
    await title(5);
  });

  it('can try again when the worker did not answer', async () => {
    let fail = true;
    open(0, {
      'setup.state': () => {
        if (fail) throw new Error('gone');
        return { step: 1, status: 'active' };
      },
    });
    const again = await screen.findByRole('button', { name: 'Try again' });
    fail = false;
    fireEvent.click(again);
    await title(1);
  });
});

describe('bookmarks', () => {
  it('ticks are there after a reload, and are searched on Next', async () => {
    const t = open(1);
    fireEvent.click(await screen.findByLabelText('Work'));
    cleanup();
    t.show();
    expect(((await screen.findByLabelText('Work')) as HTMLInputElement).checked).toBe(true);
    expect(t.argsOf('adopt.set')).toEqual([]);
    await press('Next');
    await title(2);
    expect(t.argsOf('adopt.set')).toEqual([{ all: false, folderIds: ['f1'] }]);
  });

  it('stays, and says so, when they could not be added', async () => {
    open(1, { 'adopt.set': () => Promise.reject(new Error('x')) });
    fireEvent.click(await screen.findByLabelText('Work'));
    await press('Next');
    expect(await screen.findByText(/Your bookmarks were not changed/)).toBeTruthy();
    await title(1);
  });

  it('with none there is nothing to do', async () => {
    open(1, { 'adopt.tree': { folders: [] } });
    expect(await screen.findByText(/no bookmark folders/)).toBeTruthy();
    await press('Next');
    await title(2);
  });

  it('a renamed folder tag is there after a reload', async () => {
    const t = open(1);
    await press('Turn folder names into tags');
    fireEvent.change(await screen.findByLabelText('Tag for Work'), { target: { value: 'job' } });
    cleanup();
    // A new page has a new connection, so nothing in memory helps.
    const again = open(1);
    const field = (await screen.findByLabelText('Tag for Work')) as HTMLInputElement;
    expect(field.value).toBe('job');
    expect([t, again].flatMap((x) => x.argsOf('folderTags.start'))).toEqual([]);
  });
});

describe('open tabs', () => {
  const hints = {
    'tabs.list': {
      open: [page(1), page(2), page(3, { tags: ['x'] }), page(4, { url: 'chrome://flags' })],
      saved: [],
    },
    'tags.suggestForPage': [{ name: 'trip', color: 'blue', count: 2, scope: 'host' }],
  };

  it('suggests only for web pages without tags, and one can be undone', async () => {
    const t = open(2, {
      ...hints,
      'tags.tagPage': { key: 'k', tags: ['trip'] },
      'history.list': () => ({ entries: [{ id: 'h', at: Date.now(), status: 'done' }] }),
      'history.undo': { ok: true, notes: [] },
    });
    await press('Add #trip to Page 1');
    expect(await screen.findByText('Put #trip on “Page 1”.')).toBeTruthy();
    expect(screen.queryByText('Page 1')).toBeNull();
    expect(t.argsOf('tags.suggestForPage')).toHaveLength(2);
    await press('Undo');
    await waitFor(() => expect(t.argsOf('history.undo')).toEqual([{ id: 'h' }]));
  });

  it('those that failed stay in the list', async () => {
    let n = 0;
    open(2, {
      ...hints,
      'tags.tagPage': () => {
        n += 1;
        if (n > 1) throw new Error('x');
        return { key: 'k', tags: [] };
      },
    });
    await press('Add them all');
    expect(await screen.findByText('Not every page could be tagged.')).toBeTruthy();
    expect(screen.queryByText('Page 1')).toBeNull();
    expect(screen.getByText('Page 2')).toBeTruthy();
  });

  it('saves the open tabs before it looks for groups, and never offers to close', async () => {
    const t = open(2, {
      'commands.run': { summary: 'Snapshot saved.' },
      'tidy.windows': { here: true, others: 0 },
      'ai.cancel': {},
      'tidy.plan': {
        status: 'ok',
        windowId: 1,
        method: 'site',
        left: 0,
        groups: [{ name: 'a', tabs: [{ tabId: 1, url: 'https://a.test/1', title: 'One' }] }],
      },
      'tidy.apply': { summary: 'Made 1 group.', undo: { kind: 'group', id: 'g' } },
    });
    await press('Suggest tab groups');
    await press('Make 1 group');
    await screen.findByText('Undo these groups');
    const ops = t.send.mock.calls.map(([op]) => op);
    expect(ops.indexOf('commands.run')).toBeLessThan(ops.indexOf('tidy.plan'));
    expect(screen.queryByText(/Save and close/)).toBeNull();
    // Remembered, so that it can be undone after the page was closed.
    expect(t.argsOf('setup.save')).toEqual([{ tidy: { id: 'g', summary: 'Made 1 group.' } }]);
  });

  it('suggests nothing when they could not be saved', async () => {
    const t = open(2, { 'commands.run': () => Promise.reject(new Error('x')) });
    await press('Suggest tab groups');
    expect(await screen.findByText(/could not be saved first/)).toBeTruthy();
    expect(t.argsOf('tidy.plan')).toEqual([]);
  });

  it('groups made before the page was closed can still be undone', async () => {
    const t = open(
      2,
      { 'tidy.undo': { summary: 'Undone.' } },
      { tidy: { id: 'g', summary: 'Made 2.' } }
    );
    await press('Undo these groups');
    expect(await screen.findByText('Undone.')).toBeTruthy();
    expect(t.argsOf('setup.save')).toEqual([{ tidy: null }]);
    expect(screen.queryByText('Made 2.')).toBeNull();
  });
});

describe('the last two', () => {
  it('sees the shortcut being pressed', async () => {
    let pressedAt = 5;
    open(4, { 'setup.shortcut': () => ({ shortcut: '⌥T', pressedAt }) });
    expect(await screen.findByText(/Press it now to check/)).toBeTruthy();
    pressedAt = 9;
    expect(await screen.findByText(/It works/, {}, { timeout: 2500 })).toBeTruthy();
  });

  it('each choice is saved when it is made', async () => {
    const t = open(5, {
      'settings.set': {},
      'shelf.settings.set': {},
      'duplicates.set': {},
      'performance.set': {},
    });
    await press('Forest');
    await screen.findByText('Forest it is.');
    for (const name of [/Save and close/, /already open/, /Suspend tabs/]) {
      const box = screen.getByLabelText(name) as HTMLInputElement;
      await waitFor(() => expect(box.disabled).toBe(false));
      fireEvent.click(box);
      await waitFor(() => expect(box.disabled).toBe(true));
    }
    await waitFor(() => expect(t.argsOf('performance.set')).toHaveLength(1));
    expect(t.argsOf('settings.set')).toEqual([{ section: 'look', patch: { theme: 'forest' } }]);
    expect(t.argsOf('shelf.settings.set')).toEqual([{ patch: { enabled: true } }]);
    expect(t.argsOf('duplicates.set')).toEqual([{ patch: { action: 'jump' } }]);
    expect(t.argsOf('performance.set')).toEqual([{ patch: { memory: { action: 'suspend' } } }]);
  });
});
