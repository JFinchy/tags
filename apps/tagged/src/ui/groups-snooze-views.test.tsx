// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MessageMap, MessageOp, SnoozeView } from '../background/messages';
import type { UpcomingTab } from '../domain/shelf';
import { routeOf } from './FullTabShell';
import { GroupsCard, type PermissionsPort } from './GroupsCard';
import type { PaletteTransport } from './runtime-client';
import { foldGroups } from './ShelfView';
import { formatWake, SnoozedView } from './SnoozedView';

afterEach(cleanup);

const view = (over: Partial<SnoozeView> = {}): SnoozeView => ({
  id: 's1',
  wakeAt: 2_000_000,
  createdAt: 1,
  items: [{ url: 'https://example.com/a', title: 'Alpha' }],
  ...over,
});

function transport(snoozes: SnoozeView[]) {
  const calls: Array<{ op: string; args: unknown }> = [];
  let rows = [...snoozes];
  const t: PaletteTransport = {
    async send<K extends MessageOp>(op: K, args: MessageMap[K]['args']) {
      calls.push({ op, args });
      if (op === 'snooze.list') return { snoozes: rows } as never;
      if (op === 'snooze.wakeNow') {
        rows = rows.filter((r) => r.id !== (args as { id: string }).id);
        return { summary: 'Woke 1 tab', reopened: 1 } as never;
      }
      if (op === 'snooze.cancel') {
        rows = rows.filter((r) => r.id !== (args as { id: string }).id);
        return { summary: 'Snooze cancelled. The page stays saved in Tagged.' } as never;
      }
      throw new Error(`unexpected ${op}`);
    },
  };
  return { t, calls };
}

describe('the #snoozed route', () => {
  it('routes #snoozed to the Snoozed view', () => {
    expect(routeOf('#snoozed')).toBe('snoozed');
    expect(routeOf('#snoozed?x=1')).toBe('search');
  });
});

