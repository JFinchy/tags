// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WorkspaceView } from '../../../background/messages.workspaces';
import type { PaletteTransport } from '../../runtime-client';
import { NextApp } from '../next';
import { WorkspacesScreen } from './WorkspacesScreen';

// Loaded once before, so that the first test does not wait for all of them.
beforeAll(() => import('../small').then(() => undefined));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeWs(overrides: Partial<WorkspaceView> & { id: string; name: string }): WorkspaceView {
  return {
    key: overrides.name.toLowerCase(),
    color: 'blue',
    include: ['work'],
    exclude: [],
    createdAt: 0,
    updatedAt: 0,
    grouped: false,
    elsewhere: [],
    linkable: [],
    preview: {
      matched: [],
      bumped: [],
      conflicts: [],
      emptyExcludes: [],
      truncated: false,
    },
    ...overrides,
  };
}

function makeTransport(
  handler: (op: string, args: unknown) => Promise<unknown> | unknown
): PaletteTransport {
  return {
    send: vi.fn((op: string, args: unknown) =>
      Promise.resolve(handler(op, args))
    ) as unknown as PaletteTransport['send'],
  };
}

describe('sorted by kind of page (tags-ymcc)', () => {
  const page = (url: string, title: string) => ({ url, title, open: false });
  const show = (matched: ReturnType<typeof page>[], kinds: boolean) => {
    const ws = makeWs({ id: 'w', name: 'Login' });
    const transport = makeTransport((op) =>
      op === 'workspaces.list'
        ? { workspaces: [{ ...ws, kinds, preview: { ...ws.preview, matched } }], tagColors: {} }
        : op === 'project.kinds'
          ? { summary: 'Sorted', step: 's' }
          : []
    );
    const onSaid = vi.fn();
    render(
      <WorkspacesScreen
        transport={transport}
        onActiveChange={vi.fn()}
        onSaid={onSaid}
        onProblem={vi.fn()}
      />
    );
    return { transport, onSaid };
  };

  it('stands each page once, under the first kind that fits', async () => {
    show(
      [
        page('https://a.example/', 'Notes'),
        page('https://github.com/a/b/pull/1', 'Decision 14: sessions'),
        page('https://github.com/a/b/issues/2', 'Bug'),
      ],
      true
    );
    const kinds = await screen.findAllByRole('heading', { level: 3 });
    expect(kinds.map((h) => h.textContent)).toEqual([
      'Pull requests',
      'Issues and tickets',
      'Pages',
    ]);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    within(screen.getByRole('list', { name: 'Login, Pull requests' })).getByText(/Decision 14/);
  });

  it('shows 50 of 200 pages at a time, without a heading above nothing', async () => {
    const many = Array.from({ length: 199 }, (_, i) =>
      page(`https://github.com/a/b/pull/${i + 1}`, `PR ${i + 1}`)
    );
    show([page('https://a.example/', 'Notes'), ...many], true);
    await screen.findByText('Pull requests');
    expect(screen.getAllByRole('listitem')).toHaveLength(50);
    expect(screen.queryByText('Pages')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Show more \(150/ }));
    expect(screen.getAllByRole('listitem')).toHaveLength(100);
  });

  it('is switched in the menu, with Undo', async () => {
    const { transport, onSaid } = show([page('https://a.example/', 'Notes')], false);
    fireEvent.click(await screen.findByRole('button', { name: 'More for Login' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Sort by kind of page/ }));
    await waitFor(() => expect(onSaid).toHaveBeenCalledWith('Sorted', 's'));
    expect(transport.send).toHaveBeenCalledWith('project.kinds', { id: 'w', on: true });
  });
});

