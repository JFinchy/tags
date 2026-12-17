// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MessageMap, MessageOp } from '../background/messages';
import type { SnapshotDetail, SnapshotSummary } from '../background/snapshots';
import { FullTabShell, routeOf } from './FullTabShell';
import type { PaletteTransport } from './runtime-client';
import { SnapshotsView } from './SnapshotsView';

afterEach(cleanup);

const at = (d: number, hh: number, mm: number) => new Date(2026, 11, d, hh, mm).getTime();
const today = new Date();
const stamp = (hh: number, mm: number) =>
  new Date(today.getFullYear(), today.getMonth(), today.getDate(), hh, mm).getTime();

const ROWS: SnapshotSummary[] = [
  {
    id: 's2',
    takenAt: stamp(9, 5),
    reason: 'before-bulk-close',
    windowCount: 2,
    tabCount: 5,
    notOpen: 3,
    bytes: 2000,
  },
  {
    id: 's1',
    takenAt: at(1, 8, 0),
    reason: 'alarm',
    windowCount: 1,
    tabCount: 2,
    notOpen: 0,
    bytes: 1000,
  },
];
const DETAIL: SnapshotDetail = {
  id: 's2',
  takenAt: ROWS[0]?.takenAt ?? 0,
  reason: 'before-bulk-close',
  windows: [
    {
      windowId: 11,
      focused: true,
      notOpen: 2,
      groups: [],
      tabs: [
        { url: 'https://a.test/open', title: 'Already open', pinned: false, status: 'open' },
        { url: 'https://a.test/gone', title: 'Gone page', pinned: true, status: 'closed' },
        {
          url: 'chrome://settings/',
          title: 'Settings',
          pinned: false,
          status: 'blocked',
          blocked: 'internal',
        },
      ],
    },
    {
      windowId: 12,
      focused: false,
      notOpen: 1,
      groups: [],
      tabs: [{ url: 'https://b.test/', title: 'B', pinned: false, status: 'closed' }],
    },
  ],
};

function makeTransport(overrides: Partial<Record<MessageOp, (args: never) => unknown>> = {}) {
  const calls: Array<{ op: string; args: unknown }> = [];
  const t: PaletteTransport = {
    async send<K extends MessageOp>(op: K, args: MessageMap[K]['args']) {
      calls.push({ op, args });
      const custom = overrides[op];
      if (custom) return (await custom(args as never)) as MessageMap[K]['result'];
      if (op === 'snapshots.list') {
        return { snapshots: ROWS, usage: { count: 2, bytes: 3000 } } as MessageMap[K]['result'];
      }
      if (op === 'snapshots.get') return { snapshot: DETAIL } as MessageMap[K]['result'];
      if (op === 'snapshots.restore') {
        return {
          status: 'restored',
          summary: 'Restored 3 tabs',
          counts: {},
        } as MessageMap[K]['result'];
      }
      if (op === 'snapshots.restoreTab') {
        return { status: 'opened', summary: 'Opened the tab' } as MessageMap[K]['result'];
      }
      if (op === 'snapshots.delete') return { deleted: true } as MessageMap[K]['result'];
      if (op === 'commands.run')
        return { summary: 'Snapshot saved (5 tabs)' } as MessageMap[K]['result'];
      throw new Error(`unexpected ${op}`);
    },
  };
  return { t, calls };
}

describe('the #snapshots route', () => {
  it('routeOf knows it, and the shell has a Snapshots tab that shows the view', async () => {
    expect(routeOf('#snapshots')).toBe('snapshots');
    const { t } = makeTransport();
    window.location.hash = '#snapshots';
    render(<FullTabShell transport={t} />);
    expect(screen.getByRole('tab', { name: 'Snapshots' }).getAttribute('aria-selected')).toBe(
      'true'
    );
    await screen.findByTestId('snapshots-view');
    window.location.hash = '';
  });
});