describe('SnoozedView', () => {
  it('lists snoozes with wake times, and a group as one row', async () => {
    const { t } = transport([
      view(),
      view({
        id: 's2',
        wakeAt: 3_000_000,
        group: { title: 'Research', color: 'red' },
        items: [
          { url: 'https://one.test/1', title: 'One' },
          { url: 'https://two.test/2', title: 'Two' },
        ],
      }),
    ]);
    render(<SnoozedView transport={t} now={() => 1_000_000} />);
    expect(await screen.findByText('Alpha')).toBeTruthy();
    expect(screen.getByText(/Group “Research” · 2 tabs/)).toBeTruthy();
    expect(screen.getAllByText(/^wakes /)).toHaveLength(2);
    expect(screen.getByText('one.test, two.test')).toBeTruthy();
  });

  it('shows an empty state', async () => {
    render(<SnoozedView transport={transport([]).t} />);
    expect(await screen.findByText('Nothing is snoozed.')).toBeTruthy();
  });

  it('a failed row wears the could not wake badge instead of a wake time', async () => {
    const { t } = transport([view({ failed: true })]);
    render(<SnoozedView transport={t} now={() => 1_000_000} />);
    expect(await screen.findByText('could not wake')).toBeTruthy();
    expect(screen.queryByText(/^wakes /)).toBeNull();
  });

  it('Wake now asks the worker and the row goes away', async () => {
    const { t, calls } = transport([view()]);
    render(<SnoozedView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Wake now Alpha' }));
    await screen.findByText('Woke 1 tab');
    expect(calls.find((c) => c.op === 'snooze.wakeNow')?.args).toEqual({ id: 's1' });
    await waitFor(() => expect(screen.queryByText('Alpha')).toBeNull());
  });

  it('Cancel says the page stays saved', async () => {
    const { t, calls } = transport([view()]);
    render(<SnoozedView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel Alpha' }));
    expect(await screen.findByText(/stays saved in Tagged/)).toBeTruthy();
    expect(calls.find((c) => c.op === 'snooze.cancel')?.args).toEqual({ id: 's1' });
  });

  it('a failed action says nothing changed', async () => {
    const t: PaletteTransport = {
      async send<K extends MessageOp>(op: K) {
        if (op === 'snooze.list') return { snoozes: [view()] } as never;
        throw new Error('boom');
      },
    };
    render(<SnoozedView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel Alpha' }));
    expect(await screen.findByText('That did not work. Nothing was changed.')).toBeTruthy();
  });

  it('a list that cannot be read shows an alert', async () => {
    const t: PaletteTransport = {
      async send() {
        throw new Error('down');
      },
    };
    render(<SnoozedView transport={t} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('formatWake shows a weekday inside a week and a date beyond it', () => {
    const now = new Date(2026, 11, 14, 8, 0).getTime();
    expect(formatWake(new Date(2026, 11, 15, 9, 0).getTime(), now)).toMatch(/Tue/);
    expect(formatWake(new Date(2027, 0, 20, 9, 0).getTime(), now)).toMatch(/Jan/);
  });
});

describe('GroupsCard', () => {
  function setup(opts: { granted: boolean; answer?: boolean }) {
    const calls: Array<{ op: string; args: unknown }> = [];
    let suspend = 'off';
    const t: PaletteTransport = {
      async send<K extends MessageOp>(op: K, args: MessageMap[K]['args']) {
        calls.push({ op, args });
        if (op === 'groups.settings.get')
          return { settings: { suspendCollapsed: suspend } } as never;
        if (op === 'groups.settings.set') {
          suspend = (args as { patch: { suspendCollapsed: string } }).patch.suspendCollapsed;
          return { settings: { suspendCollapsed: suspend } } as never;
        }
        throw new Error(`unexpected ${op}`);
      },
    };
    let has = opts.granted;
    const order: string[] = [];
    const permissions: PermissionsPort = {
      contains: async () => has,
      request: vi.fn(async () => {
        order.push('request');
        has = opts.answer ?? true;
        return has;
      }),
      remove: vi.fn(async () => {
        order.push('remove');
        has = false;
        return true;
      }),
    };
    return { t, calls, permissions, order };
  }

  it('saves the suspend-collapsed choice', async () => {
    const { t, calls, permissions } = setup({ granted: false });
    render(<GroupsCard transport={t} permissions={permissions} />);
    const select = await screen.findByRole('combobox');
    fireEvent.change(select, { target: { value: '1h' } });
    await screen.findByText('Saved');
    expect(calls.find((c) => c.op === 'groups.settings.set')?.args).toEqual({
      patch: { suspendCollapsed: '1h' },
    });
  });

  it('turning the toggle on requests the notifications permission from the click, and shows it on', async () => {
    const { t, permissions } = setup({ granted: false });
    render(<GroupsCard transport={t} permissions={permissions} />);
    const toggle = (await screen.findByRole('checkbox')) as HTMLInputElement;
    await waitFor(() => expect(toggle.disabled).toBe(false));
    fireEvent.click(toggle);
    await waitFor(() => expect(permissions.request).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toggle.checked).toBe(true));
  });

  it('a refusal leaves it off and says tabs still come back quietly', async () => {
    const { t, permissions } = setup({ granted: false, answer: false });
    render(<GroupsCard transport={t} permissions={permissions} />);
    const toggle = (await screen.findByRole('checkbox')) as HTMLInputElement;
    await waitFor(() => expect(toggle.disabled).toBe(false));
    fireEvent.click(toggle);
    expect(await screen.findByText(/still come back quietly/)).toBeTruthy();
    expect(toggle.checked).toBe(false);
  });

  it('turning it off removes the permission', async () => {
    const { t, permissions } = setup({ granted: true });
    render(<GroupsCard transport={t} permissions={permissions} />);
    const toggle = (await screen.findByRole('checkbox')) as HTMLInputElement;
    await waitFor(() => expect(toggle.checked).toBe(true));
    fireEvent.click(toggle);
    await waitFor(() => expect(permissions.remove).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toggle.checked).toBe(false));
  });
});

describe('Shelf upcoming: a group is one row', () => {
  const tab = (id: number, group?: { id: number; title: string }): UpcomingTab =>
    ({
      tabId: id,
      title: `t${id}`,
      url: `https://x.test/${id}`,
      shelvesAt: 100 + id,
      idleMs: 1,
      tagged: false,
      tagNames: [],
      ...(group ? { group: { ...group, color: 'blue', size: 2 } } : {}),
    }) as unknown as UpcomingTab;
  it('folds the members of one group, keeps the others in order', () => {
    const rows = foldGroups([
      tab(1),
      tab(2, { id: 7, title: 'G' }),
      tab(3),
      tab(4, { id: 7, title: 'G' }),
    ]);
    expect(rows.map((r) => r.kind)).toEqual(['tab', 'group', 'tab']);
    const g = rows[1];
    expect(g?.kind === 'group' && g.tabs.map((t) => t.tabId)).toEqual([2, 4]);
  });
});
