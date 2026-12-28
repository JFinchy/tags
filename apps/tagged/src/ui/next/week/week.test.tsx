// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PaletteTransport } from '../../runtime-client';
import { useKeyTip } from './use-key-tip';
import { WeekScreen } from './WeekScreen';

afterEach(cleanup);
const NOW = 100 * 86_400_000;

it('removes with a step to undo, and keeps a tag without a word', async () => {
  const p = { key: 'k', url: 'https://a.example/', title: 'Long read', site: 'a.example' };
  const week = {
    start: '2026-12-21',
    ended: true,
    saved: 9,
    found: 4,
    closed: 6,
    paidOff: [],
    unopened: [{ ...p, addedAt: NOW - 17 * 86_400_000, words: 920 }],
    emptyTags: [{ id: 't1', name: 'urgent', color: 'red' }],
    now: NOW,
    onMondays: true,
  };
  const send = vi.fn(async (op: string, _args: unknown) =>
    op === 'week.get' ? week : { summary: 'Removed 1 article', undo: 's1' }
  );
  const said = vi.fn();
  const transport = { send } as unknown as PaletteTransport;
  render(<WeekScreen transport={transport} onBack={vi.fn()} onOpened={vi.fn()} onSaid={said} />);
  await screen.findByText('Saved 17 days ago, 4 min read');
  expect(screen.queryByText('Saving these paid off')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Remove Long read' }));
  await waitFor(() => expect(said).toHaveBeenCalledWith('Removed 1 article', 's1'));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Keep urgent' })).toHaveProperty('disabled', false)
  );
  fireEvent.click(screen.getByRole('button', { name: 'Keep urgent' }));
  await waitFor(() => expect(send).toHaveBeenCalledWith('week.keepTag', { id: 't1' }));
  expect(said).toHaveBeenCalledOnce();
});

describe('the key in a message', () => {
  const setup = (tell = true) => {
    const send = vi.fn(async (_op: string, _args: unknown) => ({ tell }));
    const transport = { send } as unknown as PaletteTransport;
    let say: (text: string) => void = () => undefined;
    function Frame() {
      const box = useRef<HTMLDivElement>(null);
      const [said, set] = useState({ text: 'Older message' });
      say = (text) => set({ text });
      const key = useKeyTip(transport, box, said);
      return (
        <div ref={box}>
          <button type="button">
            Save and close<kbd>⌥S</kbd>
          </button>
          <button type="button">
            Open<kbd>↵</kbd>
          </button>
          <output>{key ?? 'none'}</output>
        </div>
      );
    }
    render(<Frame />);
    return { send, say: (text: string) => act(() => say(text)) };
  };
  const shown = () => screen.getByRole('status').textContent;

  it('waits for the button’s own message, and goes with it', async () => {
    const { send, say } = setup();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Save/ }), { detail: 1 });
    });
    expect(send).toHaveBeenCalledWith('tips.click', { key: 'S' });
    expect(shown()).toBe('none');
    say('Stashed 1');
    expect(shown()).toBe('⌥S');
    say('Something else');
    expect(shown()).toBe('none');
  });

  it('counts no press of a key, and no button without a letter', () => {
    const { send } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Save/ }), { detail: 0 });
    fireEvent.click(screen.getByRole('button', { name: /Open/ }), { detail: 1 });
    expect(send).not.toHaveBeenCalled();
  });
});
