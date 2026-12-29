// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeUndone, FolderTagsPanel, ROWS_SHOWN } from './FolderTagsPanel';
import type { PaletteTransport } from './runtime-client';
import { SetupBanner } from './SetupBanner';
import { SetupView } from './SetupView';

afterEach(cleanup);

type Calls = Array<{ op: string; args: unknown }>;
function fake(handlers: Record<string, (args: never) => unknown> = {}) {
  const calls: Calls = [];
  let state: Record<string, unknown> = { step: 0, status: 'new' };
  const base: Record<string, (args: never) => unknown> = {
    'setup.state': () => state,
    'setup.save': (patch: Record<string, unknown>) => {
      state = { ...state, ...patch };
      return state;
    },
    'setup.counts': () => ({ tabs: 1200, windows: 2, duplicates: 3, bookmarks: 40, folders: 5 }),
    'adopt.tree': () => ({ folders: [] }),
    'adopt.get': () => ({ selection: { all: false, folderIds: [] } }),
    'folderTags.status': () => ({ state: null }),
    'tidy.windows': () => ({ here: true, others: 1 }),
    'importers.status': () => ({ state: null }),
    ...handlers,
  };
  const t: PaletteTransport = {
    send: async (op, args) => {
      calls.push({ op, args });
      const h = base[op];
      if (!h) throw new Error(`no handler for ${op}`);
      return h(args as never) as never;
    },
  };
  return {
    t,
    calls,
    state: () => state,
    set: (s: Record<string, unknown>) => {
      state = s;
    },
  };
}

