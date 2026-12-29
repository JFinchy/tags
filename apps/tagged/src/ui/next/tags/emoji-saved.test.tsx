// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { suggestEmojiForName } from '../../../domain/tags/emoji';
import { WorkspaceEditorScreen } from '../workspaces/WorkspaceEditorScreen';
import { TagEditorScreen } from './TagEditorScreen';

afterEach(cleanup);

const make = () => {
  const send = vi.fn(async (op: string) =>
    op === 'workspaces.preview'
      ? { matched: [], conflicts: [], bumped: [], emptyExcludes: [], truncated: false }
      : { summary: 'Saved', tags: [] }
  );
  const sent = (op: string) =>
    (send.mock.calls as unknown as Array<[string, { emoji?: string | null }]>)
      .filter(([o]) => o === op)
      .map(([, a]) => a.emoji);
  return { transport: { send } as never, sent };
};
const NAME = 'Work travel';
const [first, second] = suggestEmojiForName(NAME, 2);

describe.each([
  ['workspace', 'workspaces.save', ''],
  ['tag', 'tags.saveMeta', null],
] as const)('the emoji shown for a new %s', (kind, op, none) => {
  const open = () => {
    const t = make();
    const props = { transport: t.transport, onBack: vi.fn(), onDone: vi.fn() };
    render(
      kind === 'tag' ? (
        <TagEditorScreen {...props} allTags={[]} />
      ) : (
        <WorkspaceEditorScreen {...props} />
      )
    );
    const name = screen.getByLabelText(/^Name/);
    fireEvent.change(name, { target: { value: NAME } });
    const save = async () => {
      fireEvent.submit(name.closest('form') as HTMLFormElement);
      await waitFor(() => expect(t.sent(op)).toHaveLength(1));
      return t.sent(op)[0];
    };
    return { save };
  };

  it('is the one that is saved, also when it was only suggested', async () => {
    const { save } = open();
    expect(screen.getByRole('img', { name: first })).toBeTruthy();
    expect(await save()).toBe(first);
  });

  it('a chosen one wins, and “No emoji” stays off', async () => {
    const a = open();
    fireEvent.click(screen.getByRole('button', { name: `Use ${second}` }));
    expect(await a.save()).toBe(second);
    cleanup();
    const b = open();
    fireEvent.click(screen.getByRole('button', { name: 'No emoji' }));
    expect(await b.save()).toBe(none);
  });
});
