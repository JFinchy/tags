// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MessageOp } from '../background/messages';
import type { TagPreview, TagRow } from '../background/messages.tags';
import type { PaletteTransport } from './runtime-client';
import { chipProps } from './TagChip';
import { TagsView } from './TagsView';

afterEach(cleanup);

const row = (name: string, depth: number, more: Partial<TagRow> = {}): TagRow => ({
  name,
  depth,
  count: 1,
  hasChildren: false,
  isTag: true,
  color: 'blue',
  colorSet: false,
  inherits: true,
  ...more,
});

function make(more: { rows?: TagRow[]; finishing?: true; previews?: TagPreview[] } = {}) {
  const calls: Array<{ op: MessageOp; args: unknown }> = [];
  const previews = [...(more.previews ?? [])];
  let last: TagPreview = {
    tags: 2,
    pages: 2,
    merges: 0,
    workspaces: 1,
    affected: [{ name: 'Client', includes: false, excludes: true }],
    rules: 0,
    learned: 0,
  };
  const t: PaletteTransport = {
    async send(op, args) {
      calls.push({ op, args });
      if (op === 'tags.tree') {
        return {
          rows: more.rows ?? [
            row('work', 0, { hasChildren: true, count: 2 }),
            row('work/client-a', 1),
          ],
          undo: 'Renamed #a to #b',
          ...(more.finishing ? { finishing: true } : {}),
        } as never;
      }
      if (op === 'tags.preview') {
        last = previews.shift() ?? last;
        return { preview: last } as never;
      }
      return { summary: 'ok', done: true } as never;
    },
  };
  return { t, sent: (op: MessageOp) => calls.filter((c) => c.op === op).map((c) => c.args) };
}

const openRename = async (name: string, to: string) => {
  fireEvent.click(await screen.findByRole('button', { name: `Rename ${name}` }));
  fireEvent.change(screen.getByLabelText('New name'), { target: { value: to } });
};

describe('chipProps', () => {
  it('shows the last segment with the full name on hover', () => {
    expect(chipProps('work/client-a')).toEqual({ text: '#client-a', title: '#work/client-a' });
    expect(chipProps('work')).toEqual({ text: '#work' });
    expect(chipProps('=#work/a')).toEqual({ text: '=#a', title: '=#work/a' });
  });
});

describe('TagsView', () => {
  it('collapses a parent', async () => {
    render(<TagsView transport={make().t} />);
    expect(await screen.findByText('#client-a')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show tags under work' }));
    expect(screen.queryByText('#client-a')).toBeNull();
  });

  it('renames only after the preview, and offers Undo', async () => {
    const { t, sent } = make();
    render(<TagsView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rename work' }));
    fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'job' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect((await screen.findByTestId('tag-preview')).textContent).toContain(
      'Changes 2 tags on 2 pages.'
    );
    expect(sent('tags.apply')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() =>
      expect(sent('tags.apply')).toEqual([{ op: 'rename', name: 'work', to: 'job' }])
    );
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(sent('tags.undo')).toHaveLength(1));
  });

  it('asks whether to delete only the tag or everything under it', async () => {
    const { t, sent } = make();
    render(<TagsView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete work' }));
    fireEvent.change(screen.getByLabelText('What to delete'), { target: { value: 'all' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(sent('tags.apply')).toEqual([{ op: 'delete', name: 'work', scope: 'all' }])
    );
  });

  it('collapses a parent whatever the case of its children', async () => {
    const rows = [row('work', 0, { hasChildren: true }), row('Work/client', 1)];
    render(<TagsView transport={make({ rows }).t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Show tags under work' }));
    expect(screen.queryByText('#client')).toBeNull();
  });

  it('cannot preview a name that has not changed', async () => {
    const { t, sent } = make();
    render(<TagsView transport={t} />);
    await openRename('work', ' work ');
    const button = screen.getByRole('button', { name: 'Preview' });
    expect(button.hasAttribute('disabled')).toBe(true);
    fireEvent.submit(button.closest('form') as HTMLFormElement);
    expect(sent('tags.preview')).toEqual([]);
  });

  it('names the workspaces that use the tag', async () => {
    render(<TagsView transport={make().t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete work' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    const text = (await screen.findByTestId('tag-preview')).textContent;
    expect(text).toContain('1 workspace uses this tag: Client excludes it.');
    expect(text).toContain('Deleting takes it out of those lists');
  });

  it('asks again when what the preview said no longer holds', async () => {
    const base = { tags: 1, pages: 1, workspaces: 0, affected: [], rules: 0, learned: 0 };
    const { t, sent } = make({
      previews: [
        { ...base, merges: 0 },
        { ...base, merges: 1 },
      ],
    });
    render(<TagsView transport={t} />);
    await openRename('work', 'job');
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByTestId('tag-preview');
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await screen.findByText('This changed since the preview. Check it again.');
    expect(screen.getByTestId('tag-preview').textContent).toContain('merging 1');
    expect(sent('tags.apply')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(sent('tags.apply')).toHaveLength(1));
  });

  it('moves focus into the form, closes it on Escape and gives the focus back', async () => {
    render(<TagsView transport={make().t} />);
    const opener = await screen.findByRole('button', { name: 'Rename work' });
    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByLabelText('New name'));
    fireEvent.keyDown(screen.getByLabelText('New name'), { key: 'Escape' });
    expect(screen.queryByLabelText('New name')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('filters a long list, keeping the parents of what matches', async () => {
    const rows = [row('work', 0, { hasChildren: true }), row('work/client-a', 1), row('home', 0)];
    render(<TagsView transport={make({ rows }).t} />);
    await screen.findByText('#home');
    fireEvent.click(screen.getByRole('button', { name: 'Show tags under work' }));
    fireEvent.change(screen.getByLabelText('Filter tags'), { target: { value: 'CLIENT' } });
    expect(screen.queryByText('#home')).toBeNull();
    expect(screen.getByText('#work')).toBeTruthy();
    expect(screen.getByText('#client-a')).toBeTruthy();
  });

  it('says when the last change is still being finished', async () => {
    render(<TagsView transport={make({ finishing: true }).t} />);
    expect(await screen.findByText('Finishing the last change…')).toBeTruthy();
  });
});