const heading = () => screen.getByRole('heading', { level: 1 });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('SetupView', () => {
  it('walks forward and back, moving focus to each heading, and writes only the step', async () => {
    const { t, calls, state } = fake();
    render(<SetupView transport={t} onLeave={() => undefined} />);
    expect((await screen.findByTestId('setup-counts')).textContent).toContain('1,200');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Back' }).disabled).toBe(true);
    click('Next');
    await waitFor(() => expect(document.activeElement).toBe(heading()));
    expect(heading().textContent).toBe('Your bookmarks');
    expect(state()).toMatchObject({ step: 1, status: 'active' });
    click('Back');
    await waitFor(() => expect(heading().textContent).toBe('Welcome to Tagged'));
    // Skipping everything changes nothing but the step.
    const writes = calls.filter((c) => /set|start|apply|run|step|undo/.test(c.op.split('.')[1]!));
    expect(writes.filter((c) => c.op !== 'setup.state')).toEqual([]);
  });

  it('resumes where the person left, and a finished one starts again', async () => {
    const partway = fake();
    partway.set({ step: 3, status: 'active' });
    render(<SetupView transport={partway.t} onLeave={() => undefined} />);
    await waitFor(() => expect(heading().textContent).toBe('Coming from another extension?'));
    cleanup();
    const finished = fake();
    finished.set({ step: 4, status: 'done' });
    render(<SetupView transport={finished.t} onLeave={() => undefined} />);
    await waitFor(() => expect(heading().textContent).toBe('Welcome to Tagged'));
  });

  it('takes a snapshot before the tabs preview, offers no stash and close, and keeps Undo', async () => {
    const env = fake({
      'commands.run': () => ({ summary: 'Snapshot saved (4 tabs)' }),
      'tidy.plan': () => ({
        status: 'ok',
        windowId: 1,
        method: 'site',
        left: 0,
        groups: [{ name: 'a', tabs: [{ tabId: 1, url: 'https://a.test/', title: 'A' }] }],
      }),
      'tidy.apply': () => ({ summary: 'Grouped 2 tabs', undo: { kind: 'group', id: 'g1' } }),
      'tidy.undo': () => ({ summary: 'Ungrouped 2 tabs' }),
    });
    env.set({ step: 2, status: 'active' });
    render(<SetupView transport={env.t} onLeave={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Suggest groups' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Make tab groups' }));
    expect(screen.queryByRole('button', { name: /Stash and close/ })).toBeNull();
    await screen.findByText('Grouped 2 tabs');
    const ops = env.calls.map((c) => c.op);
    expect(ops.indexOf('commands.run')).toBeLessThan(ops.indexOf('tidy.plan'));
    expect(env.state().tidy).toEqual({ id: 'g1', summary: 'Grouped 2 tabs' });
    // Back and Next: the Undo is still offered.
    click('Back');
    click('Next');
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(env.state().tidy).toBeNull());
  });

  it('does not preview when the snapshot fails', async () => {
    const env = fake({
      'commands.run': () => {
        throw new Error('quota');
      },
    });
    env.set({ step: 2, status: 'active' });
    render(<SetupView transport={env.t} onLeave={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Suggest groups' }));
    await screen.findByText('That did not work.');
    expect(env.calls.map((c) => c.op)).not.toContain('tidy.plan');
  });

  it('Finish later keeps the place; Shelf stays off unless turned on', async () => {
    const env = fake({ 'shelf.settings.set': () => ({}) });
    env.set({ step: 1, status: 'active' });
    const left = vi.fn();
    render(<SetupView transport={env.t} onLeave={left} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Finish later' }));
    expect(env.state()).toMatchObject({ step: 1, status: 'active' });
    await waitFor(() => expect(left).toHaveBeenCalled());
    cleanup();
    env.set({ step: 5, status: 'active' });
    render(<SetupView transport={env.t} onLeave={left} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Leave it off' }));
    // Not "the last message": the next step asks for its own things at once.
    await waitFor(() => expect(env.state()).toMatchObject({ step: 6 }));
    expect(env.calls.map((c) => c.op)).not.toContain('shelf.settings.set');
  });
});

describe('the shortcut step and the summary', () => {
  it('shows the shortcut once it is set and says when it was pressed', async () => {
    let now = { shortcut: '', pressedAt: 5 };
    const env = fake({ 'setup.shortcut': () => now, 'setup.openShortcuts': () => ({}) });
    env.set({ step: 4, status: 'active' });
    render(<SetupView transport={env.t} onLeave={() => undefined} />);
    await screen.findByText(/No shortcut is set yet/);
    click("Open Chrome's shortcut settings");
    expect(env.calls.map((c) => c.op)).toContain('setup.openShortcuts');
    now = { shortcut: 'Alt+K', pressedAt: 5 };
    // A press from before this screen does not count.
    await screen.findByText(/Press it now/, {}, { timeout: 3_000 });
    now = { shortcut: 'Alt+K', pressedAt: 9 };
    await screen.findByText(/It works/, {}, { timeout: 3_000 });
  });

  it('says what was done and where it is, then Finish closes it for good', async () => {
    const env = fake({
      'adopt.get': () => ({ selection: { all: false, folderIds: ['7'] } }),
      'folderTags.status': () => ({ state: jobState('done', 400) }),
      'setup.shortcut': () => ({ shortcut: '', pressedAt: 0 }),
      'shelf.state': () => ({ settings: { enabled: false } }),
    });
    env.set({ step: 6, status: 'active', tidy: { id: 'g', summary: 'Grouped 3 tabs' } });
    const left = vi.fn();
    render(<SetupView transport={env.t} onLeave={left} />);
    const summary = (await screen.findByTestId('setup-summary')).textContent;
    for (const text of ['1 folder.', '400 tags added', 'Grouped 3 tabs.', 'Not set.', 'Off.']) {
      expect(summary).toContain(text);
    }
    click('Finish');
    await waitFor(() => expect(env.state()).toMatchObject({ status: 'done' }));
    await waitFor(() => expect(left).toHaveBeenCalled());
  });

  it('leaves when that is written down: the banner on the next screen reads it', async () => {
    let written = () => {};
    const env = fake({
      'setup.shortcut': () => ({ shortcut: '', pressedAt: 0 }),
      'shelf.state': () => ({ settings: { enabled: false } }),
      'setup.save': () =>
        new Promise<void>((r) => {
          written = r;
        }),
    });
    env.set({ step: 6, status: 'active' });
    const left = vi.fn();
    render(<SetupView transport={env.t} onLeave={left} />);
    await screen.findByTestId('setup-summary');
    click('Finish');
    await waitFor(() => expect(env.calls.some((c) => c.op === 'setup.save')).toBe(true));
    expect(left).not.toHaveBeenCalled();
    expect(screen.getByTestId('setup-summary')).toBeTruthy();
    written();
    await waitFor(() => expect(left).toHaveBeenCalledTimes(1));
  });
});

describe('when it shows', () => {
  it('offers to resume a setup left partway, and Dismiss ends it', async () => {
    const env = fake();
    env.set({ step: 2, status: 'active' });
    const resume = vi.fn();
    render(<SetupBanner transport={env.t} onResume={resume} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Resume setup' }));
    expect(resume).toHaveBeenCalled();
    click('Dismiss');
    expect(screen.queryByTestId('setup-banner')).toBeNull();
    expect(env.state()).toMatchObject({ status: 'done', step: 2 });
  });

  it.each(['new', 'done'])('says nothing when the setup is %s', async (status) => {
    const env = fake();
    env.set({ step: 0, status });
    render(<SetupBanner transport={env.t} onResume={() => undefined} />);
    await waitFor(() => expect(env.calls).toHaveLength(1));
    expect(screen.queryByTestId('setup-banner')).toBeNull();
  });
});

describe('tagging carries on when the person moves away (B1)', () => {
  /** A worker whose batches wait until the test lets each one through. */
  function slow(first = jobState('running', 0)) {
    let job: ReturnType<typeof jobState> | null = null;
    const waiting: Array<() => void> = [];
    const env = fake({
      'folderTags.status': () => ({ state: job }),
      'folderTags.preview': () => ({ folders: rows(2) }),
      'folderTags.start': () => {
        job = first;
        return { ok: true, state: job };
      },
      'folderTags.step': () =>
        new Promise((resolve) =>
          waiting.push(() => {
            const done = Math.min(400, (job?.done ?? 0) + 200);
            job = jobState(done === 400 ? 'done' : 'running', done);
            resolve({ state: job });
          })
        ),
    });
    return {
      ...env,
      put: (next: ReturnType<typeof jobState> | null) => {
        job = next;
      },
      waiting,
      batch: async () => {
        await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
        waiting.shift()?.();
      },
    };
  }

  it('goes on after Next, shows the progress there, and finishes', async () => {
    const env = slow();
    env.set({ step: 1, status: 'active' });
    render(<SetupView transport={env.t} onLeave={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Show folder tags' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add tags from 1 folder' }));
    await env.batch();
    click('Next');
    await waitFor(() => expect(heading().textContent).toBe('Your open tabs'));
    expect((await screen.findByTestId('folder-tags-progress')).textContent).toContain('200 of 400');
    await env.batch();
    await waitFor(() => expect(screen.queryByTestId('folder-tags-progress')).toBeNull());
    expect(env.calls.filter((c) => c.op === 'folderTags.step')).toHaveLength(2);
  });

  it('the summary says it is not finished, never that it is done', async () => {
    const env = slow();
    env.put(jobState('stopped', 200));
    env.set({ step: 6, status: 'active' });
    render(<SetupView transport={env.t} onLeave={() => undefined} />);
    const summary = await screen.findByTestId('setup-summary');
    await waitFor(() => expect(summary.textContent).toContain('Not finished: 200 of 400'));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
  });

  it('a page opened again picks up an unfinished run by itself', async () => {
    const env = slow();
    env.put(jobState('running', 200));
    env.set({ step: 6, status: 'active' });
    render(<SetupView transport={env.t} onLeave={() => undefined} />);
    const summary = await screen.findByTestId('setup-summary');
    await waitFor(() => expect(summary.textContent).toContain('Not finished: 200 of 400'));
    await env.batch();
    await waitFor(() => expect(summary.textContent).toContain('400 tags added to 400 pages'));
  });

  it('an unfinished Undo says so and is picked up too', async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    let job: ReturnType<typeof jobState> | null = jobState('undoing', 400);
    const env = fake({
      'folderTags.status': () => ({ state: job }),
      'folderTags.undo': () =>
        new Promise((resolve) => {
          release = () => {
            calls += 1;
            job = null;
            resolve({
              status: 'undone',
              counts: { tagged: 0, added: 0, full: 0, removed: 4, kept: 0, left: 0 },
            });
          };
        }),
    });
    render(<FolderTagsPanel transport={env.t} />);
    await screen.findByText(/Taking folder tags back/);
    await waitFor(() => expect(env.calls.map((c) => c.op)).toContain('folderTags.undo'));
    release();
    await screen.findByText(/tags taken back from 4 pages/);
    expect(calls).toBe(1);
  });

  it('a failed batch stops asking, and offers Continue', async () => {
    const env = fake({
      'folderTags.status': () => ({ state: jobState('running', 200) }),
      'folderTags.step': () => {
        throw new Error('gone');
      },
    });
    render(<FolderTagsPanel transport={env.t} />);
    await screen.findByText(/That did not finish/);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
    expect(env.calls.filter((c) => c.op === 'folderTags.step')).toHaveLength(1);
  });
});

describe('after review R1', () => {
  it('opens by saying what Tagged is', async () => {
    render(<SetupView transport={fake().t} onLeave={() => undefined} />);
    const view = await screen.findByTestId('setup-view');
    expect(view.textContent).toContain('find your open tabs, bookmarks and saved pages');
    expect(view.textContent).toContain('about two minutes');
    expect(view.textContent).toContain('Nothing is closed or changed without asking');
  });

  it('adds the ticked folders when the person presses Next', async () => {
    let release: () => void = () => undefined;
    const env = fake({
      'adopt.tree': () => ({ folders: [{ id: '7', title: 'Work', children: [] }] }),
      'adopt.status': () => ({ progress: { state: 'running', done: 1, total: 2 } }),
      'adopt.set': () =>
        new Promise((resolve) => {
          release = () =>
            resolve({ result: { added: 2, existing: 0, skipped: 0, duplicates: 0, removed: 0 } });
        }),
    });
    env.set({ step: 1, status: 'active' });
    render(<SetupView transport={env.t} onLeave={() => undefined} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Work' }));
    click('Next');
    await screen.findByText(/Starting|Indexed/);
    expect(heading().textContent).toBe('Your bookmarks');
    expect(env.calls.find((c) => c.op === 'adopt.set')?.args).toEqual({
      all: false,
      folderIds: ['7'],
    });
    release();
    await waitFor(() => expect(heading().textContent).toBe('Your open tabs'));
  });

  it('takes no tick before the saved ones are read, so none is overwritten', async () => {
    let release: () => void = () => undefined;
    const env = fake({
      'adopt.get': () =>
        new Promise((resolve) => {
          release = () => resolve({ selection: { all: false, folderIds: [] } });
        }),
    });
    env.set({ step: 1, status: 'active' });
    render(<SetupView transport={env.t} onLeave={() => undefined} />);
    const all = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'All bookmarks' });
    expect(all.disabled).toBe(true);
    await waitFor(() => expect(env.calls.map((c) => c.op)).toContain('adopt.get'));
    release();
    await waitFor(() => expect(all.disabled).toBe(false));
  });

  it('leaving without a tick adds nothing', async () => {
    const env = fake();
    env.set({ step: 1, status: 'active' });
    render(<SetupView transport={env.t} onLeave={() => undefined} />);
    await screen.findByRole('button', { name: 'Add to search' });
    click('Next');
    await waitFor(() => expect(heading().textContent).toBe('Your open tabs'));
    expect(env.calls.map((c) => c.op)).not.toContain('adopt.set');
  });

  it('groups this window unless all are asked for', async () => {
    const plan = (windowId: number, tabId: number) => ({
      status: 'ok',
      windowId,
      method: 'site',
      left: 0,
      groups: [{ name: 'a', tabs: [{ tabId, url: 'https://a.test/', title: 'A' }] }],
    });
    const env = fake({
      'commands.run': () => ({ summary: 'Snapshot saved' }),
      'tidy.planAll': () => ({ plans: [plan(1, 1), plan(2, 2)] }),
      'tidy.applyAll': () => ({ summary: 'Grouped both', undo: { kind: 'group', id: 'g' } }),
    });
    env.set({ step: 2, status: 'active' });
    render(<SetupView transport={env.t} onLeave={() => undefined} />);
    const this_ = await screen.findByRole<HTMLInputElement>('radio', { name: /This window only/ });
    expect(this_.checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /All 2 windows/ }));
    click('Suggest groups');
    await screen.findByText('Window 2');
    click('Make tab groups');
    await screen.findByText('Grouped both');
    expect(env.calls.find((c) => c.op === 'tidy.applyAll')?.args).toEqual({
      windows: [
        { windowId: 1, groups: [{ name: 'a', tabs: [{ tabId: 1, url: 'https://a.test/' }] }] },
        { windowId: 2, groups: [{ name: 'a', tabs: [{ tabId: 2, url: 'https://a.test/' }] }] },
      ],
    });
  });

  it("finds the person's own pages on the try step and opens one", async () => {
    const env = fake({
      'setup.shortcut': () => ({ shortcut: '', pressedAt: 0 }),
      'palette.query': () => ({
        query: {},
        tagColors: {},
        now: 0,
        results: [
          { kind: 'tab', key: 'tab:3', tab: { id: 3, title: 'Recipe', url: 'https://a.test/r' } },
        ],
      }),
      'meaning.query': () => ({ results: [] }),
      'results.open': () => ({ tabId: 3, url: 'https://a.test/r', kind: 'tab' }),
    });
    env.set({ step: 4, status: 'active' });
    render(<SetupView transport={env.t} onLeave={() => undefined} />);
    fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'rec' } });
    fireEvent.click(await screen.findByRole('button', { name: /Recipe/ }));
    expect(env.calls.find((c) => c.op === 'results.open')?.args).toEqual({
      target: { kind: 'tab', tabId: 3 },
    });
  });

  it('says which folders share a tag and leaves a nameless one out', async () => {
    const env = fake({
      'folderTags.preview': () => ({ folders: rows(3) }),
    });
    render(<FolderTagsPanel transport={env.t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Show folder tags' }));
    const inputs = await screen.findAllByRole<HTMLInputElement>('textbox');
    for (const box of screen.getAllByRole<HTMLInputElement>('checkbox')) {
      if (!box.checked) fireEvent.click(box);
    }
    fireEvent.change(inputs[0] as HTMLInputElement, { target: { value: 'same' } });
    fireEvent.change(inputs[1] as HTMLInputElement, { target: { value: 'Same' } });
    fireEvent.change(inputs[2] as HTMLInputElement, { target: { value: '#' } });
    expect(screen.getAllByText('2 folders share this tag.')).toHaveLength(2);
    expect(screen.getByText('No tag name: left out.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add tags from 2 folders' })).toBeTruthy();
  });
});

