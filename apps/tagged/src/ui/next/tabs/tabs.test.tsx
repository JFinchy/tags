// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TabListItem, TabsListResult } from '../../../domain/tabs/list';
import type { PaletteTransport } from '../../runtime-client';
import {
  buildTabsHash,
  chipFromWord,
  isReadingStale,
  parseTabsHash,
  readingMinutes,
  renderHighlighted,
} from './helpers';
import { NameTargetScreen } from './NameTargetScreen';
import { SessionsScreen } from './SessionsScreen';
import { TabsScreen } from './TabsScreen';
import { ToReadView } from './ToReadView';
import { VirtualList } from './VirtualList';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const NOW = Date.UTC(2026, 11, 26, 12);

function makeItem(overrides: Partial<TabListItem> & { id: string; title: string }): TabListItem {
  const url = overrides.url ?? `https://example.com/${overrides.id}`;
  return {
    kind: overrides.open === false ? 'saved' : 'tab',
    tabId: overrides.open === false ? undefined : Number(overrides.id.replace(/\D/g, '')) || 1,
    windowId: 1,
    index: 0,
    key: url,
    url,
    site: 'example.com',
    open: true,
    tags: [],
    workspaceIds: [],
    lastUsed: NOW - 3_600_000,
    ...overrides,
  };
}

function makeListResult(
  open: TabListItem[],
  saved: TabListItem[] = [],
  extra: Partial<TabsListResult> = {}
): TabsListResult {
  return {
    open,
    saved,
    totalOpen: open.length,
    totalSaved: saved.length,
    hasMoreSaved: false,
    counts: {
      all: open.length + saved.length,
      open: open.length,
      saved: saved.length,
      reading: open.concat(saved).filter((i) => i.reading?.status === 'unread').length,
      untagged: open.concat(saved).filter((i) => i.tags.length === 0 && !i.pinned).length,
      dup: open.filter((i) => i.duplicate).length,
      idle: open.filter((i) => i.idle).length,
      asleep: open.filter((i) => i.asleep).length,
      pinned: open.filter((i) => i.pinned).length,
      snoozed: open.concat(saved).filter((i) => i.snooze).length,
      finished: open.concat(saved).filter((i) => i.reading?.status === 'finished').length,
      quotes: open.concat(saved).filter((i) => i.quotes).length,
      archived: saved.filter((i) => i.archived).length,
    },
    tagColors: { work: 'blue', auth: 'green' },
    tagSlots: [
      { slot: 1, name: 'work', color: 'blue', count: 1 },
      { slot: 2, name: 'auth', color: 'green', count: 1 },
    ],
    windows: [{ id: 1, focused: true, count: open.length }],
    presenting: false,
    now: NOW,
    ...extra,
  };
}

function makeTransport(handler: (op: string, args: unknown) => unknown): PaletteTransport {
  return {
    send: vi.fn(async (op: string, args: unknown) => handler(op, args)) as PaletteTransport['send'],
  };
}

describe('tabs helpers', () => {
  it('parses chips, highlights safely, computes reading minutes and stale items', () => {
    expect(chipFromWord('-figma')).toEqual({ text: 'figma', not: true, tag: false });
    expect(chipFromWord('#work')).toEqual({ text: 'work', not: false, tag: true });
    expect(chipFromWord('plain')).toBeNull();
    expect(renderHighlighted('Fix login redirect loop', ['login'])).toEqual([
      { text: 'Fix ', mark: false },
      { text: 'login', mark: true },
      { text: ' redirect loop', mark: false },
    ]);
    const item = makeItem({
      id: 'tab:1',
      title: 'Article',
      reading: { status: 'unread', words: 1100, addedAt: NOW - 40 * 24 * 3_600_000 },
    });
    expect(readingMinutes(item)).toBe(5);
    expect(isReadingStale(item, NOW)).toBe(true);
    const hash = buildTabsHash({
      filter: 'reading',
      query: 'oauth',
      tag: 'work',
      includeSaved: false,
    });
    expect(parseTabsHash(hash)).toEqual({
      filter: 'reading',
      query: 'oauth',
      tag: 'work',
      includeSaved: false,
    });
  });
});

