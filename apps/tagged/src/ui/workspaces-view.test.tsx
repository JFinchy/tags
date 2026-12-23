// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MessageOp } from '../background/messages';
import type { PaletteTransport } from './runtime-client';
import { WorkspacesCard } from './WorkspacesCard';
import { tagsOf, WorkspacesView } from './WorkspacesView';

afterEach(cleanup);

type Handler = (args: Record<string, unknown>) => unknown;
function make(handlers: Partial<Record<MessageOp, Handler>>) {
  const calls: Array<{ op: string; args: Record<string, unknown> }> = [];
  const t: PaletteTransport = {
    async send(op, args) {
      calls.push({ op, args: args as never });
      const h = handlers[op];
      if (!h) throw new Error(`unexpected ${op}`);
      return h(args as never) as never;
    },
  };
  return { t, calls, sent: (op: string) => calls.filter((c) => c.op === op).map((c) => c.args) };
}

const preview = { matched: [], bumped: [], conflicts: [], emptyExcludes: [], truncated: false };
const space = {
  id: 'w1',
  name: 'work',
  key: 'work',
  color: 'red',
  include: ['a,-b', 'x'],
  exclude: [],
  createdAt: 1,
  updatedAt: 1,
  preview,
  grouped: false,
  elsewhere: [],
  linkable: [7],
};
const listed =
  (renames: unknown[] = []) =>
  () => ({
    workspaces: [space],
    renames,
    tagColors: { X: 'pink' },
  });

describe('WorkspacesView', () => {
  it('keeps a comma that is part of a tag name, and drops one typed as a separator', () => {
    expect(tagsOf('a,-b x, y', ['a,-b'])).toEqual(['a,-b', 'x', 'y']);
  });

  it('editing and saving keeps the query; chips use the tag colour', async () => {
    const { t, sent } = make({
      'workspaces.list': listed(),
      'workspaces.preview': () => ({ ...preview, truncated: true, matched: [] }),
      'workspaces.save': () => ({ id: 'w1' }),
    });
    render(<WorkspacesView transport={t} />);
    expect((await screen.findByText('#x')).className).toContain('tg-pink');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await screen.findByText('0+ pages');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('workspaces.save')).toHaveLength(1));
    expect(sent('workspaces.save')[0]).toMatchObject({ id: 'w1', include: ['a,-b', 'x'] });
  });

  it('says why a long name is not saved', async () => {
    const { t, sent } = make({
      'workspaces.list': listed(),
      'workspaces.preview': () => preview,
    });
    render(<WorkspacesView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New workspace' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'n'.repeat(101) } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/at most 100 characters/);
    expect(sent('workspaces.save')).toEqual([]);
  });

  it('links a group only on the button; Delete can be undone', async () => {
    const { t, sent } = make({
      'workspaces.list': listed(),
      'workspaces.link': () => ({ linked: true }),
      'workspaces.delete': () => ({ deleted: true }),
      'workspaces.save': () => ({ id: 'w2' }),
    });
    render(<WorkspacesView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Link to workspace' }));
    await screen.findByText('Linked the group to @work');
    expect(sent('workspaces.link')).toEqual([{ id: 'w1', groupId: 7 }]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo delete of @work' }));
    await screen.findByText('Restored @work');
    expect(sent('workspaces.save')).toEqual([
      { name: 'work', color: 'red', include: ['a,-b', 'x'], exclude: [] },
    ]);
  });

  it('confirms with the token, then offers to add the new matches', async () => {
    const replies = [
      { status: 'confirm', summary: 'Open 30 tabs for @work?', token: 'tok' },
      { status: 'jumped', summary: 'Jumped', elsewhere: [], more: 2 },
      { status: 'opened', summary: 'Added', opened: 2, elsewhere: [] },
    ];
    const { t, sent } = make({
      'workspaces.list': listed(),
      'workspaces.open': () => replies.shift(),
    });
    render(<WorkspacesView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open as group' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, open them' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add them (2)' }));
    await screen.findByText('Added');
    expect(sent('workspaces.open')).toEqual([
      { id: 'w1' },
      { id: 'w1', confirm: 'tok' },
      { id: 'w1', add: true },
    ]);
  });

  it('Undo of a delete links the groups it had again', async () => {
    const { t, sent } = make({
      'workspaces.list': listed(),
      'workspaces.delete': () => ({ deleted: true, groupIds: [4, 5] }),
      'workspaces.save': () => ({ id: 'w2' }),
      'workspaces.link': () => ({ linked: true }),
    });
    render(<WorkspacesView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo delete of @work' }));
    await screen.findByText('Restored @work');
    expect(sent('workspaces.link')).toEqual([
      { id: 'w2', groupId: 4 },
      { id: 'w2', groupId: 5 },
    ]);
  });

  it('"Add them" keeps add through the confirmation', async () => {
    const replies = [
      { status: 'jumped', summary: 'Jumped', elsewhere: [], more: 30 },
      { status: 'confirm', summary: 'Open 30 tabs?', token: 'tok' },
      { status: 'opened', summary: 'Added', opened: 30, elsewhere: [] },
    ];
    const { t, sent } = make({
      'workspaces.list': listed(),
      'workspaces.open': () => replies.shift(),
    });
    render(<WorkspacesView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open as group' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add them (30)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, open them' }));
    await screen.findByText('Added');
    expect(sent('workspaces.open')[2]).toEqual({ id: 'w1', confirm: 'tok', add: true });
  });

  it('shows a rename offer and names the reason it could not be applied', async () => {
    const offer = { groupId: 3, workspaceId: 'w1', name: 'work', title: 't'.repeat(101) };
    const { t } = make({
      'workspaces.list': listed([offer]),
      'workspaces.renameResolve': () => {
        throw new Error('bad-request');
      },
    });
    render(<WorkspacesView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rename workspace' }));
    await screen.findByText(/at most 100 characters/);
  });
});

describe('WorkspacesCard', () => {
  const settings = { workspaceOpen: 'group', collapseOthers: false, linkByTitle: true };
  it('saves each control, and says when it could not', async () => {
    let fail = false;
    const { t, sent } = make({
      'groups.settings.get': () => ({ settings }),
      'groups.settings.set': (a) => {
        if (fail) throw new Error('no');
        return { settings: { ...settings, ...(a.patch as object) } };
      },
    });
    render(<WorkspacesCard transport={t} />);
    fireEvent.change(await screen.findByLabelText('Opening a workspace'), {
      target: { value: 'window' },
    });
    fireEvent.click(screen.getByLabelText('Collapse other workspace groups'));
    fireEvent.click(screen.getByLabelText(/Reconnect workspace groups/));
    await waitFor(() => expect(sent('groups.settings.set')).toHaveLength(3));
    expect(sent('groups.settings.set').map((a) => a.patch)).toEqual([
      { workspaceOpen: 'window' },
      { collapseOthers: true },
      { linkByTitle: false },
    ]);
    fail = true;
    fireEvent.click(screen.getByLabelText('Collapse other workspace groups'));
    await screen.findByText('That did not work. Nothing was changed.');
  });
});
