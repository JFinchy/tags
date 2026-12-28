// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PaletteTransport } from '../../runtime-client';
import { TabsScreen } from './TabsScreen';
import { sessionTime } from './WhenLine';

afterEach(cleanup);
const NOW = new Date(2026, 11, 24, 14).getTime();
const LINKS = ['https://a.test/1', 'https://a.test/2'].map((url) => ({
  url,
  title: url,
  site: 'a.test',
}));
const seen = {
  id: 's1',
  windowId: 7,
  tabIndex: 2,
  key: 'https://metro.example',
  url: 'https://metro.example/',
  title: 'Lisbon metro map',
  site: 'metro.example',
  takenAt: new Date(2026, 11, 23, 17, 41).getTime(),
};

function setup(
  surface: 'popover' | 'full-tab',
  more: Partial<Parameters<typeof TabsScreen>[0]> = {}
) {
  const queries: string[] = [];
  const send = vi.fn(async (op: string, args: { query?: string }) => {
    if (op === 'tabs.list') {
      const q = args.query ?? '';
      queries.push(q);
      return {
        open: [],
        saved: [],
        totalOpen: 0,
        totalSaved: 0,
        hasMoreSaved: false,
        counts: {},
        tagColors: {},
        tagSlots: [],
        windows: [],
        presenting: false,
        now: NOW,
        ...(q === 'metro yesterday' ? { when: {}, seen: [seen] } : {}),
      };
    }
    if (op === 'pile.look') return { links: LINKS, private: 0 };
    if (op === 'workspaces.list') return { workspaces: [] };
    if (op === 'snapshots.restoreTab') return { status: 'opened', summary: 'Opened the tab' };
    return { results: [] };
  });
  const onSaid = vi.fn();
  render(
    <TabsScreen
      surface={surface}
      transport={{ send } as unknown as PaletteTransport}
      onOpenShortcuts={vi.fn()}
      onOpenSettings={vi.fn()}
      onCloseDialog={vi.fn(async () => undefined)}
      onSaid={onSaid}
      onProblem={vi.fn()}
      {...more}
    />
  );
  const type = (value: string) =>
    fireEvent.change(screen.getByRole('textbox', { name: 'Search tabs' }), { target: { value } });
  return { send, queries, onSaid, type };
}

describe.each(['popover', 'full-tab'] as const)('search by when, %s', (surface) => {
  it('says the day, offers nothing to create, and opens a page that was not saved', async () => {
    const { send, type, onSaid } = setup(surface);
    type('metro yesterday');
    expect(await screen.findByText('Lisbon metro map')).toBeTruthy();
    expect(screen.getByText('Open yesterday, 5:41 PM, not saved. metro.example')).toBeTruthy();
    expect(screen.getByText('Wednesday, Dec 23')).toBeTruthy();
    expect(screen.queryByText(/Create/)).toBeNull();
    expect(send.mock.calls.some(([op]) => op === 'meaning.query')).toBe(false);
    fireEvent.keyDown(document.body, { key: 'Enter' });
    await waitFor(() => expect(onSaid).toHaveBeenCalledWith('Opened the tab'));
    expect(send).toHaveBeenCalledWith('snapshots.restoreTab', {
      id: 's1',
      windowId: 7,
      tabIndex: 2,
    });
  });

  it('searches for the word instead, for that word only, and back', async () => {
    const { queries, type } = setup(surface);
    type('usa today');
    fireEvent.click(
      await screen.findByRole('button', { name: 'Search for the word “today” instead' })
    );
    await waitFor(() => expect(queries.at(-1)).toBe('usa "today"'));
    expect((await screen.findAllByText(/Create/)).length).toBeGreaterThan(0);
    // Typing on keeps it a word.
    type('usa today x');
    await waitFor(() => expect(queries.at(-1)).toBe('usa "today" x'));
    fireEvent.click(screen.getByRole('button', { name: 'Use it as a date' }));
    await waitFor(() => expect(queries.at(-1)).toBe('usa today x'));
    fireEvent.click(screen.getByRole('button', { name: /Search for the word/ }));
    // Gone from the search: the next time it is a date again.
    type('metro');
    type('today');
    await waitFor(() => expect(queries.at(-1)).toBe('today'));
    expect(screen.getByText('Today')).toBeTruthy();
  });
});

it('names the day of an earlier session', () => {
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  expect(sessionTime(at(24, 8, 2), NOW)).toBe('today, 8:02 AM');
  expect(sessionTime(at(23, 23, 59), at(24, 0, 1))).toBe('yesterday, 11:59 PM');
  expect(sessionTime(at(21, 11, 20), NOW)).toBe('Monday, 11:20 AM');
  expect(sessionTime(at(17, 9), NOW)).toBe('Dec 17, 9:00 AM');
});

it('a space between quotes makes no filter of the words, also after a minus', () => {
  const { type } = setup('popover');
  const box = screen.getByRole('textbox', { name: 'Search tabs' });
  for (const text of ['-"usa', '"fix #471', '-"today"']) {
    type(text);
    // Not stopped: the space is typed as any other.
    expect(fireEvent.keyDown(box, { key: ' ' })).toBe(true);
    expect((box as HTMLInputElement).value).toBe(text);
  }
  type('#trip');
  expect(fireEvent.keyDown(box, { key: ' ' })).toBe(false);
});

it('Escape on a screen over the list goes back to it, and does not reach the frame', async () => {
  const frame = vi.fn();
  window.addEventListener('keydown', frame);
  setup('popover');
  const box = await screen.findByRole('textbox', { name: 'Search tabs' });
  const clipboardData = { getData: () => LINKS.map((l) => l.url).join(' '), types: ['text/plain'] };
  fireEvent.paste(box, { clipboardData });
  const text = await screen.findByRole('textbox', { name: 'Text with links' });
  fireEvent.keyDown(text, { key: 'Escape' });
  expect(await screen.findByRole('textbox', { name: 'Search tabs' })).toBeTruthy();
  expect(frame).not.toHaveBeenCalled();
  window.removeEventListener('keydown', frame);
});
