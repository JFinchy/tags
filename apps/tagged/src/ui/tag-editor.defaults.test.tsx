// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MessageOp } from '../background/messages';
import type { PaletteTransport } from './runtime-client';
import { TagEditor } from './tag-editor';

afterEach(cleanup);

const transport: PaletteTransport = {
  async send<K extends MessageOp>(op: K) {
    if (op === 'tags.defaultsForPage') return { tags: ['work', 'ref'] } as never;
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
  });
});