describe('SnapshotsView', () => {
  it('lists time, reason, window and tab counts, "N not open now", and the storage used', async () => {
    const { t } = makeTransport();
    render(<SnapshotsView transport={t} />);
    const rows = await screen.findAllByTestId('snapshot-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText('Today 09:05')).toBeTruthy();
    expect(
      within(rows[0] as HTMLElement).getByText(/Before closing tabs · 2 windows · 5 tabs/)
    ).toBeTruthy();
    expect(within(rows[0] as HTMLElement).getByText('3 not open now')).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText('all open')).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText(/Automatic · 1 window · 2 tabs/)).toBeTruthy();
    expect(screen.getByTestId('snapshots-storage').textContent).toBe(
      'Storage used: 3 KB in 2 snapshots'
    );
  });

  it('Restore all is off when everything is open, and sends the id when pressed', async () => {
    const { t, calls } = makeTransport();
    render(<SnapshotsView transport={t} />);
    const rows = await screen.findAllByTestId('snapshot-row');
    expect(
      (
        within(rows[1] as HTMLElement).getByRole('button', {
          name: 'Restore all',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    fireEvent.click(within(rows[0] as HTMLElement).getByRole('button', { name: 'Restore all' }));
    await screen.findByText('Restored 3 tabs');
    expect(calls.find((c) => c.op === 'snapshots.restore')?.args).toEqual({ id: 's2' });
  });

  it('expanding lists windows and tabs; Restore window and Open send the right ids; only closed tabs have Open', async () => {
    const { t, calls } = makeTransport();
    render(<SnapshotsView transport={t} />);
    const [first] = await screen.findAllByTestId('snapshot-row');
    fireEvent.click(
      within(first as HTMLElement).getByRole('button', { name: /Expand Today 09:05/ })
    );
    await screen.findByText('Gone page');
    expect(screen.getByRole('region', { name: 'Window 1' })).toBeTruthy();
    expect(screen.getByText('open')).toBeTruthy();
    expect(screen.getByText('not restorable')).toBeTruthy();
    const w1 = screen.getByRole('region', { name: 'Window 1' });
    expect(within(w1).getAllByRole('button', { name: 'Open' })).toHaveLength(1);

    fireEvent.click(
      within(screen.getByRole('region', { name: 'Window 2' })).getByRole('button', {
        name: 'Restore window',
      })
    );
    await waitFor(() => expect(calls.some((c) => c.op === 'snapshots.restore')).toBe(true));
    expect(calls.find((c) => c.op === 'snapshots.restore')?.args).toEqual({
      id: 's2',
      windowIds: [12],
    });

    fireEvent.click(within(w1).getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(calls.some((c) => c.op === 'snapshots.restoreTab')).toBe(true));
    expect(calls.find((c) => c.op === 'snapshots.restoreTab')?.args).toEqual({
      id: 's2',
      windowId: 11,
      tabIndex: 1,
    });
  });

  it('a restore above 50 tabs asks, and only the confirmed button restores', async () => {
    let first = true;
    const { t, calls } = makeTransport({
      'snapshots.restore': (args: { confirmed?: boolean }) => {
        if (first && !args.confirmed) {
          first = false;
          return {
            status: 'confirm',
            wouldOpen: 55,
            summary: 'This opens 55 tabs (more than 50). Restore them?',
          };
        }
        return { status: 'restored', summary: 'Restored 55 tabs', counts: {} };
      },
    });
    render(<SnapshotsView transport={t} />);
    const [row] = await screen.findAllByTestId('snapshot-row');
    fireEvent.click(within(row as HTMLElement).getByRole('button', { name: 'Restore all' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Confirm restore' });
    expect(within(dialog).getByText(/This opens 55 tabs/)).toBeTruthy();
    expect(calls.filter((c) => c.op === 'snapshots.restore')).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore 55 tabs' }));
    await screen.findByText('Restored 55 tabs');
    expect(calls.filter((c) => c.op === 'snapshots.restore').at(-1)?.args).toEqual({
      id: 's2',
      confirmed: true,
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('Cancel on the confirmation sends nothing more', async () => {
    const { t, calls } = makeTransport({
      'snapshots.restore': () => ({ status: 'confirm', wouldOpen: 60, summary: 'x' }),
    });
    render(<SnapshotsView transport={t} />);
    const [row] = await screen.findAllByTestId('snapshot-row');
    fireEvent.click(within(row as HTMLElement).getByRole('button', { name: 'Restore all' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(calls.filter((c) => c.op === 'snapshots.restore')).toHaveLength(1);
  });

  it('Snapshot now runs the command and refreshes; Delete removes the row', async () => {
    const { t, calls } = makeTransport();
    render(<SnapshotsView transport={t} />);
    await screen.findAllByTestId('snapshot-row');
    fireEvent.click(screen.getByRole('button', { name: 'Snapshot now' }));
    await screen.findByText('Snapshot saved (5 tabs)');
    expect(calls.find((c) => c.op === 'commands.run')?.args).toEqual({ id: 'snapshot-now' });
    fireEvent.click(screen.getByRole('button', { name: /Delete snapshot Today 09:05/ }));
    await screen.findByText('Snapshot deleted.');
    expect(calls.find((c) => c.op === 'snapshots.delete')?.args).toEqual({ id: 's2' });
  });

  it('shows an empty state and an error state', async () => {
    const empty = makeTransport({
      'snapshots.list': () => ({ snapshots: [], usage: { count: 0, bytes: 0 } }),
    });
    render(<SnapshotsView transport={empty.t} />);
    await screen.findByText(/No snapshots yet/);
    cleanup();
    const broken = makeTransport({
      'snapshots.list': () => {
        throw new Error('nope');
      },
    });
    render(<SnapshotsView transport={broken.t} />);
    await screen.findByText('Could not read the snapshots from the extension.');
  });

  it('a failed action says nothing was changed', async () => {
    const { t } = makeTransport({
      'snapshots.restore': () => {
        throw new Error('boom');
      },
    });
    render(<SnapshotsView transport={t} />);
    const [row] = await screen.findAllByTestId('snapshot-row');
    fireEvent.click(within(row as HTMLElement).getByRole('button', { name: 'Restore all' }));
    await screen.findByText('That did not work. Nothing was changed.');
  });
});
