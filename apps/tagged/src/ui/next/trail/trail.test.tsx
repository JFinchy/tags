// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Trail, TrailRow } from '../../../domain/trail/trail';
import type { PaletteTransport } from '../../runtime-client';
import { TrailScreen } from './TrailScreen';
import { fromText, recent, whenOpened } from './words';

afterEach(cleanup);
const NOW = new Date(2026, 11, 24, 14).getTime();
const HOUR = 3_600_000;
const row = (n: number, depth: number, more: Partial<TrailRow> = {}): TrailRow => ({
  key: `k${n}`,
  url: `https://s.example/${n}`,
  title: `Page ${n}`,
  site: 's.example',
  depth,
  state: 'open',
  tabId: n,
  pinned: false,
  tags: [],
  ...more,
});
const four = [1, 2, 3, 4].map((h) => NOW - h * HOUR);

function show(value: Trail | null) {
  const on = {
    onBack: vi.fn(),
    onOpened: vi.fn(),
    onSpace: vi.fn(),
    onSaveAndClose: vi.fn(async () => undefined),
    onPin: vi.fn(async () => undefined),
    onProblem: vi.fn(),
  };
  const send = vi.fn(async (op: string) => (op === 'trail.get' ? value : { tabId: 1 }));
  render(<TrailScreen transport={{ send } as unknown as PaletteTransport} of={{}} {...on} />);
  return { on, send };
}
const trail = (more: Partial<Trail> = {}): Trail => ({
  rows: [
    row(1, 0),
    row(2, 1, { me: true }),
    row(3, 2),
    row(4, 2, { pinned: true }),
    row(5, 2, { state: 'saved', tabId: undefined }),
  ],
  from: { title: 'Page 1' },
  start: 'unknown',
  times: four,
  now: NOW,
  ...more,
});

it('closes only the open, unpinned pages this one led to', async () => {
  const { on } = show(trail());
  fireEvent.click(await screen.findByRole('button', { name: 'Save and close the tab it led to' }));
  expect(on.onSaveAndClose.mock.calls).toEqual([[[expect.objectContaining({ tabId: 3 })]]]);
  fireEvent.click(screen.getByRole('button', { name: 'Make a workspace of this trail' }));
  expect(on.onSpace.mock.calls[0]?.[0]).toHaveLength(5);
});

it('says what Chrome does not tell, and offers no buttons for one page', async () => {
  show(trail({ rows: [row(2, 0, { me: true })], from: 'unknown', times: [] }));
  expect(await screen.findByText(/^This page\. Typed, a bookmark or another app/)).toBeTruthy();
  expect(screen.getByText(/^Not counted yet/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /workspace|Save|Pin/ })).toBeNull();
});

it('offers a pin only for a page that is open, not pinned, and opened often this week', async () => {
  const { on } = show(trail());
  fireEvent.click(await screen.findByRole('button', { name: 'Pin it' }));
  expect(on.onPin).toHaveBeenCalledWith(2);
  cleanup();
  const old = four.map((t) => t - 8 * 24 * HOUR);
  show(trail({ times: old }));
  await screen.findByText('4 times');
  expect(screen.queryByRole('button', { name: 'Pin it' })).toBeNull();
});

it('opens a page, goes back with Escape, and shows nothing for a private page', async () => {
  const { on, send } = show(trail());
  const list = await screen.findByRole('list', { name: 'How you got here' });
  fireEvent.click(within(list).getByRole('button', { name: /Page 5/ }));
  await waitFor(() => expect(on.onOpened).toHaveBeenCalled());
  expect(send).toHaveBeenCalledWith('trail.open', { key: 'k5' });
  const frame = vi.fn();
  window.addEventListener('keydown', frame);
  fireEvent.keyDown(document.body, { key: 'Escape' });
  window.removeEventListener('keydown', frame);
  expect(on.onBack).toHaveBeenCalledTimes(1);
  expect(frame).not.toHaveBeenCalled();
  cleanup();
  show(null);
  expect(await screen.findByText('This page is not shown right now.')).toBeTruthy();
});

it('names days as people do', () => {
  expect(whenOpened(NOW - 60_000, NOW)).toBe('Today, 1:59 PM');
  expect(whenOpened(new Date(2026, 11, 23, 23, 59).getTime(), NOW)).toBe('Yesterday, 11:59 PM');
  expect(whenOpened(new Date(2026, 11, 22, 10, 5).getTime(), NOW)).toBe('Tuesday, 10:05 AM');
  expect(whenOpened(new Date(2026, 11, 17, 10, 5).getTime(), NOW)).toBe('Dec 17, 10:05 AM');
  expect(whenOpened(new Date(2025, 11, 7, 22).getTime(), NOW)).toBe('Dec 7, 2025, 10:00 PM');
  expect(recent([NOW, NOW - 7 * 24 * HOUR], NOW)).toBe(1);
  expect(fromText('hidden')).toBe('Opened from a page that is not shown');
});
