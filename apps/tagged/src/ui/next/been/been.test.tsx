// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PaletteTransport } from '../../runtime-client';
import { BeenCard } from './BeenCard';

afterEach(cleanup);
const DAY = 86_400_000;
const show = (note?: string, related = 2) => {
  const been = { tabId: 7, url: 'https://a.example/', savedAt: DAY, now: 18 * DAY, note };
  const send = vi.fn(async (op: string, _args: unknown) =>
    op === 'been.get' ? been : { related: Array.from({ length: related }) }
  );
  const onPeek = vi.fn();
  const transport = { send } as unknown as PaletteTransport;
  render(<BeenCard surface="popover" transport={transport} onPeek={onPeek} />);
  return { send, onPeek };
};

it('says when, the note, and what goes with it; Hide takes the dot away too', async () => {
  const { send, onPeek } = show('Share it');
  await screen.findByText('You saved this page 17 days ago. Your note: “Share it”');
  fireEvent.click(await screen.findByRole('button', { name: 'Show 2 related pages' }));
  expect(onPeek).toHaveBeenCalledWith(7);
  fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
  expect(screen.queryByText(/You saved/)).toBeNull();
  expect(send).toHaveBeenCalledWith('been.hide', { tabId: 7 });
});

it('has no button when nothing goes with it', async () => {
  const { send } = show(undefined, 0);
  await screen.findByText('You saved this page 17 days ago.');
  await waitFor(() => expect(send).toHaveBeenCalledWith('tabs.peek', expect.anything()));
  expect(screen.queryByRole('button', { name: /related/ })).toBeNull();
});
