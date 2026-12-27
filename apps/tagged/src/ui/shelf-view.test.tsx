// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Command } from 'cmdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MessageMap, MessageOp } from '../background/messages';
import type { RankedResult } from '../domain/palette';
import { DAY_MS, DEFAULT_SHELF_SETTINGS, HOUR_MS } from '../domain/settings';
import type { ShelfPreview } from '../domain/shelf';
import { FullTabShell, routeOf } from './FullTabShell';
import { ResultRow } from './palette-results';
import type { PaletteTransport } from './runtime-client';
import { ShelfView, WelcomeCard } from './ShelfView';
import { formatAge, formatNextSweep, formatShelvesIn } from './shelf-format';

afterEach(cleanup);

const NOW = 1_000 * DAY_MS;
const preview = (over: Partial<ShelfPreview> = {}): ShelfPreview => ({
  now: NOW,
  settings: { ...DEFAULT_SHELF_SETTINGS, enabled: true },
  settingsOk: true,
  kept: [],
  nextSweepAt: NOW + 14 * 60_000,
  upcoming: [
    {
      tabId: 3,
      windowId: 1,
      url: 'https://news.ycombinator.com/item?id=1',
      title: 'Hacker News',
      shelvesAt: NOW + HOUR_MS,
      idleMs: 23 * HOUR_MS,
      tagged: false,
      tagNames: [],
    },
  ],
  recent: [
    {
      id: 'e1',
      sessionId: 's',
      url: 'https://grafana.example/d/1',
      title: 'Grafana latency',
      bookmarkId: 'b1',
      windowId: 1,
      index: 0,
      shelvedAt: NOW - 6 * HOUR_MS,
    },
    {
      id: 'e2',
      sessionId: 's',
      url: 'https://prisma.example/',
      title: 'Prisma docs',
      bookmarkId: 'b2',
      windowId: 1,
      index: 0,
      shelvedAt: NOW - 9 * HOUR_MS,
      undoneAt: NOW - HOUR_MS,
    },
  ],
  ...over,
});

function transportFor(state: ShelfPreview, extra: Partial<Record<MessageOp, unknown>> = {}) {
  const calls: Array<{ op: string; args: unknown }> = [];
  const t: PaletteTransport = {
    async send<K extends MessageOp>(op: K, args: MessageMap[K]['args']) {
      calls.push({ op, args });
      if (op in extra) {
        const r = extra[op];
        if (r instanceof Error) throw r;
        return r as MessageMap[K]['result'];
      }
      if (op === 'shelf.state') return state as MessageMap[K]['result'];
      throw new Error(`unexpected ${op}`);
    },
  };
  return { t, calls };
}

