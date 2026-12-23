// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MessageOp } from '../background/messages';
import type { PaletteTransport } from './runtime-client';
import { TagEditor } from './tag-editor';

afterEach(cleanup);

const sent: Array<[string, unknown]> = [];
let suggestions: unknown = [];
const corrections = () => sent.filter(([op]) => op === 'learned.tagCorrection').map(([, a]) => a);
const removed = { url: 'https://docs.test/a', removed: 'ref' };
const transport: PaletteTransport = {
  async send<K extends MessageOp>(op: K, args: unknown) {
    sent.push([op, args]);
    if (op === 'tags.defaultsForPage') return { tags: ['work', 'ref'] } as never;
    if (op === 'tags.suggest') return suggestions as never;
    return [] as never;
  },
};
const target = { url: 'https://docs.test/a', title: 'A', tagNames: [] } as never;

describe('TagEditor site-rule default tags', () => {
  it('pre-fills chips, a removed chip is not added, the rest are added with the typed tag', async () => {
    const onAdd = vi.fn(async (_name: string) => undefined);
    render(
      <TagEditor
        targets={[target]}
        transport={transport}
        busy={false}
        onAdd={onAdd}
        onClose={() => undefined}
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Remove default tag ref' }));
    fireEvent.change(screen.getByLabelText('New tag name'), { target: { value: 'extra' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tags' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
    expect(onAdd.mock.calls.map((c) => c[0])).toEqual(['work', 'extra']);
    // The removed chip is reported as a correction, with what was typed instead.
    expect(sent).toContainEqual([
      'learned.tagCorrection',
      { url: 'https://docs.test/a', removed: 'ref', added: 'extra' },
    ]);
  });

  async function withoutRef() {
    // A transport of its own: suggestions are cached per transport.
    sent.length = 0;
    const onAdd = vi.fn(async (_name: string) => undefined);
    render(
      <TagEditor
        targets={[target]}
        transport={{ ...transport }}
        busy={false}
        onAdd={onAdd}
        onClose={() => undefined}
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Remove default tag ref' }));
    return onAdd;
  }

  it('records the removal when saving by clicking a suggestion', async () => {
    await withoutRef();
    fireEvent.change(screen.getByLabelText('New tag name'), { target: { value: 'ex' } });
    fireEvent.click(screen.getByRole('option', { name: 'Create #ex' }));
    await waitFor(() => expect(corrections()).toEqual([{ ...removed, added: 'ex' }]));
  });

  it('names no replacement for a suggestion the person did not choose', async () => {
    suggestions = [{ name: 'first', color: 'green', count: 2 }];
    const onAdd = await withoutRef();
    await screen.findByRole('option', { name: /first/ });
    fireEvent.keyDown(screen.getByLabelText('New tag name'), { key: 'Enter' });
    // Only the chip that was left, never the suggestion nobody chose.
    await waitFor(() => expect(onAdd.mock.calls).toEqual([['work']]));
    expect(corrections()).toEqual([removed]);
  });
});