describe('after review R2', () => {
  it('ticks added once are not sent again after the step was left and another page changed them', async () => {
    let saved = { all: false, folderIds: [] as string[] };
    const env = fake({
      'adopt.tree': () => ({ folders: [] }),
      'adopt.get': () => ({ selection: saved }),
      'adopt.set': (args: typeof saved) => {
        saved = args;
        return { result: { added: 1, existing: 0, skipped: 0, duplicates: 0, removed: 0 } };
      },
      'adopt.status': () => ({ progress: { state: 'idle', done: 0, total: 0 } }),
    });
    env.set({ step: 1, status: 'active' });
    render(<SetupView transport={env.t} onLeave={() => undefined} />);
    const all = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'All bookmarks' });
    await waitFor(() => expect(all.disabled).toBe(false));
    fireEvent.click(all);
    click('Next');
    await waitFor(() => expect(heading().textContent).toBe('Your open tabs'));
    // Another Tagged page unticks it.
    saved = { all: false, folderIds: [] };
    click('Next');
    await waitFor(() => expect(heading().textContent).toBe('Coming from another extension?'));
    click('Back');
    click('Back');
    await waitFor(() => expect(heading().textContent).toBe('Your bookmarks'));
    click('Next');
    await waitFor(() => expect(heading().textContent).toBe('Your open tabs'));
    expect(saved.all).toBe(false);
    expect(env.calls.filter((c) => c.op === 'adopt.set')).toHaveLength(1);
  });

  it('a run that broke off is not asked again by the next screen that shows it', async () => {
    const env = fake({
      'folderTags.status': () => ({ state: jobState('running', 200) }),
      'folderTags.step': () => {
        throw new Error('gone');
      },
    });
    render(<FolderTagsPanel transport={env.t} />);
    await screen.findByText(/That did not finish/);
    cleanup();
    render(<FolderTagsPanel transport={env.t} />);
    await screen.findByText(/That did not finish/);
    await waitFor(() =>
      expect(env.calls.filter((c) => c.op === 'folderTags.status').length).toBeGreaterThan(2)
    );
    expect(env.calls.filter((c) => c.op === 'folderTags.step')).toHaveLength(1);
  });

  it('stops asking when another page has replaced the run', async () => {
    let asked = 0;
    const env = fake({
      'folderTags.status': () => ({ state: jobState('running', 200) }),
      'folderTags.step': () => {
        asked += 1;
        if (asked > 2) throw new Error('still asking');
        return { state: { ...jobState('running', 0), id: 'another' } };
      },
    });
    render(<FolderTagsPanel transport={env.t} />);
    await screen.findByRole('button', { name: 'Continue' });
    expect(asked).toBe(1);
  });

  it('moves focus to what was done after Add tags', async () => {
    const env = fake({
      'folderTags.preview': () => ({ folders: rows(2) }),
      'folderTags.start': () => ({ ok: true, state: jobState('running', 0) }),
      'folderTags.step': () => ({ state: jobState('done', 400) }),
    });
    render(<FolderTagsPanel transport={env.t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Show folder tags' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add tags from 1 folder' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('folder-tags-job')));
  });

  it.each([
    [{ here: true, others: 0 }, null],
    [{ here: true, others: 1 }, 'All 2 windows.'],
    [{ here: false, others: 1 }, 'The other window.'],
    [{ here: false, others: 2 }, 'The other 2 windows.'],
  ])('offers only windows that can be grouped: %o', async (windows, label) => {
    const env = fake({ 'tidy.windows': () => windows });
    env.set({ step: 2, status: 'active' });
    render(<SetupView transport={env.t} onLeave={() => undefined} />);
    await screen.findByRole('button', { name: 'Suggest groups' });
    await waitFor(() => expect(env.calls.map((c) => c.op)).toContain('tidy.windows'));
    if (label === null) expect(screen.queryAllByRole('radio')).toHaveLength(0);
    else expect(await screen.findByRole('radio', { name: new RegExp(label) })).toBeTruthy();
    expect(screen.getByTestId('setup-view').textContent).not.toContain('tabs of this window');
  });
});