describe('ShelfView', () => {
  it('shows the status line, Upcoming with a warning badge, and Recently shelved with Undo', async () => {
    const { t } = transportFor(preview());
    render(<ShelfView transport={t} />);
    expect(await screen.findByTestId('shelf-status')).toHaveProperty(
      'textContent',
      'Shelf on · next sweep in 14 min'
    );
    const upcoming = within(screen.getByRole('list', { name: 'Upcoming' }));
    expect(upcoming.getByText('Hacker News')).toBeTruthy();
    expect(upcoming.getByText(/shelves in 1h/)).toBeTruthy();
    expect(upcoming.getByText(/untagged/)).toBeTruthy();
    const recent = within(screen.getByRole('list', { name: 'Recently shelved' }));
    expect(recent.getByText('Grafana latency')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Undo Grafana latency' }) as HTMLButtonElement).disabled
    ).toBe(false);
    // An entry that was already undone shows "restored" and cannot be undone again.
    expect(
      (screen.getByRole('button', { name: 'Undo Prisma docs' }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect(recent.getByText('restored')).toBeTruthy();
  });

  it('Shelf now runs a sweep, shows the summary, and refreshes', async () => {
    const { t, calls } = transportFor(preview(), {
      'shelf.sweep': {
        summary: 'Shelved 3',
        result: {
          status: 'ok',
          shelved: 3,
          leftOpen: 0,
          failed: 0,
          failures: [],
          due: 3,
          capped: false,
        },
      },
    });
    render(<ShelfView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Shelf now' }));
    expect((await screen.findByRole('status')).textContent).toBe('Shelved 3');
    expect(calls.filter((c) => c.op === 'shelf.state').length).toBeGreaterThanOrEqual(2);
  });

  it('Shelve now on an Upcoming row shelves just that tab and reports it', async () => {
    const { t, calls } = transportFor(preview(), {
      'shelf.shelve': { summary: 'Shelved Hacker News', result: { status: 'shelved', title: 'x' } },
    });
    render(<ShelfView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Shelve now Hacker News' }));
    expect((await screen.findByRole('status')).textContent).toBe('Shelved Hacker News');
    expect(calls.filter((c) => c.op === 'shelf.shelve')).toEqual([
      { op: 'shelf.shelve', args: { tabId: 3 } },
    ]);
    expect(calls.filter((c) => c.op === 'shelf.sweep')).toEqual([]);
  });

  it('Read later adds an open tab without closing it, and a shelved page by its address', async () => {
    const added = { summary: 'Added 1 to Reading', added: 1 };
    const { t, calls } = transportFor(preview(), {
      'reading.add': added,
      'reading.addLinks': { ...added, counts: { already: 0 } },
    });
    render(<ShelfView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Read later Hacker News' }));
    await screen.findByText('Added 1 to Reading');
    const later = screen.getByRole('button', { name: 'Read later Grafana latency' });
    await waitFor(() => expect(later).toHaveProperty('disabled', false));
    fireEvent.click(later);
    await waitFor(() =>
      expect(calls.filter((c) => c.op.startsWith('reading.'))).toEqual([
        { op: 'reading.add', args: { tabIds: [3] } },
        {
          op: 'reading.addLinks',
          args: { pages: [{ url: 'https://grafana.example/d/1', title: 'Grafana latency' }] },
        },
      ])
    );
  });

  it('says before the click that "Shelve now" on one half of a split takes both panes', async () => {
    const state = preview();
    (state.upcoming[0] as { split?: boolean }).split = true;
    const { t } = transportFor(state);
    render(<ShelfView transport={t} />);
    const button = await screen.findByRole('button', { name: 'Shelve both panes Hacker News' });
    expect(button.textContent).toBe('Shelve both panes');
    expect(screen.getByText(/split view/)).toBeTruthy();
  });

  it('Tag to keep opens the tag editor for that page, and adding a tag keeps the existing ones', async () => {
    const state = preview();
    (state.upcoming[0] as { tagNames: string[] }).tagNames = ['old'];
    const { t, calls } = transportFor(state, {
      'tags.suggest': [],
      'tags.tagPage': { key: 'k', tags: ['old', 'later'] },
    });
    render(<ShelfView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tag to keep Hacker News' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add tags' });
    const input = dialog.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'later' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(calls.find((c) => c.op === 'tags.tagPage')?.args).toEqual({
        url: 'https://news.ycombinator.com/item?id=1',
        title: 'Hacker News',
        tags: ['old', 'later'],
      })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('an interrupted entry says the tab was left open and cannot be undone', async () => {
    const state = preview();
    state.recent = [
      {
        id: 'x',
        sessionId: 's',
        url: 'https://a.example/',
        title: 'Cut short',
        bookmarkId: 'b',
        windowId: 1,
        index: 0,
        shelvedAt: NOW - HOUR_MS,
        undoneAt: NOW - HOUR_MS,
        interrupted: true,
      },
    ];
    const { t } = transportFor(state);
    render(<ShelfView transport={t} />);
    expect(await screen.findByText('interrupted, tab left open')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo Cut short' })).toBeNull();
  });

  it('says so when the last sweep was paused after a long sleep', async () => {
    const { t } = transportFor(preview({ lastSweep: { at: NOW - 1, grace: 'sleep' } }));
    render(<ShelfView transport={t} />);
    expect((await screen.findByTestId('shelf-status')).textContent).toContain(
      'paused one sweep after a long sleep'
    );
  });

  it('Undo sends the entry id and reports the outcome', async () => {
    const { t, calls } = transportFor(preview(), {
      'shelf.undo': { summary: 'Restored "Grafana latency"', result: { status: 'undone' } },
    });
    render(<ShelfView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo Grafana latency' }));
    await screen.findByText('Restored "Grafana latency"');
    expect(calls.find((c) => c.op === 'shelf.undo')?.args).toEqual({ id: 'e1' });
  });

  it('shows the one-time tab-groups notice only when owed; "Turn on" sets unit and dismisses', async () => {
    const quiet = transportFor(preview());
    const { unmount } = render(<ShelfView transport={quiet.t} />);
    await screen.findByTestId('shelf-status');
    expect(screen.queryByTestId('groups-notice')).toBeNull();
    unmount();

    const { t, calls } = transportFor(preview({ groupsNotice: true }), {
      'shelf.settings.set': { settings: DEFAULT_SHELF_SETTINGS },
      'shelf.groupsNotice.dismiss': { dismissed: true },
    });
    render(<ShelfView transport={t} />);
    expect(await screen.findByTestId('groups-notice')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await waitFor(() =>
      expect(calls.some((c) => c.op === 'shelf.groupsNotice.dismiss')).toBe(true)
    );
    expect(calls.find((c) => c.op === 'shelf.settings.set')?.args).toEqual({
      patch: { groups: 'unit' },
    });
  });

  it('Dismiss only dismisses: the setting stays as it was', async () => {
    const { t, calls } = transportFor(preview({ groupsNotice: true }), {
      'shelf.groupsNotice.dismiss': { dismissed: true },
    });
    render(<ShelfView transport={t} />);
    await screen.findByTestId('groups-notice');
    fireEvent.click(
      within(screen.getByTestId('groups-notice')).getByRole('button', { name: 'Dismiss' })
    );
    await waitFor(() =>
      expect(calls.some((c) => c.op === 'shelf.groupsNotice.dismiss')).toBe(true)
    );
    expect(calls.some((c) => c.op === 'shelf.settings.set')).toBe(false);
  });

  it('a failed action says nothing was changed instead of crashing', async () => {
    const { t } = transportFor(preview(), { 'shelf.sweep': new Error('boom') });
    render(<ShelfView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Shelf now' }));
    expect((await screen.findByRole('status')).textContent).toMatch(/Nothing was changed/);
  });

  it('while Shelf is off: the status says so, Shelf now and the choices are disabled', async () => {
    const state = preview({
      settings: { ...DEFAULT_SHELF_SETTINGS, enabled: false },
      upcoming: [],
      nextSweepAt: undefined,
    });
    const { t } = transportFor(state);
    render(<ShelfView transport={t} />);
    expect((await screen.findByTestId('shelf-status')).textContent).toMatch(/Shelf off/);
    expect((screen.getByRole('button', { name: 'Shelf now' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect((screen.getByLabelText('Untagged idle') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByLabelText('Shelf') as HTMLInputElement).checked).toBe(false);
  });

  it('warns when synced settings could not be read', async () => {
    const { t } = transportFor(
      preview({ settingsOk: false, settings: { ...DEFAULT_SHELF_SETTINGS } })
    );
    render(<ShelfView transport={t} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be read/);
  });

  it('settings card offers exactly the §7.9 choices and sends changes as patches', async () => {
    const { t, calls } = transportFor(preview(), {
      'shelf.settings.set': { settings: DEFAULT_SHELF_SETTINGS },
    });
    render(<ShelfView transport={t} />);
    const untagged = (await screen.findByLabelText('Untagged idle')) as HTMLSelectElement;
    expect([...untagged.options].map((o) => o.textContent)).toEqual([
      '12 hours',
      '1 day',
      '3 days',
    ]);
    expect(
      [...(screen.getByLabelText('Tagged idle') as HTMLSelectElement).options].map(
        (o) => o.textContent
      )
    ).toEqual(['3 days', '7 days', '30 days', 'Never']);
    expect(
      [...(screen.getByLabelText('Warning') as HTMLSelectElement).options].map((o) => o.textContent)
    ).toEqual(['1 hour', '2 hours', '6 hours']);
    expect(
      [...(screen.getByLabelText('Sweep') as HTMLSelectElement).options].map((o) => o.textContent)
    ).toEqual(['30 minutes', '1 hour']);
    expect(screen.getByText('always on')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Tagged idle'), { target: { value: 'null' } });
    await waitFor(() =>
      expect(calls.find((c) => c.op === 'shelf.settings.set')?.args).toEqual({
        patch: { taggedIdleMs: null },
      })
    );
    fireEvent.change(untagged, { target: { value: String(12 * HOUR_MS) } });
    await waitFor(() =>
      expect(calls.filter((c) => c.op === 'shelf.settings.set').at(-1)?.args).toEqual({
        patch: { untaggedIdleMs: 12 * HOUR_MS },
      })
    );
  });

  it('the toggle turns Shelf on', async () => {
    const state = preview({ settings: { ...DEFAULT_SHELF_SETTINGS, enabled: false } });
    const { t, calls } = transportFor(state, {
      'shelf.settings.set': { settings: DEFAULT_SHELF_SETTINGS },
    });
    render(<ShelfView transport={t} />);
    fireEvent.click(await screen.findByLabelText('Shelf'));
    await waitFor(() =>
      expect(calls.find((c) => c.op === 'shelf.settings.set')?.args).toEqual({
        patch: { enabled: true },
      })
    );
  });

  it('a state read failure shows an error rather than an empty page', async () => {
    const t: PaletteTransport = { send: async () => Promise.reject(new Error('x')) };
    render(<ShelfView transport={t} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not read Shelf state/);
  });
});

const writes = (calls: ReadonlyArray<{ op: string }>) => calls.filter((c) => c.op.endsWith('.set'));

const off = () => ({ ...preview(), settings: { ...DEFAULT_SHELF_SETTINGS, enabled: false } });

describe('WelcomeCard (onboarding)', () => {
  it('explains Shelf in a sentence; Turn on enables it, Not now changes nothing', async () => {
    const { t, calls } = transportFor(off(), {
      'shelf.settings.set': { settings: DEFAULT_SHELF_SETTINGS },
    });
    const done = vi.fn();
    render(<WelcomeCard transport={t} onDone={done} />);
    expect(screen.getByText(/saved as a bookmark first, then closed/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(writes(calls)).toEqual([]); // the jump box is off by default: nothing is written
    fireEvent.click(screen.getByRole('button', { name: 'Turn on Shelf' }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(2));
    expect(writes(calls)).toEqual([
      { op: 'shelf.settings.set', args: { patch: { enabled: true } } },
    ]);
  });

  it('the jump opt-in is off by default and, when ticked, sets the global action to jump', async () => {
    const { t, calls } = transportFor(off(), {
      'shelf.settings.set': { settings: DEFAULT_SHELF_SETTINGS },
      'duplicates.set': { settings: { action: 'jump', match: 'ignore-hash' } },
    });
    const done = vi.fn();
    render(<WelcomeCard transport={t} onDone={done} />);
    const box = screen.getByRole('checkbox', {
      name: "When I open a page that's already open, jump to it.",
    }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(writes(calls)).toEqual([{ op: 'duplicates.set', args: { patch: { action: 'jump' } } }]);
  });

  it('the suspend opt-in is off by default and, when ticked, sets only memory.action to suspend', async () => {
    const { t, calls } = transportFor(off(), {
      'shelf.settings.set': { settings: DEFAULT_SHELF_SETTINGS },
      'performance.set': {
        settings: {
          memory: { freeThreshold: 0.15, action: 'suspend', tabBudget: 'off' },
          lowPower: {
            mode: 'auto',
            cpuThreshold: 0.7,
            battery: 'off',
            suspendIdleMin: 15,
          },
        },
      },
    });
    const done = vi.fn();
    render(<WelcomeCard transport={t} onDone={done} />);
    const box = screen.getByRole('checkbox', {
      name: "Suspend tabs I haven't used in a while when memory runs low.",
    }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    // Exactly one field: never shelve-untagged, never the free-memory threshold (§7.16 rule 8).
    expect(writes(calls)).toEqual([
      { op: 'performance.set', args: { patch: { memory: { action: 'suspend' } } } },
    ]);
  });

  it('if turning it on fails, it stays on the card and says Shelf stays off', async () => {
    const { t } = transportFor(off(), { 'shelf.settings.set': new Error('quota') });
    const done = vi.fn();
    render(<WelcomeCard transport={t} onDone={done} />);
    fireEvent.click(screen.getByRole('button', { name: 'Turn on Shelf' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/stays off/);
    expect(done).not.toHaveBeenCalled();
  });
});

describe('FullTabShell routing', () => {
  it('routes by hash', () => {
    expect(routeOf('#shelf')).toBe('shelf');
    expect(routeOf('#setup')).toBe('setup');
    expect(routeOf('#welcome')).toBe('setup');
    expect(routeOf('')).toBe('search');
    expect(routeOf('#other')).toBe('search');
  });

  it('opens the Shelf view for #shelf and the setup for #welcome', async () => {
    const { t } = transportFor(off(), { 'setup.state': { step: 0, status: 'new' } });
    window.location.hash = '#shelf';
    render(<FullTabShell transport={t} />);
    expect(await screen.findByTestId('shelf-view')).toBeTruthy();
    cleanup();
    window.location.hash = '#welcome';
    render(<FullTabShell transport={t} />);
    expect(await screen.findByRole('progressbar', { name: 'Setup progress' })).toBeTruthy();
    // Following the hash while mounted (the "Open Shelf" command points an open tab at it).
    window.location.hash = '#shelf';
    fireEvent(window, new HashChangeEvent('hashchange'));
    expect(await screen.findByTestId('shelf-view')).toBeTruthy();
    window.location.hash = '';
  });
});

describe('formatting', () => {
  it('rounds shelves-in labels the way the mockup shows them', () => {
    expect(formatShelvesIn(-1)).toBe('shelves soon');
    expect(formatShelvesIn(0)).toBe('shelves soon');
    expect(formatShelvesIn(1)).toBe('shelves in 1m');
    expect(formatShelvesIn(59 * 60_000 + 1)).toBe('shelves in 1h');
    expect(formatShelvesIn(58 * 60_000 + 1)).toBe('shelves in 59m');
    expect(formatShelvesIn(HOUR_MS)).toBe('shelves in 1h');
    expect(formatShelvesIn(2 * HOUR_MS - 1)).toBe('shelves in 2h');
    expect(formatShelvesIn(2 * HOUR_MS + 29 * 60_000)).toBe('shelves in 2h');
    expect(formatShelvesIn(3 * DAY_MS)).toBe('shelves in 3d');
  });
  it('formats ages and the next sweep', () => {
    expect(formatAge(5 * HOUR_MS)).toBe('5h');
    expect(formatAge(0)).toBe('1m');
    expect(formatAge(3 * DAY_MS)).toBe('3d');
    expect(formatNextSweep(undefined, 0)).toMatch(/not scheduled/);
    expect(formatNextSweep(30_000, 0)).toBe('next sweep in under a minute');
    expect(formatNextSweep(14 * 60_000, 0)).toBe('next sweep in 14 min');
  });
});

describe('the palette row warning', () => {
  const tab = (shelvesAt?: number): RankedResult => ({
    kind: 'tab',
    key: 'tab:1',
    tab: { id: 1, windowId: 1, url: 'https://e.com/1', title: 'Row', shelvesAt },
    archived: false,
    tagNames: [],
  });
  const row = (result: RankedResult, now?: number) =>
    render(
      <Command>
        <Command.List>
          <ResultRow
            result={result}
            active={false}
            picked={false}
            tagColors={{}}
            now={now}
            onActivate={() => undefined}
            onOpen={() => undefined}
            onToggle={() => undefined}
            onActions={() => undefined}
          />
        </Command.List>
      </Command>
    );

  it('shows a clock badge only for a tab with shelvesAt', () => {
    row(tab(Date.now() + 2 * HOUR_MS - 60_000));
    expect(screen.getByText(/shelves in 2h/)).toBeTruthy();
    expect(screen.getByText('⏳').getAttribute('aria-hidden')).toBe('true');
    cleanup();
    row(tab(undefined));
    expect(screen.queryByText(/⏳/)).toBeNull();
  });

  it('counts from the worker clock when one is given, not the page clock', () => {
    const shelvesAt = 5_000_000_000_000; // far from Date.now()
    row(tab(shelvesAt), shelvesAt - 3 * HOUR_MS + 60_000);
    expect(screen.getByText(/shelves in 3h/)).toBeTruthy();
  });

  it('shows what is already set, and keeping it writes nothing', async () => {
    const { t, calls } = transportFor(preview(), {
      'shelf.state': { ...preview(), settings: { ...DEFAULT_SHELF_SETTINGS, enabled: true } },
      'duplicates.get': { settings: { action: 'jump', match: 'ignore-hash' } },
      'performance.get': { view: { settings: { memory: { action: 'flag' } } } },
      'duplicates.set': {},
    });
    const done = vi.fn();
    render(<WelcomeCard transport={t} onDone={done} />);
    const box = () =>
      screen.getByRole('checkbox', {
        name: "When I open a page that's already open, jump to it.",
      }) as HTMLInputElement;
    await waitFor(() => expect(box().checked).toBe(true));
    expect(screen.getByRole('button', { name: 'Turn Shelf off' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep Shelf on' }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(writes(calls)).toEqual([]);
    // Unticking is the person's change.
    fireEvent.click(box());
    fireEvent.click(screen.getByRole('button', { name: 'Keep Shelf on' }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(2));
    expect(writes(calls)).toEqual([{ op: 'duplicates.set', args: { patch: { action: 'flag' } } }]);
  });
});
