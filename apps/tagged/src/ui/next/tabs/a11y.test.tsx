// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceView } from '../../../background/messages.workspaces';
import type { TabListItem } from '../../../domain/tabs/list';
import type { PaletteTransport } from '../../runtime-client';
import { EmojiPicker } from '../tags/EmojiPicker';
import { TagsScreen } from '../tags/TagsScreen';
import { WorkspaceEditorScreen } from '../workspaces/WorkspaceEditorScreen';
import { WorkspacesScreen } from '../workspaces/WorkspacesScreen';
import { TabsScreen } from './TabsScreen';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeTransport(
  handler: (op: string, args: unknown) => Promise<unknown> | unknown
): PaletteTransport {
  return {
    send: vi.fn((op: string, args: unknown) =>
      Promise.resolve(handler(op, args))
    ) as unknown as PaletteTransport['send'],
  };
}

const makePage = (id: string, title: string, tags: string[]): TabListItem => ({
  id,
  kind: 'tab',
  tabId: Number(id.replace(/\D/g, '') || 1),
  key: `https://example.com/${id}`,
  url: `https://example.com/${id}`,
  title,
  site: 'example.com',
  open: true,
  tags,
  workspaceIds: [],
  lastUsed: 0,
});

const makeWs = (id: string, name: string): WorkspaceView => ({
  id,
  name,
  key: name.toLowerCase(),
  color: 'blue',
  include: ['work'],
  exclude: [],
  createdAt: 0,
  updatedAt: 0,
  grouped: false,
  elsewhere: [],
  linkable: [],
  preview: { matched: [], bumped: [], conflicts: [], emptyExcludes: [], truncated: false },
});

describe('Step 1 Accessibility (tags-9oao)', () => {
  it('TagsScreen page rows are keyboard focusable with aria-pressed and toggle via click/button', async () => {
    const transport = makeTransport((op) => {
      if (op === 'tags.tree') {
        return {
          rows: [
            {
              name: 'work',
              depth: 0,
              count: 1,
              color: 'blue',
              colorSet: true,
              inherits: false,
              hasChildren: false,
              isTag: true,
            },
          ],
          undo: false,
          finishing: false,
        };
      }
      if (op === 'tabs.list') {
        return {
          open: [makePage('t1', 'Alpha', ['work'])],
          saved: [],
          tagColors: { work: 'blue' },
        };
      }
      if (op === 'workspaces.list') return { workspaces: [], renames: [], tagColors: {} };
      if (op === 'tags.suggestions') return { items: [] };
      return {};
    });

    render(
      <TagsScreen
        transport={transport}
        onGoWorkspaces={vi.fn()}
        onSaid={vi.fn()}
        onProblem={vi.fn()}
      />
    );

    const pickBtn = (await screen.findByText('Alpha')).closest('button')!;
    expect(pickBtn.getAttribute('aria-pressed')).toBe('false');
    pickBtn.focus();
    fireEvent.click(pickBtn);
    expect(pickBtn.getAttribute('aria-pressed')).toBe('true');
  });

  it('EmojiPicker focuses search on open and Escape closes and returns focus to trigger', () => {
    render(<EmojiPicker name="launch" color="blue" value={undefined} onChange={vi.fn()} />);
    const trigger = screen.getByRole('button', { name: 'Choose an emoji' });
    fireEvent.click(trigger);

    const input = screen.getByRole('textbox', { name: 'Find an emoji' });
    expect(document.activeElement).toBe(input);

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Emoji picker' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('TagsScreen restores focus to search input when returning from New tag and supports Escape', async () => {
    const transport = makeTransport((op) => {
      if (op === 'tags.tree') return { rows: [], undo: false, finishing: false };
      if (op === 'tabs.list') return { open: [], saved: [], tagColors: {} };
      if (op === 'workspaces.list') return { workspaces: [], renames: [], tagColors: {} };
      if (op === 'tags.suggestions') return { items: [] };
      return {};
    });

    render(
      <TagsScreen
        transport={transport}
        onGoWorkspaces={vi.fn()}
        onSaid={vi.fn()}
        onProblem={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: 'New tag' }));
    const nameInput = await screen.findByRole('textbox', { name: 'Name' });
    expect(document.activeElement).toBe(nameInput);

    fireEvent.keyDown(nameInput, { key: 'Escape' });
    const search = await screen.findByRole('textbox', { name: 'Search tags and pages' });
    await waitFor(() => expect(document.activeElement).toBe(search));
  });

  it('WorkspaceEditorScreen focuses Name on mount and Escape invokes onBack', () => {
    const onBack = vi.fn();
    const transport = makeTransport(() => ({
      matched: [],
      bumped: [],
      conflicts: [],
      emptyExcludes: [],
      truncated: false,
    }));
    render(<WorkspaceEditorScreen transport={transport} onBack={onBack} onDone={vi.fn()} />);
    const nameInput = screen.getByRole('textbox', { name: 'Name' });
    expect(document.activeElement).toBe(nameInput);
    fireEvent.keyDown(nameInput, { key: 'Escape' });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('WorkspacesScreen moves focus to Undo delete after deleting a workspace', async () => {
    const ws = makeWs('w1', 'Launch');
    const transport = makeTransport((op) => {
      if (op === 'workspaces.list') return { workspaces: [ws], renames: [], tagColors: {} };
      if (op === 'tags.tree') return { rows: [] };
      if (op === 'workspaces.delete') return { deleted: true, groupIds: [], historyId: 'h1' };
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

    const card = (await screen.findByText('Launch')).closest('section')!;
    fireEvent.click(within(card).getByRole('button', { name: 'Delete' }));
    const undoBtn = await screen.findByRole('button', { name: 'Undo delete of @Launch' });
    await waitFor(() => expect(document.activeElement).toBe(undoBtn));
  });

  it('TabsScreen restores focus to search when dismissing switchWarn', async () => {
    const transport = makeTransport((op) => {
      if (op === 'tabs.list') {
        return {
          open: [makePage('t1', 'Alpha', [])],
          saved: [],
          counts: { all: 1, open: 1, saved: 0, reading: 0, snoozed: 0, duplicates: 0 },
          tagSlots: [],
          windows: [],
          tagColors: {},
          look: { sort: 'order', layout: 'compact' },
        };
      }
      if (op === 'workspaces.list') {
        return { workspaces: [makeWs('w1', 'Launch')], renames: [], tagColors: {} };
      }
      if (op === 'workspaces.switch') {
        return { status: 'warn', summary: '3 unsaved tabs would close.' };
      }
      return {};
    });

    render(
      <TabsScreen
        surface="popover"
        transport={transport}
        onSaid={vi.fn()}
        onProblem={vi.fn()}
        onCloseDialog={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );

    const search = await screen.findByRole('textbox', { name: 'Search tabs' });
    fireEvent.change(search, { target: { value: '@Launch' } });
    const row = await screen.findByText('Switch to Launch');
    fireEvent.click(row);
    const alert = await screen.findByRole('alertdialog', { name: 'Switch workspace warning' });
    const cancel = within(alert).getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.click(cancel);
    await waitFor(() => expect(document.activeElement).toBe(search));
  });
});
