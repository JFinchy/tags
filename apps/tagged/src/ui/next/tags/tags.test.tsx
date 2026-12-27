// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TagRow, TagSuggestionItem } from '../../../background/messages.tags';
import type { TabListItem } from '../../../domain/tabs/list';
import type { PaletteTransport } from '../../runtime-client';
import { EmojiPicker } from './EmojiPicker';
import { TagEditorScreen } from './TagEditorScreen';
import { TagsScreen } from './TagsScreen';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makePage(
  overrides: Partial<TabListItem> & { id: string; url: string; title: string }
): TabListItem {
  return {
    kind: overrides.open ? 'tab' : 'saved',
    key: overrides.url,
    site: new URL(overrides.url).host,
    open: true,
    tags: [],
    workspaceIds: [],
    lastUsed: 0,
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

describe('TagsScreen (tags-p7xl, tags-8jfy, tags-54nb)', () => {
  it('renders nested tags, filters with only this tag, and collapses/expands sections', async () => {
    const rows: TagRow[] = [
      {
        name: 'work',
        depth: 0,
        count: 2,
        color: 'blue',
        colorSet: true,
        inherits: false,
        hasChildren: true,
        isTag: true,
        emoji: '💼',
        about: 'Work projects',
      },
      {
        name: 'work/auth',
        depth: 1,
        count: 1,
        color: 'blue',
        colorSet: false,
        inherits: true,
        hasChildren: false,
        isTag: true,
      },
    ];
    const open: TabListItem[] = [
      makePage({
        id: 't1',
        tabId: 1,
        url: 'https://example.com/parent',
        title: 'Parent doc',
        tags: ['work'],
      }),
      makePage({
        id: 't2',
        tabId: 2,
        url: 'https://example.com/child',
        title: 'Child auth PR',
        tags: ['work/auth'],
      }),
      makePage({
        id: 't3',
        tabId: 3,
        url: 'https://example.com/untagged',
        title: 'Loose tab',
        tags: [],
      }),
    ];

    const transport = makeTransport((op) => {
      if (op === 'tags.tree') return { rows, undo: true, finishing: false };
      if (op === 'tabs.list') return { open, saved: [], tagColors: { work: 'blue' } };
      if (op === 'workspaces.list') return { workspaces: [], renames: [], tagColors: {} };
      if (op === 'tags.suggestions') return { items: [] };
      if (op === 'tags.undo') return { summary: 'Undid last tag change.' };
      return {};
    });

    const onSaid = vi.fn();
    render(
      <TagsScreen
        transport={transport}
        onGoWorkspaces={vi.fn()}
        onSaid={onSaid}
        onProblem={vi.fn()}
      />
    );

    const workSec = await screen.findByRole('region', { name: 'work' });
    expect(within(workSec).getByText('Parent doc')).toBeTruthy();
    expect(within(workSec).getByText('Child auth PR')).toBeTruthy();
    expect(within(workSec).getByText('Work projects')).toBeTruthy();

    // Toggling "only this tag" hides child-only pages from parent section.
    fireEvent.click(within(workSec).getByRole('button', { name: 'only this tag' }));
    expect(within(workSec).getByText('Parent doc')).toBeTruthy();
    expect(within(workSec).queryByText('Child auth PR')).toBeNull();

    // Undo link calls tags.undo.
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(transport.send).toHaveBeenCalledWith('tags.undo', {}));
    expect(onSaid).toHaveBeenCalledWith('Undid last tag change.');

    // Untagged section appears.
    const untagged = screen.getByRole('region', { name: 'Not tagged yet' });
    expect(within(untagged).getByText('Loose tab')).toBeTruthy();

    // Collapse all sections hides nested row and expands back.
    fireEvent.click(screen.getByRole('button', { name: 'Close all sections' }));
    expect(screen.queryByRole('region', { name: 'work/auth' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open all sections' }));
    expect(screen.getByRole('region', { name: 'work/auth' })).toBeTruthy();
  });

  it('slices 1,000-page tags at 50 rows with Show more', async () => {
    const open: TabListItem[] = Array.from({ length: 1000 }, (_, i) =>
      makePage({
        id: `p-${i}`,
        tabId: i + 1,
        url: `https://example.com/${i}`,
        title: `Page ${i}`,
        tags: ['big'],
      })
    );
    const transport = makeTransport((op) => {
      if (op === 'tags.tree') {
        return {
          rows: [
            {
              name: 'big',
              depth: 0,
              count: 1000,
              color: 'grey',
              colorSet: false,
              inherits: false,
              hasChildren: false,
              isTag: true,
            },
          ],
          undo: false,
          finishing: false,
        };
      }
      if (op === 'tabs.list') return { open, saved: [], tagColors: {} };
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

    const sec = await screen.findByRole('region', { name: 'big' });
    expect(within(sec).getAllByRole('listitem').length).toBe(50);
    fireEvent.click(within(sec).getByRole('button', { name: 'Show more (950 remaining)' }));
    expect(within(sec).getAllByRole('listitem').length).toBe(100);
  });

  it('supports multi-page drag-drop onto a tag section', async () => {
    const rows: TagRow[] = [
      {
        name: 'inbox',
        depth: 0,
        count: 0,
        color: 'green',
        colorSet: true,
        inherits: false,
        hasChildren: false,
        isTag: true,
      },
    ];
    const open: TabListItem[] = [
      makePage({ id: 'u1', tabId: 1, url: 'https://a.example.com', title: 'Alpha', tags: [] }),
      makePage({ id: 'u2', tabId: 2, url: 'https://b.example.com', title: 'Beta', tags: [] }),
    ];
    const transport = makeTransport((op) => {
      if (op === 'tags.tree') return { rows, undo: false, finishing: false };
      if (op === 'tabs.list') return { open, saved: [], tagColors: {} };
      if (op === 'workspaces.list') return { workspaces: [], renames: [], tagColors: {} };
      if (op === 'tags.suggestions') return { items: [] };
      if (op === 'tabs.toggleTag') return { summary: 'Added #inbox to 2 pages.' };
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

    const alpha = await screen.findByText('Alpha');
    const beta = screen.getByText('Beta');
    fireEvent.click(alpha);
    fireEvent.click(beta);

    const target = screen.getByRole('region', { name: 'inbox' });
    fireEvent.dragStart(alpha.closest('li')!);
    fireEvent.dragOver(target);
    fireEvent.drop(target);

    await waitFor(() =>
      expect(transport.send).toHaveBeenCalledWith('tabs.toggleTag', {
        pages: [
          { url: 'https://a.example.com', title: 'Alpha' },
          { url: 'https://b.example.com', title: 'Beta' },
        ],
        tag: 'inbox',
        remove: false,
      })
    );
  });

  it('previews rename merge warning and delete only vs all before applying', async () => {
    const rows: TagRow[] = [
      {
        name: 'work',
        depth: 0,
        count: 2,
        color: 'blue',
        colorSet: true,
        inherits: false,
        hasChildren: true,
        isTag: true,
      },
      {
        name: 'work/old',
        depth: 1,
        count: 1,
        color: 'blue',
        colorSet: false,
        inherits: true,
        hasChildren: false,
        isTag: true,
      },
    ];
    const transport = makeTransport((op, args) => {
      if (op === 'tags.tree') return { rows, undo: false, finishing: false };
      if (op === 'tabs.list') return { open: [], saved: [], tagColors: {} };
      if (op === 'workspaces.list') return { workspaces: [], renames: [], tagColors: {} };
      if (op === 'tags.suggestions') return { items: [] };
      if (op === 'tags.preview') {
        const a = args as { op: string; scope?: string };
        return {
          preview: {
            tags: a.scope === 'all' ? 2 : 1,
            pages: a.scope === 'all' ? 2 : 1,
            merges: a.op === 'rename' ? 1 : 0,
            affected: [{ name: 'Client', includes: true, excludes: false }],
            rules: 0,
            learned: 0,
          },
        };
      }
      if (op === 'tags.apply') return { done: true, summary: 'Applied change.' };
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

    fireEvent.click(await screen.findByRole('button', { name: 'Rename work' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'New name' }), {
      target: { value: 'work/old' },
    });
    fireEvent.click(screen.getByRole('button', { name: /preview/i }));
    const preview = await screen.findByTestId('tag-preview');
    expect(preview.textContent).toMatch(/merge/i);
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() =>
      expect(transport.send).toHaveBeenCalledWith('tags.apply', {
        op: 'rename',
        name: 'work',
        to: 'work/old',
      })
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Delete work' }));
    const select = screen.getByRole('combobox', { name: 'What to delete' });
    fireEvent.change(select, { target: { value: 'all' } });
    fireEvent.click(screen.getByRole('button', { name: /preview/i }));
    await screen.findByTestId('tag-preview');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(transport.send).toHaveBeenCalledWith('tags.apply', {
        op: 'delete',
        name: 'work',
        scope: 'all',
      })
    );
  });

  it('handles suggested tags Add, Not this, and Add them all', async () => {
    let items: TagSuggestionItem[] = [
      {
        key: 'https://docs.example.com/1',
        url: 'https://docs.example.com/1',
        title: 'API Docs',
        site: 'docs.example.com',
        tag: 'docs',
        reason: 'You often tag docs.example.com as #docs',
      },
      {
        key: 'https://docs.example.com/2',
        url: 'https://docs.example.com/2',
        title: 'SDK Docs',
        site: 'docs.example.com',
        tag: 'docs',
        reason: 'You often tag docs.example.com as #docs',
      },
    ];
    const transport = makeTransport((op, args) => {
      if (op === 'tags.tree') return { rows: [], undo: false, finishing: false };
      if (op === 'tabs.list') return { open: [], saved: [], tagColors: { docs: 'green' } };
      if (op === 'workspaces.list') return { workspaces: [], renames: [], tagColors: {} };
      if (op === 'tags.suggestions') return { items };
      if (op === 'tags.refuseSuggestion') {
        const a = args as { key: string };
        items = items.filter((i) => i.key !== a.key);
        return {};
      }
      if (op === 'tabs.toggleTag') return { summary: 'Tagged.' };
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

    fireEvent.click(await screen.findByRole('button', { name: 'Suggest tags (2)' }));
    const panel = screen.getByRole('region', { name: 'Suggested tags' });
    expect(within(panel).getByText('API Docs')).toBeTruthy();

    fireEvent.click(within(panel).getAllByRole('button', { name: 'Not this' })[0]!);
    await waitFor(() =>
      expect(transport.send).toHaveBeenCalledWith('tags.refuseSuggestion', {
        key: 'https://docs.example.com/1',
        url: 'https://docs.example.com/1',
      })
    );

    await waitFor(() => expect(within(panel).queryByText('API Docs')).toBeNull());
    fireEvent.click(within(panel).getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(transport.send).toHaveBeenCalledWith('tabs.toggleTag', {
        pages: [{ url: 'https://docs.example.com/2', title: 'SDK Docs' }],
        tag: 'docs',
        remove: false,
      })
    );
  });
});

describe('EmojiPicker & TagEditorScreen (tags-54nb)', () => {
  it('supports name suggestions, multi-codepoint emoji, and explicit No emoji', () => {
    const onChange = vi.fn();
    render(<EmojiPicker name="work/launch" color="blue" value={undefined} onChange={onChange} />);

    // Open picker and accept a multi-codepoint emoji paste.
    fireEvent.click(screen.getByRole('button', { name: 'Choose an emoji' }));
    const paste = screen.getByRole('textbox', { name: 'Find an emoji' });
    fireEvent.change(paste, { target: { value: '👨‍💻' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use 👨‍💻' }));
    expect(onChange).toHaveBeenCalledWith('👨‍💻');

    // Explicit No emoji clears to ''.
    fireEvent.click(screen.getByRole('button', { name: 'No emoji' }));
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('persists explicit No emoji across renaming a nested tag', async () => {
    const transport = makeTransport((op) => {
      if (op === 'tags.apply') return { done: true, summary: 'Renamed.' };
      if (op === 'tags.saveMeta') return { summary: 'Saved.' };
      return {};
    });
    const onDone = vi.fn();

    render(
      <TagEditorScreen
        transport={transport}
        existing={{
          name: 'work/old',
          depth: 1,
          count: 1,
          color: 'blue',
          colorSet: false,
          inherits: true,
          hasChildren: false,
          isTag: true,
          emoji: '🚀',
        }}
        allTags={[]}
        onBack={vi.fn()}
        onDone={onDone}
      />
    );

    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'work/new' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'No emoji' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /save/i }));
    });

    await waitFor(() =>
      expect(transport.send).toHaveBeenCalledWith('tags.apply', {
        op: 'rename',
        name: 'work/old',
        to: 'work/new',
      })
    );
    expect(transport.send).toHaveBeenCalledWith(
      'tags.saveMeta',
      expect.objectContaining({ name: 'work/new', emoji: null })
    );
    expect(onDone).toHaveBeenCalledWith('Saved.');
  });

  it('sends savedLimit: 500 and renders error banner when tabs.list fails', async () => {
    const transport = makeTransport((op) => {
      if (op === 'tags.tree') return { rows: [], undo: false, finishing: false };
      if (op === 'tabs.list') return Promise.reject(new Error('bad-request'));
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

    expect(await screen.findByText('Could not load your pages.')).toBeTruthy();
    expect(transport.send).toHaveBeenCalledWith('tabs.list', { savedLimit: 500 });
  });

  it('skips tags.saveMeta when renaming onto an existing merge target', async () => {
    const transport = makeTransport((op) => {
      if (op === 'tags.apply') return { done: true, summary: 'Merged.', to: 'target' };
      return {};
    });
    const onDone = vi.fn();

    render(
      <TagEditorScreen
        transport={transport}
        existing={{
          name: 'src',
          depth: 0,
          count: 1,
          color: 'blue',
          colorSet: true,
          inherits: false,
          hasChildren: false,
          isTag: true,
        }}
        allTags={[
          {
            name: 'target',
            depth: 0,
            count: 2,
            color: 'red',
            colorSet: true,
            inherits: false,
            hasChildren: false,
            isTag: true,
            emoji: '🎯',
            about: 'Keep me',
          },
        ]}
        onBack={vi.fn()}
        onDone={onDone}
      />
    );

    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'target' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Merge into #target' }));
    });

    expect(transport.send).toHaveBeenCalledWith('tags.apply', {
      op: 'rename',
      name: 'src',
      to: 'target',
    });
    expect(transport.send).not.toHaveBeenCalledWith('tags.saveMeta', expect.anything());
    expect(onDone).toHaveBeenCalledWith('Merged.');
  });
});