const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    folderId: `${i}`,
    folder: `Bar / f${i}`,
    tag: `f${i}`,
    pages: 2,
    ticked: i !== 0,
  }));
const jobState = (status: string, done: number) => ({
  id: 'j',
  status,
  done,
  total: 400,
  counts: { tagged: done, added: done, full: 0, removed: 0, kept: 0, left: 0 },
});

describe('FolderTagsPanel', () => {
  it('applies only the ticked rows, with the names as edited', async () => {
    const env = fake({
      'folderTags.preview': () => ({ folders: rows(3) }),
      'folderTags.start': () => ({ ok: true, state: jobState('running', 0) }),
      'folderTags.step': () => ({ state: jobState('done', 400) }),
    });
    render(<FolderTagsPanel transport={env.t} />);
    click('Show folder tags');
    fireEvent.change(await screen.findByLabelText('Tag for Bar / f1'), {
      target: { value: 'mine' },
    });
    fireEvent.click(screen.getByLabelText('Tag the pages in Bar / f2'));
    fireEvent.click(screen.getByLabelText('Tag the pages in Bar / f0'));
    click('Add tags from 2 folders');
    await screen.findByText(/400 tags added to 400 pages/);
    expect(env.calls.find((c) => c.op === 'folderTags.start')?.args).toEqual({
      choices: [
        { folderId: '0', tag: 'f0' },
        { folderId: '1', tag: 'mine' },
      ],
    });
  });

  it('Stop ends it between two batches', async () => {
    let release: (v: unknown) => void = () => undefined;
    const env = fake({
      'folderTags.preview': () => ({ folders: rows(2) }),
      'folderTags.start': () => ({ ok: true, state: jobState('running', 0) }),
      'folderTags.step': () =>
        new Promise((resolve) => {
          release = resolve;
        }),
      'folderTags.stop': () => ({ state: jobState('stopped', 200) }),
    });
    render(<FolderTagsPanel transport={env.t} />);
    click('Show folder tags');
    fireEvent.click(await screen.findByRole('button', { name: 'Add tags from 1 folder' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    release({ state: jobState('running', 200) });
    await screen.findByText(/200 tags added to 200 pages/);
    expect(env.calls.filter((c) => c.op === 'folderTags.step')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Undo folder tags' })).toBeTruthy();
  });

  it('draws a long list a part at a time, and shows nothing in Settings until used', async () => {
    const env = fake({ 'folderTags.preview': () => ({ folders: rows(ROWS_SHOWN + 5) }) });
    const { unmount } = render(<FolderTagsPanel transport={env.t} />);
    click('Show folder tags');
    expect((await screen.findAllByRole('checkbox')).length).toBe(ROWS_SHOWN);
    click(`Show all ${ROWS_SHOWN + 5} folders`);
    expect(screen.getAllByRole('checkbox').length).toBe(ROWS_SHOWN + 5);
    unmount();
    render(<FolderTagsPanel transport={env.t} onlyIfUsed />);
    expect(screen.queryByTestId('folder-tags')).toBeNull();
    // Finding hundreds of checkboxes by role takes seconds on a busy computer.
  }, 20_000);

  it('says what Undo kept', () => {
    expect(describeUndone({ tagged: 0, added: 0, full: 0, removed: 2, kept: 1, left: 0 })).toBe(
      'Undone: tags taken back from 2 pages. 1 page left as it is, because it was used or changed since.'
    );
  });
});