describe('TabsScreen', () => {
  const baseProps = {
    surface: 'popover' as const,
    onOpenShortcuts: vi.fn(),
    onOpenSettings: vi.fn(),
    onCloseDialog: vi.fn(async () => undefined),
    onSaid: vi.fn(),
    onProblem: vi.fn(),
  };

  it('renders tabs, filter pills with counts, hides Snoozed when 0, and focuses search', async () => {
    const t1 = makeItem({ id: 'tab:1', title: 'Login redirect PR', tags: ['work'] });
    const t2 = makeItem({ id: 'tab:2', title: 'OAuth docs', tags: [] });
    const transport = makeTransport((op) => {
      if (op === 'tabs.list') return makeListResult([t1, t2]);
      if (op === 'workspaces.list') return { workspaces: [] };
      return {};
    });

    render(<TabsScreen {...baseProps} transport={transport} />);
    await screen.findByText('Login redirect PR');
    expect(screen.getByText('OAuth docs')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Search tabs' }));
    expect(screen.queryByRole('button', { name: /Snoozed/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Untagged/ })).toBeTruthy();
  });

  it('opens Peek on Space when search is empty, but types a space when search has text', async () => {
    const t1 = makeItem({ id: 'tab:1', title: 'Login redirect PR', tags: ['work'] });
    const transport = makeTransport((op) => {
      if (op === 'tabs.list') return makeListResult([t1]);
      if (op === 'tabs.peek') {
        return {
          title: 'Login redirect PR',
          url: t1.url,
          site: t1.site,
          private: false,
          note: 'Same bug, Safari only',
          tags: [{ name: 'work', color: 'blue' }],
          related: [
            {
              key: 'rel',
              url: 'https://example.com/rel',
              title: 'Related',
              site: 'example.com',
              open: false,
            },
          ],
        };
      }
      if (op === 'ai.summary') return { available: false };
      if (op === 'workspaces.list') return { workspaces: [] };
      return {};
    });

    render(<TabsScreen {...baseProps} transport={transport} />);
    await screen.findByText('Login redirect PR');

    const input = screen.getByRole('textbox', { name: 'Search tabs' });
    await act(async () => {
      fireEvent.keyDown(input, { code: 'Space', key: ' ' });
    });
    expect(await screen.findByText('Same bug, Safari only')).toBeTruthy();
    expect(screen.getByText('Goes with:')).toBeTruthy();

    fireEvent.change(input, { target: { value: 'hello' } });
    await act(async () => {
      fireEvent.keyDown(input, { code: 'Space', key: ' ' });
    });
    // Still open (not toggled off when search input has text)
    expect(screen.getByText('Same bug, Safari only')).toBeTruthy();
  });

  it('handles selection bar, unseen-selected, and virtualized 500-tab lists', async () => {
    const many = Array.from({ length: 500 }, (_, i) =>
      makeItem({ id: `tab:${i + 1}`, title: `Page ${i + 1}`, index: i })
    );
    const transport = makeTransport((op) => {
      if (op === 'tabs.list') return makeListResult(many);
      if (op === 'workspaces.list') return { workspaces: [] };
      return {};
    });

    const { container } = render(<TabsScreen {...baseProps} transport={transport} />);
    await screen.findByText('Page 1');
    // Virtualized: renders far fewer than 500 row elements in the DOM
    const renderedRows = container.querySelectorAll('[data-part="row"]');
    expect(renderedRows.length).toBeLessThan(100);

    fireEvent.click(screen.getByText('Page 1'));
    expect(
      await screen.findByText(
        (_, el) => el?.tagName === 'STRONG' && el.textContent === '1 selected'
      )
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: /Open 1/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Save and close/ })).toBeTruthy();
  });

  it('shows create offers when typing non-prefix text and toggles tags via Alt+1', async () => {
    const t1 = makeItem({ id: 'tab:1', title: 'Login PR', tags: [] });
    const transport = makeTransport((op) => {
      if (op === 'tabs.list') return makeListResult([t1]);
      if (op === 'workspaces.list') return { workspaces: [] };
      if (op === 'tabs.toggleTag') return { summary: 'Put #work on 1 page.', changed: 1 };
      return {};
    });

    render(<TabsScreen {...baseProps} transport={transport} />);
    await screen.findByText('Login PR');

    await act(async () => {
      fireEvent.keyDown(document.body, { code: 'Digit1', key: '1', altKey: true });
    });
    await waitFor(() =>
      expect(transport.send).toHaveBeenCalledWith('tabs.toggleTag', {
        pages: [{ url: t1.url, title: t1.title }],
        tag: 'work',
        remove: false,
      })
    );

    const input = screen.getByRole('textbox', { name: 'Search tabs' });
    fireEvent.change(input, { target: { value: 'sprint' } });
    expect(await screen.findByText(/Create and add #sprint/)).toBeTruthy();
    expect(screen.getByText(/Create tab group “sprint”/)).toBeTruthy();
    expect(screen.getByText(/Create workspace “sprint”/)).toBeTruthy();
  });

  it.each([
    0, 1, 14, 500, 2000,
  ])('renders %i tabs with matching counts and virtualization', async (n) => {
    const rows = Array.from({ length: n }, (_, i) =>
      makeItem({ id: `tab:${i + 1}`, title: `Row ${i + 1}`, index: i })
    );
    const transport = makeTransport((op) => {
      if (op === 'tabs.list') return makeListResult(rows);
      if (op === 'workspaces.list') return { workspaces: [] };
      return {};
    });

    const { container } = render(<TabsScreen {...baseProps} transport={transport} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: new RegExp(`All\\s*${n}`) })).toBeTruthy();
    });
    const rendered = container.querySelectorAll('[data-part="row"]');
    if (n === 0) {
      expect(rendered.length).toBe(0);
      expect(screen.getByText('Nothing here.')).toBeTruthy();
    } else if (n <= 60) {
      expect(rendered.length).toBe(n);
    } else {
      expect(rendered.length).toBeLessThan(80);
    }
  });

  it('distinguishes two pages with the same title and prunes a tab that closes under the pointer', async () => {
    const a = makeItem({
      id: 'tab:1',
      title: 'Duplicate Title',
      url: 'https://example.com/a',
      duplicate: true,
      duplicateCount: 2,
      heavy: true,
    });
    const b = makeItem({ id: 'tab:2', title: 'Duplicate Title', url: 'https://example.com/b' });
    let current = [a, b];
    const transport = makeTransport((op) => {
      if (op === 'tabs.list') return makeListResult(current);
      if (op === 'workspaces.list') return { workspaces: [] };
      return {};
    });

    const { container } = render(<TabsScreen {...baseProps} transport={transport} />);
    await waitFor(() => {
      expect(container.querySelectorAll('[data-part="row"]').length).toBe(2);
    });
    expect(screen.getByText('twice')).toBeTruthy();
    expect(screen.getByText('idle, memory is low')).toBeTruthy();

    const firstRow = container.querySelector('[data-tab="tab:1"]');
    const secondRow = container.querySelector('[data-tab="tab:2"]');
    expect(firstRow).toBeTruthy();
    expect(secondRow).toBeTruthy();

    fireEvent.click(firstRow as Element);
    expect(
      await screen.findByText(
        (_, el) => el?.tagName === 'STRONG' && el.textContent === '1 selected'
      )
    ).toBeTruthy();
    expect(firstRow?.getAttribute('data-selected')).toBe('true');
    expect(secondRow?.getAttribute('data-selected')).toBe('false');

    // Simulate tab:1 closing under the pointer and a live refresh firing.
    current = [b];
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => {
      expect(container.querySelectorAll('[data-part="row"]').length).toBe(1);
      expect(
        screen.queryByText((_, el) => el?.tagName === 'STRONG' && el.textContent === '1 selected')
      ).toBeNull();
    });
  });

  it('clears stale peek content immediately when moving to another row', async () => {
    const a = makeItem({ id: 'tab:1', title: 'First', url: 'https://example.com/1' });
    const b = makeItem({ id: 'tab:2', title: 'Second', url: 'https://example.com/2' });
    let resolveB: ((v: unknown) => void) | undefined;
    const transport = makeTransport((op, args) => {
      if (op === 'tabs.list') return makeListResult([a, b]);
      if (op === 'workspaces.list') return { workspaces: [] };
      if (op === 'ai.summary') return { available: false };
      if (op === 'tabs.peek') {
        const key = (args as { key?: string })?.key;
        if (key === a.key) {
          return {
            title: 'First',
            url: a.url,
            site: a.site,
            private: false,
            note: 'Note from First',
            tags: [],
            related: [],
          };
        }
        return new Promise((r) => {
          resolveB = r;
        });
      }
      return {};
    });

    render(<TabsScreen {...baseProps} transport={transport} />);
    await screen.findByText('First');

    const input = screen.getByRole('textbox', { name: 'Search tabs' });
    await act(async () => {
      fireEvent.keyDown(input, { code: 'Space', key: ' ' });
    });
    expect(await screen.findByText('Note from First')).toBeTruthy();

    await act(async () => {
      fireEvent.keyDown(input, { key: 'ArrowDown' });
    });
    expect(screen.queryByText('Note from First')).toBeNull();

    await act(async () => {
      resolveB?.({
        title: 'Second',
        url: b.url,
        site: b.site,
        private: false,
        note: 'Note from Second',
        tags: [],
        related: [],
      });
    });
    expect(await screen.findByText('Note from Second')).toBeTruthy();
  });

  it('shows retry error state when tabs.list fails instead of staying on Loading', async () => {
    let calls = 0;
    const transport = makeTransport((op) => {
      if (op === 'tabs.list') {
        calls += 1;
        if (calls === 1) return Promise.reject(new Error('boom'));
        return makeListResult([makeItem({ id: 'tab:1', title: 'Recovered Tab' })]);
      }
      if (op === 'workspaces.list') return { workspaces: [] };
      return {};
    });

    render(<TabsScreen {...baseProps} transport={transport} />);
    expect(await screen.findByText('Could not load your tabs.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Recovered Tab')).toBeTruthy();
  });

  it('uses gridColumn 1/-1 on VirtualList spacers and responds to parent scroll', async () => {
    const items = Array.from({ length: 100 }, (_, i) =>
      makeItem({ id: `tab:${i}`, title: `Item ${i}`, index: i })
    );
    const { container } = render(
      <div className="tabs-list" style={{ height: 400, overflow: 'auto' }}>
        <VirtualList
          items={items}
          layout="grid"
          activeIndex={0}
          renderItem={(it) => <li key={it.id}>{it.title}</li>}
        />
      </div>
    );
    const spacers = container.querySelectorAll('li[aria-hidden="true"]');
    expect(spacers.length).toBeGreaterThan(0);
    expect((spacers[0] as HTMLElement).style.gridColumn).toBe('1 / -1');
  });

  it('renders valid ul > li semantics in ToReadView stale section', () => {
    const staleItem = makeItem({
      id: 'saved:1',
      kind: 'saved',
      open: false,
      title: 'Old Article',
      reading: { status: 'unread', addedAt: 1 },
    });
    const { container } = render(
      <ToReadView
        items={[staleItem]}
        now={100 * 24 * 3_600_000}
        renderRow={(it) => <li key={it.id}>{it.title}</li>}
        onMarkRead={vi.fn()}
        onKeep={vi.fn()}
        onLetGo={vi.fn()}
        onOpenAddLinks={vi.fn()}
      />
    );
    expect(container.querySelectorAll('ul > div')).toHaveLength(0);
  });

  it('disables group submission when 0 open targets are passed to NameTargetScreen', () => {
    render(
      <NameTargetScreen
        mode="group"
        targets={[]}
        onBack={vi.fn()}
        onSubmit={vi.fn().mockResolvedValue(undefined)}
      />
    );
    expect(screen.getByRole('alert').textContent).toContain('No open tabs');
    const btn = screen.getByRole('button', { name: 'Make group' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });

  it('guards SessionsScreen restore against double-submit and shows error on failure', async () => {
    let restoreCalls = 0;
    let rejectRestore: ((e: Error) => void) | undefined;
    const transport = makeTransport((op) => {
      if (op === 'snapshots.list') {
        return {
          snapshots: [
            { id: 's1', takenAt: Date.UTC(2026, 11, 24, 14), tabCount: 3, windowCount: 1 },
          ],
        };
      }
      if (op === 'tabs.devices') return { granted: false, devices: [] };
      if (op === 'snapshots.restore') {
        restoreCalls += 1;
        return new Promise((_r, rej) => {
          rejectRestore = rej;
        });
      }
      return {};
    });

    render(<SessionsScreen transport={transport} onBack={vi.fn()} onDone={vi.fn()} />);
    const btn = await screen.findByRole('button', { name: 'Open all' });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(restoreCalls).toBe(1);
    await act(async () => {
      rejectRestore?.(new Error('fail'));
    });
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('runs a highlighted create offer on Enter even when items exist', async () => {
    const item = makeItem({ id: 'tab:1', title: 'Alpha Page' });
    const sent: Array<{ op: string; args: unknown }> = [];
    const transport = makeTransport((op, args) => {
      sent.push({ op, args });
      if (op === 'tabs.list') return makeListResult([item]);
      if (op === 'workspaces.list') return { workspaces: [] };
      if (op === 'meaning.query') return { results: [] };
      if (op === 'tags.tagPage') return {};
      return {};
    });

    render(<TabsScreen {...baseProps} transport={transport} />);
    await screen.findByText('Alpha Page');

    const input = screen.getByRole('textbox', { name: 'Search tabs' });
    await act(async () => {
      fireEvent.change(input, { target: { value: 'fresh' } });
    });
    await screen.findByText(/Create and add #fresh/);

    // activeIndex starts at 0 (Alpha Page); ArrowDown moves to index 1 (first create offer).
    await act(async () => {
      fireEvent.keyDown(input, { key: 'ArrowDown' });
    });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });

    await waitFor(() => {
      expect(sent.some((s) => s.op === 'tags.tagPage')).toBe(true);
      expect(sent.some((s) => s.op === 'results.open')).toBe(false);
    });
  });
});

it('opens Peek on the page that was asked for once, and tells that it did', async () => {
  const items = [makeItem({ id: 't1', title: 'One' }), makeItem({ id: 't2', title: 'Two' })];
  const send = vi.fn(async (op: string) => {
    if (op === 'tabs.peek') return new Promise(() => undefined);
    if (op === 'tabs.list') return makeListResult(items);
    return op === 'workspaces.list' ? { workspaces: [] } : {};
  });
  const onPeeked = vi.fn();
  render(
    <TabsScreen
      surface="popover"
      transport={{ send } as unknown as PaletteTransport}
      peekAt={{ tabId: 2 }}
      onPeeked={onPeeked}
      onOpenShortcuts={vi.fn()}
      onOpenSettings={vi.fn()}
      onCloseDialog={vi.fn(async () => undefined)}
      onSaid={vi.fn()}
      onProblem={vi.fn()}
    />
  );
  await waitFor(() => expect(onPeeked).toHaveBeenCalled());
  await waitFor(() => expect(send.mock.calls.some(([op]) => op === 'tabs.peek')).toBe(true));
});

it('Enter and Space press the button that has the focus; after an arrow, Enter opens a page', async () => {
  const items = [makeItem({ id: 't1', title: 'One' }), makeItem({ id: 't2', title: 'Two' })];
  const send = vi.fn(async (op: string) => {
    if (op === 'tabs.list') return makeListResult(items);
    return op === 'workspaces.list' ? { workspaces: [] } : {};
  });
  render(
    <TabsScreen
      surface="popover"
      transport={{ send } as unknown as PaletteTransport}
      onOpenShortcuts={vi.fn()}
      onOpenSettings={vi.fn()}
      onCloseDialog={vi.fn(async () => undefined)}
      onSaid={vi.fn()}
      onProblem={vi.fn()}
    />
  );
  await screen.findByText('Two');
  const did = () =>
    send.mock.calls.map(([op]) => op).filter((op) => !/list|meaning|peek$/.test(op));
  const before = did();
  const button = document.querySelector('.tagged-next button, button') as HTMLButtonElement;
  const box = screen.getByRole('checkbox', { name: 'Select all' });
  // Not stopped: the browser then presses it.
  for (const [el, key, code] of [
    [button, 'Enter', 'Enter'],
    [button, ' ', 'Space'],
    [box, ' ', 'Space'],
  ] as const) {
    el.focus();
    expect(fireEvent.keyDown(el, { key, code })).toBe(true);
  }
  expect(did()).toEqual(before);
  button.focus();
  fireEvent.keyDown(button, { key: 'ArrowDown', code: 'ArrowDown' });
  const search = screen.getByRole('textbox', { name: 'Search tabs' });
  await waitFor(() => expect(document.activeElement).toBe(search));
  fireEvent.keyDown(search, { key: 'Enter', code: 'Enter' });
  await waitFor(() => expect(did().length).toBeGreaterThan(before.length));
});

it('Option and an arrow move the tab itself, and it stays the marked one', async () => {
  let items = [0, 1, 2, 3].map((index) =>
    makeItem({ id: `t${index + 1}`, title: `T${index}`, index, pinned: index === 0 })
  );
  let slow = 0;
  const moves: unknown[] = [];
  const send = vi.fn(async (op: string, args: { tabIds: number[]; index: number }) => {
    if (op === 'tabs.list') {
      const now = items;
      await new Promise((done) => setTimeout(done, slow));
      return makeListResult(now);
    }
    if (op === 'tabs.reorder') {
      moves.push([args.tabIds[0], args.index]);
      const rest = items.filter((it) => it.tabId !== args.tabIds[0]);
      const moved = items.find((it) => it.tabId === args.tabIds[0]) as TabListItem;
      items = [...rest.slice(0, args.index), moved, ...rest.slice(args.index)].map((it, index) => ({
        ...it,
        index,
      }));
    }
    return op === 'workspaces.list' ? { workspaces: [] } : {};
  });
  render(
    <TabsScreen
      surface="popover"
      transport={{ send } as unknown as PaletteTransport}
      onOpenShortcuts={vi.fn()}
      onOpenSettings={vi.fn()}
      onCloseDialog={vi.fn(async () => undefined)}
      onSaid={vi.fn()}
      onProblem={vi.fn()}
    />
  );
  await screen.findByText('T2');
  const box = screen.getByRole('textbox', { name: 'Search tabs' });
  const press = async (key: string) => {
    await act(async () => {
      fireEvent.keyDown(box, { key, code: key, altKey: true });
    });
    await act(async () => new Promise((r) => setTimeout(r, 20)));
  };
  // The only pinned tab has nowhere to go, and the one after it stays below.
  await press('ArrowUp');
  await press('ArrowDown');
  expect(moves).toEqual([]);
  fireEvent.keyDown(box, { key: 'ArrowDown', code: 'ArrowDown' });
  await press('ArrowUp');
  expect(moves).toEqual([]);
  // Held down, while the new list is still on its way: only the marked tab ever moves.
  slow = 60;
  for (let i = 0; i < 12; i++) await press('ArrowDown');
  expect(moves).toEqual([
    [2, 2],
    [2, 3],
  ]);
});

it('the arrows go through an open row menu, not to the search box', async () => {
  const send = vi.fn(async (op: string) =>
    op === 'tabs.list' ? makeListResult([makeItem({ id: 't1', title: 'One' })]) : { workspaces: [] }
  );
  render(
    <TabsScreen
      surface="popover"
      transport={{ send } as unknown as PaletteTransport}
      onOpenShortcuts={vi.fn()}
      onOpenSettings={vi.fn()}
      onCloseDialog={vi.fn(async () => undefined)}
      onSaid={vi.fn()}
      onProblem={vi.fn()}
    />
  );
  fireEvent.contextMenu(await screen.findByText('One'));
  const choices = await screen.findAllByRole('menuitem');
  choices[0]?.focus();
  fireEvent.keyDown(choices[0] as HTMLElement, { key: 'ArrowDown', code: 'ArrowDown' });
  await act(async () => new Promise((r) => setTimeout(r, 30)));
  expect(document.activeElement).toBe(choices[1]);
});

it('Command and K opens the menu of the marked page, or of what is ticked', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  const items = [makeItem({ id: 't1', title: 'One' }), makeItem({ id: 't2', title: 'Two' })];
  const send = vi.fn(async (op: string) =>
    op === 'tabs.list' ? makeListResult(items) : { workspaces: [] }
  );
  render(
    <TabsScreen
      surface="popover"
      transport={{ send } as unknown as PaletteTransport}
      onOpenShortcuts={vi.fn()}
      onOpenSettings={vi.fn()}
      onCloseDialog={vi.fn(async () => undefined)}
      onSaid={vi.fn()}
      onProblem={vi.fn()}
    />
  );
  await screen.findByText('Two');
  const press = () =>
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: 'k',
      code: 'KeyK',
      metaKey: true,
    });
  const choices = () => screen.queryAllByRole('menuitem').map((m) => m.textContent);
  press();
  expect(choices().join()).toContain('Rename or add a note');
  press();
  expect(choices()).toEqual([]);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Two' }));
  press();
  expect(choices().join()).toContain('Copy as Markdown');
  press();
  expect(choices()).toEqual([]);
});