describe('WorkspacesScreen (tags-4f94, tags-yft3)', () => {
  it('shows conflicts, empty excludes, 0-tag empty message, truncated 200+ count, and omits single-tag repeat', async () => {
    const ws1 = makeWs({
      id: 'w1',
      name: 'Client',
      include: ['work'],
      exclude: ['work', 'ghost'],
      preview: {
        matched: [{ title: 'Dashboard', url: 'https://a.example.com', open: true }],
        bumped: [{ title: 'Secret', url: 'https://b.example.com', open: false, because: ['work'] }],
        conflicts: ['work'],
        emptyExcludes: ['ghost'],
        truncated: true,
      },
      linkable: [42],
    });
    const ws2 = makeWs({
      id: 'w2',
      name: 'Empty',
      include: [],
      exclude: [],
    });

    const transport = makeTransport((op) => {
      if (op === 'workspaces.list') {
        return {
          workspaces: [ws1, ws2],
          renames: [{ groupId: 7, workspaceId: 'w1', name: 'Client', title: 'Client Q1' }],
          tagColors: { work: 'blue' },
        };
      }
      if (op === 'tags.tree') return { rows: [] };
      return { resolved: true, linked: true };
    });

    render(
      <WorkspacesScreen
        transport={transport}
        onActiveChange={vi.fn()}
        onSaid={vi.fn()}
        onProblem={vi.fn()}
      />
    );

    const sec1 = await screen.findByText('Client');
    const card1 = sec1.closest('section')!;
    expect(card1.textContent).toContain('1+ page, 1 open');
    expect(card1.textContent).toContain('Leave out wins over include for #work.');
    expect(card1.textContent).toContain('No tag named #ghost, so it leaves nothing out.');
    expect(within(card1).getByText('Dashboard')).toBeTruthy();
    // Single-tag workspace must not repeat "1 tags" on rows.
    expect(within(card1).queryByText('1 tags')).toBeNull();
    expect(within(card1).getByText(/Left out because of #work/)).toBeTruthy();

    // Link to workspace button works.
    fireEvent.click(within(card1).getByRole('button', { name: 'Link to workspace' }));
    await waitFor(() =>
      expect(transport.send).toHaveBeenCalledWith('workspaces.link', { id: 'w1', groupId: 42 })
    );

    // Rename offer shows correct RenameOffer fields (`name` and `title`).
    expect(screen.getByText('Tab group renamed from “Client” to “Client Q1”.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Rename workspace' }));
    await waitFor(() =>
      expect(transport.send).toHaveBeenCalledWith('workspaces.renameResolve', {
        groupId: 7,
        action: 'rename',
      })
    );

    // 0-tag workspace shows helpful prompt.
    const card2 = screen.getByText('Empty').closest('section')!;
    expect(card2.textContent).toContain('Add a tag above to fill this workspace.');
  });

  it('confirms >20 tab open, offers Add them, deletes with Undo, and leaves active workspace on delete', async () => {
    const ws = makeWs({
      id: 'w1',
      name: 'Launch',
      emoji: '🚀',
      color: 'green',
      include: ['launch'],
    });
    const onActiveChange = vi.fn();
    const transport = makeTransport((op, args) => {
      if (op === 'workspaces.list') return { workspaces: [ws], renames: [], tagColors: {} };
      if (op === 'tags.tree') return { rows: [] };
      if (op === 'workspaces.open') {
        const a = args as { confirm?: string };
        if (!a.confirm) {
          return { status: 'confirm', token: 'tok-1', summary: 'Open 25 tabs?' };
        }
        return { status: 'jumped', more: 3, summary: 'Jumped to Launch.' };
      }
      if (op === 'workspaces.delete') return { deleted: true, groupIds: [] };
      if (op === 'workspaces.leave') return { active: undefined };
      if (op === 'workspaces.save') return { id: 'w1-restored' };
      return {};
    });

    render(
      <WorkspacesScreen
        transport={transport}
        activeWorkspace={{ id: 'w1', name: 'Launch', color: 'green', emoji: '🚀' }}
        onActiveChange={onActiveChange}
        onSaid={vi.fn()}
        onProblem={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Open as group' }));
    expect(await screen.findByText('Open 25 tabs?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, open them' }));
    await waitFor(() =>
      expect(transport.send).toHaveBeenCalledWith('workspaces.open', {
        id: 'w1',
        confirm: 'tok-1',
      })
    );
    expect(await screen.findByRole('button', { name: 'Add them (3)' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(transport.send).toHaveBeenCalledWith('workspaces.leave', {}));
    expect(onActiveChange).toHaveBeenCalledWith(undefined);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo delete of @Launch' }));
    await waitFor(() =>
      expect(transport.send).toHaveBeenCalledWith('workspaces.save', {
        name: 'Launch',
        color: 'green',
        include: ['launch'],
        exclude: [],
        emoji: '🚀',
      })
    );
  });

  it('shows first-switch warning banner and sends acknowledge: true on confirm', async () => {
    const ws = makeWs({ id: 'w1', name: 'Focus', color: 'purple', emoji: '🎧' });
    const onActiveChange = vi.fn();
    const transport = makeTransport((op, args) => {
      if (op === 'workspaces.list') return { workspaces: [ws], renames: [], tagColors: {} };
      if (op === 'tags.tree') return { rows: [] };
      if (op === 'workspaces.switch') {
        const a = args as { acknowledge?: boolean };
        if (!a.acknowledge) {
          return {
            status: 'warn',
            summary: 'Tagged cannot see half-written text in forms.',
          };
        }
        return {
          status: 'switched',
          summary: 'Switched to Focus.',
          active: { id: 'w1', name: 'Focus', color: 'purple', emoji: '🎧' },
          moved: 0,
          opened: 0,
          stashed: 1,
          kept: 0,
        };
      }
      return {};
    });

    render(
      <WorkspacesScreen
        transport={transport}
        onActiveChange={onActiveChange}
        onSaid={vi.fn()}
        onProblem={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: /Switch/ }));
    expect(await screen.findByText('Tagged cannot see half-written text in forms.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Focus' }));
    await waitFor(() =>
      expect(transport.send).toHaveBeenCalledWith('workspaces.switch', {
        id: 'w1',
        acknowledge: true,
      })
    );
    expect(onActiveChange).toHaveBeenCalledWith({
      id: 'w1',
      name: 'Focus',
      color: 'purple',
      emoji: '🎧',
    });
  });

  it('NextApp renders active mood bar + tint, supports Option+Shift+1, Leave, and @ switch warning', async () => {
    const ws = makeWs({ id: 'w1', name: 'Client', color: 'cyan', emoji: '🌴' });
    let active: { id: string; name: string; color: string; emoji?: string } | undefined;
    const transport = makeTransport((op, args) => {
      if (op === 'workspaces.list') return { workspaces: [ws], renames: [], tagColors: {} };
      if (op === 'workspaces.active') return active ? { active } : {};
      if (op === 'workspaces.leave') {
        active = undefined;
        return { active: undefined };
      }
      if (op === 'workspaces.switch') {
        const a = args as { acknowledge?: boolean };
        if (!a.acknowledge) {
          return { status: 'warn', summary: 'Save unsaved work before switching.' };
        }
        active = { id: 'w1', name: 'Client', color: 'cyan', emoji: '🌴' };
        return {
          status: 'switched',
          summary: 'Switched to Client.',
          active,
          moved: 0,
          opened: 0,
          stashed: 0,
          kept: 0,
        };
      }
      if (op === 'tabs.list') return { open: [], saved: [], tagSlots: [], windows: [] };
      return {};
    });

    render(<NextApp surface="popover" transport={transport} onUseOld={async () => undefined} />);
    const main = screen.getByRole('dialog', { name: 'Tagged' });

    await waitFor(() => expect(transport.send).toHaveBeenCalledWith('workspaces.list', {}));
    // Wait a tick for workspaces.list promise to resolve into React state.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    await act(async () => {
      fireEvent.keyDown(window, { code: 'Digit1', altKey: true, shiftKey: true });
    });

    const dialog = await screen.findByRole('alertdialog', { name: 'Switch workspace warning' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Switch to Client' }));
    await waitFor(() => expect(main.getAttribute('data-ws-color')).toBe('cyan'));

    // Leave clears mood bar and tint.
    fireEvent.click(await screen.findByRole('button', { name: 'Leave this workspace' }));
    await waitFor(() => expect(transport.send).toHaveBeenCalledWith('workspaces.leave', {}));
    await waitFor(() => expect(main.getAttribute('data-ws-color')).toBeNull());
  });

  it('Option+Shift+1 pressed before the workspaces are read switches once they are, and not while presenting', async () => {
    for (const on of [false, true]) {
      const ws = makeWs({ id: 'w1', name: 'Client', color: 'cyan' });
      const lists: Array<() => void> = [];
      const shown: Array<() => void> = [];
      const later = <T,>(to: Array<() => void>, value: T) =>
        new Promise<T>((r) => to.push(() => r(value)));
      const transport = makeTransport((op) => {
        if (op === 'workspaces.list')
          return later(lists, { workspaces: [ws], renames: [], tagColors: {} });
        if (op === 'presenting.get') return later(shown, { on });
        if (op === 'tabs.list') return { open: [], saved: [], tagSlots: [], windows: [] };
        return {};
      });
      const switched = () =>
        vi.mocked(transport.send).mock.calls.filter(([op]) => op === 'workspaces.switch').length;
      const { unmount } = render(
        <NextApp surface="popover" transport={transport} onUseOld={async () => undefined} />
      );
      await waitFor(() => expect(Math.min(lists.length, shown.length)).toBeGreaterThan(0));
      fireEvent.keyDown(window, { code: 'Digit1', altKey: true, shiftKey: true });
      // The list first: whether something is being shown to others is not known yet.
      await act(async () => lists.forEach((go) => void go()));
      expect(switched()).toBe(0);
      await act(async () => shown.forEach((go) => void go()));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
      expect(switched()).toBe(on ? 0 : 1);
      unmount();
    }
  });

  it('Option+Shift+1 works from the search box, and not while something is written', async () => {
    const ws = makeWs({ id: 'w1', name: 'Client', color: 'cyan' });
    const transport = makeTransport((op) => {
      if (op === 'workspaces.list') return { workspaces: [ws], renames: [], tagColors: {} };
      if (op === 'tabs.list') return { open: [], saved: [], tagSlots: [], windows: [] };
      return {};
    });
    const switched = () =>
      vi.mocked(transport.send).mock.calls.filter(([op]) => op === 'workspaces.switch');
    const press = (on: Element) =>
      act(async () => {
        fireEvent.keyDown(on, { code: 'Digit1', altKey: true, shiftKey: true });
      });

    render(<NextApp surface="popover" transport={transport} onUseOld={async () => undefined} />);
    const search = await screen.findByRole('textbox', { name: 'Search tabs' });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    // Any other field is being written in: on some keyboards these keys are a letter.
    const note = document.createElement('textarea');
    screen.getByRole('dialog', { name: 'Tagged' }).append(note);
    await press(note);
    expect(switched()).toEqual([]);
    note.remove();
    // The search box always has the focus on the first screen.
    await press(search);
    expect(switched()).toHaveLength(1);
  });

  it('uses history.undo when workspaces.delete returns historyId', async () => {
    const ws = makeWs({ id: 'w1', name: 'Launch', note: 'My note' });
    const transport = makeTransport((op) => {
      if (op === 'workspaces.list') return { workspaces: [ws], renames: [], tagColors: {} };
      if (op === 'tags.tree') return { rows: [] };
      if (op === 'workspaces.delete') return { deleted: true, groupIds: [], historyId: 'hist-42' };
      if (op === 'history.undo') return { ok: true, status: 'undone', notes: [] };
      return {};
    });

    render(
      <WorkspacesScreen
        transport={transport}
        onActiveChange={vi.fn()}
        onSaid={vi.fn()}
        onProblem={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo delete of @Launch' }));
    await waitFor(() =>
      expect(transport.send).toHaveBeenCalledWith('history.undo', { id: 'hist-42' })
    );
  });
});
