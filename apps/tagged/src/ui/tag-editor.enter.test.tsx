// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PaletteTransport } from './runtime-client';
import { TagEditor } from './tag-editor';

afterEach(cleanup);

const SUGGESTIONS = [
  { name: 'api-gateway', color: 'blue', count: 3 },
  { name: 'api', color: 'green', count: 1 },
];

async function editor() {
  const onAdd = vi.fn(async () => {});
  const transport = {
    send: vi.fn(async (op: string, args: { prefix?: string }) =>
      op === 'tags.suggest'
        ? SUGGESTIONS.filter((s) => s.name.startsWith(args.prefix ?? ''))
        : op === 'tags.defaultsForPage'
          ? { tags: [] }
          : []
    ),
  } as unknown as PaletteTransport;
  render(
    <TagEditor targets={[]} transport={transport} busy={false} onAdd={onAdd} onClose={() => {}} />
  );
  const input = screen.getByRole('combobox', { name: 'New tag name' });
  await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(0));
  const type = async (value: string, first: RegExp) => {
    fireEvent.change(input, { target: { value } });
    await waitFor(() => expect(screen.getAllByRole('option')[0]?.textContent).toMatch(first));
  };
  const press = (key: string) => fireEvent.keyDown(input, { key });
  return { onAdd, type, press, input };
}

describe('Enter in the tag editor', () => {
  it('adds the exact match, not the more used tag it is a prefix of', async () => {
    const e = await editor();
    await e.type('api', /^#api1$/);
    e.press('Enter');
    await waitFor(() => expect(e.onAdd.mock.calls).toEqual([['api']]));
  });

  it('creates a new tag that is a prefix of an existing one', async () => {
    const e = await editor();
    await e.type('ap', /Create #ap$/);
    e.press('Enter');
    await waitFor(() => expect(e.onAdd.mock.calls).toEqual([['ap']]));
  });

  it('adds nothing with nothing typed, until an option is chosen', async () => {
    const e = await editor();
    expect(e.input.getAttribute('aria-activedescendant')).toBeNull();
    e.press('Enter');
    // No tag: the empty name is what makes the caller say "Type a tag name first."
    await waitFor(() => expect(e.onAdd.mock.calls).toEqual([['']]));
    e.onAdd.mockClear();
    e.press('ArrowDown');
    e.press('Enter');
    await waitFor(() => expect(e.onAdd.mock.calls).toEqual([['api-gateway']]));
  });
});