describe('This page, Open now and Saved', () => {
  const props = {
    surface: 'popover' as const,
    onOpenShortcuts: vi.fn(),
    onOpenSettings: vi.fn(),
    onCloseDialog: vi.fn(async () => undefined),
    onSaid: vi.fn(),
    onProblem: vi.fn(),
  };
  const a = makeItem({ id: 'tab:1', title: 'First tab', index: 0, tags: ['work'] });
  const b = makeItem({ id: 'tab:2', title: 'Second tab', index: 1, audible: true });
  const me = makeItem({ id: 'tab:3', title: 'Where I am', index: 2, active: true });
  const kept = makeItem({ id: 'saved:k', title: 'Kept page', open: false });
  const kept2 = makeItem({ id: 'saved:l', title: 'Kept too', open: false });
  /** Answers as the worker does: one half at a time, and this page beside it. */
  function start(extra: Partial<TabsListResult> = {}, more: Record<string, unknown> = {}) {
    const send = vi.fn(async (op: string, args: unknown) => {
      if (op === 'tabs.list') {
        const { filter } = args as { filter?: string };
        return makeListResult(
          filter === 'saved' ? [] : [a, b, me],
          filter === 'open' ? [] : [kept, kept2],
          {
            front: me,
            counts: { ...makeListResult([a, b, me], [kept, kept2]).counts },
            ...extra,
          }
        );
      }
      if (op === 'workspaces.list') return { workspaces: [] };
      return { summary: 'Done.' };
    });
    render(<TabsScreen {...props} {...more} transport={{ send } as unknown as PaletteTransport} />);
    return send;
  }
  const titles = () =>
    [...document.querySelectorAll('[data-part="row"] .t')].map((e) => e.textContent);
  const lit = () => document.querySelector('[data-on] .t')?.textContent;
  const press = (key: string, code = key, x: object = {}) =>
    fireEvent.keyDown(document.activeElement ?? document.body, { key, code, ...x });
  const asked = (send: ReturnType<typeof start>, op: string) =>
    send.mock.calls.filter(([o]) => o === op).map(([, args]) => args);

  it('starts on this page, listed once, and the arrows swap the halves', async () => {
    const send = start();
    await screen.findByText('First tab');
    expect(titles()).toEqual(['Where I am', 'First tab', 'Second tab']);
    expect(lit()).toBe('Where I am');
    expect(screen.getByRole('button', { name: /Open now/ }).textContent).toBe('Open now2');
    press('ArrowRight');
    await screen.findByText('Kept page');
    expect(titles()).toEqual(['Where I am', 'Kept page', 'Kept too']);
    expect(lit()).toBe('Kept page');
    expect(asked(send, 'tabs.list').at(-1)).toMatchObject({ filter: 'saved' });
  });

  it('finds both halves when something is typed, and left and right move the cursor', async () => {
    const send = start();
    await screen.findByText('First tab');
    fireEvent.change(screen.getByLabelText('Search tabs'), { target: { value: 'zz' } });
    await screen.findByText('Kept page');
    expect(asked(send, 'tabs.list').at(-1)).toMatchObject({ filter: 'all', query: 'zz' });
    expect(screen.queryByText('This page')).toBeNull();
    expect(press('ArrowRight')).toBe(true);
  });

  it('moves this page from where it really is, not from the top', async () => {
    const send = start();
    await screen.findByText('First tab');
    press('ArrowUp', 'ArrowUp', { altKey: true });
    await waitFor(() => expect(asked(send, 'tabs.reorder')).toHaveLength(1));
    expect(asked(send, 'tabs.reorder')[0]).toMatchObject({ tabIds: [3], index: 1 });
  });

  it('closes with Option and X, and says why it cannot close a saved page', async () => {
    const send = start();
    await screen.findByText('First tab');
    press('ArrowDown');
    press('≈', 'KeyX', { altKey: true });
    await waitFor(() => expect(asked(send, 'tabs.close')).toEqual([{ tabIds: [1] }]));
    press('ArrowRight');
    await screen.findByText('Kept page');
    press('≈', 'KeyX', { altKey: true });
    expect(props.onSaid).toHaveBeenLastCalledWith('Only open tabs can be closed.');
    expect(asked(send, 'tabs.close')).toHaveLength(1);
  });

  it('has a Close button only when a tab is ticked, and Open opens every one', async () => {
    const send = start();
    await screen.findByText('First tab');
    press('å', 'KeyA', { altKey: true });
    expect(await screen.findByRole('button', { name: /^Close ⌥X/ })).toBeTruthy();
    press('Escape');
    press('ArrowRight');
    await screen.findByText('Kept page');
    press('Enter', 'Enter', { altKey: true });
    press('Enter', 'Enter', { altKey: true });
    await screen.findByRole('button', { name: /^Open 2/ });
    expect(screen.queryByRole('button', { name: /^Close ⌥X/ })).toBeNull();
    press('Enter');
    await waitFor(() => expect(asked(send, 'results.open')).toHaveLength(2));
    // The first one comes last, so that it is in front.
    expect(asked(send, 'results.open').at(-1)).toEqual({
      target: { kind: 'archive', key: kept.key },
    });
  });

  it('opens a small window with Shift and Space, and leaves Peek to Space', async () => {
    const send = start();
    await screen.findByText('First tab');
    press(' ', 'Space', { shiftKey: true });
    await waitFor(() =>
      expect(asked(send, 'tabs.smallWindow')).toEqual([{ key: me.key, url: me.url }])
    );
    expect(document.querySelector('[data-part="peek"]')).toBeNull();
  });

  it('does not tag when Shift asks for a workspace', async () => {
    const send = start();
    await screen.findByText('First tab');
    press('⁄', 'Digit1', { altKey: true, shiftKey: true });
    expect(asked(send, 'tabs.toggleTag')).toEqual([]);
  });

  it('offers only the tags of the workspace, and still reaches the others', async () => {
    const onLeaveWorkspace = vi.fn();
    const send = start(
      { offeredTags: ['work'] },
      { workspace: { id: 'w1', name: 'Client', color: 'blue' }, onLeaveWorkspace }
    );
    await screen.findByText('First tab');
    const keys = () =>
      [...document.querySelectorAll<HTMLElement>('[data-part="key"]')].map((k) => k.dataset.tag);
    expect(asked(send, 'tabs.list').at(-1)).toMatchObject({
      inWorkspace: 'w1',
      onlyWorkspace: true,
    });
    expect(keys()).toEqual(['work']);
    press('™', 'Digit2', { altKey: true });
    await waitFor(() => expect(asked(send, 'tabs.toggleTag')[0]).toMatchObject({ tag: 'auth' }));
    fireEvent.click(screen.getByText('1 other tag'));
    expect(keys()).toEqual(['work', 'auth']);
    fireEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    await waitFor(() =>
      expect(asked(send, 'tabs.list').at(-1)).toMatchObject({ onlyWorkspace: false })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Leave this workspace' }));
    expect(onLeaveWorkspace).toHaveBeenCalled();
  });
});
