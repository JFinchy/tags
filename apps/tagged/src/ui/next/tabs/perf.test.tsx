// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TagRow } from '../../../background/messages.tags';
import type { WorkspaceView } from '../../../background/messages.workspaces';
import type { TabListItem } from '../../../domain/tabs/list';
import type { PaletteTransport } from '../../runtime-client';
import { TagsScreen } from '../tags/TagsScreen';
import { WorkspacesScreen } from '../workspaces/WorkspacesScreen';
import { TabsScreen } from './TabsScreen';
import { VirtualList } from './VirtualList';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeItems(count: number): TabListItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `t-${i}`,
    kind: 'tab',
    tabId: i + 1,
    key: `https://example.com/${i}`,
    url: `https://example.com/${i}`,
    title: `Tab Item ${i} ${i % 10 === 0 ? 'needle' : 'haystack'}`,
    site: `s${i % 20}.example.com`,
    open: true,
    tags: [`tag-${i % 10}`],
    workspaceIds: [],
    lastUsed: Date.now() - i * 1000,
  }));
}

function makeTagRows(count: number): TagRow[] {
  return Array.from({ length: count }, (_, i) => ({
    name: `tag-${i}`,
    depth: 0,
    count: 200,
    color: 'blue',
    colorSet: true,
    inherits: false,
    hasChildren: false,
    isTag: true,
  }));
}

function makeTransport(items: TabListItem[], rows: TagRow[]): PaletteTransport {
  const ws: WorkspaceView = {
    id: 'ws-big',
    name: 'BigSpace',
    key: 'bigspace',
    color: 'blue',
    include: ['tag-0'],
    exclude: [],
    createdAt: 0,
    updatedAt: 0,
    grouped: false,
    elsewhere: [],
    linkable: [],
    preview: {
      matched: items.slice(0, 500).map((it) => ({
        url: it.url,
        title: it.title,
        open: true,
        tags: it.tags,
      })),
      bumped: [],
      conflicts: [],
      emptyExcludes: [],
      truncated: false,
    },
  };
  return {
    send: vi.fn((op: string) => {
      if (op === 'tags.tree') return Promise.resolve({ rows, undo: false, finishing: false });
      if (op === 'tabs.list') {
        return Promise.resolve({
          open: items,
          saved: [],
          counts: {
            all: items.length,
            open: items.length,
            saved: 0,
            reading: 0,
            snoozed: 0,
            duplicates: 0,
          },
          tagSlots: [],
          windows: [],
          tagColors: {},
          look: { sort: 'order', layout: 'short' },
        });
      }
      if (op === 'workspaces.list') {
        return Promise.resolve({ workspaces: [ws], renames: [], tagColors: {} });
      }
      if (op === 'tags.suggestions') return Promise.resolve({ items: [] });
      return Promise.resolve({});
    }) as unknown as PaletteTransport['send'],
  };
}

describe('Speed with 500 and 2,000 tabs (tags-ibwb)', () => {
  it.each([500, 2000])('VirtualList mounts, scrolls, and selects cleanly with %i tabs', (count) => {
    const items = makeItems(count);
    const t0 = performance.now();
    const { container } = render(
      <div style={{ height: 480, overflow: 'auto' }}>
        <VirtualList
          items={items}
          layout="short"
          activeIndex={0}
          renderItem={(it) => (
            <li key={it.id} data-part="row">
              {it.title}
            </li>
          )}
        />
      </div>
    );
    const mountMs = performance.now() - t0;
    const scroller = container.firstElementChild as HTMLElement;
    Object.defineProperty(scroller, 'clientHeight', { value: 480, configurable: true });
    Object.defineProperty(scroller, 'scrollHeight', { value: count * 36, configurable: true });

    const t1 = performance.now();
    for (let y = 0; y <= 3600; y += 360) {
      scroller.scrollTop = y;
      fireEvent.scroll(scroller);
    }
    const scrollMs = performance.now() - t1;

    console.log(
      `PERF VirtualList(${count}): mount=${mountMs.toFixed(1)}ms scroll11x=${scrollMs.toFixed(1)}ms`
    );
    expect(container.querySelectorAll('[data-part="row"]').length).toBeLessThan(80);
    expect(mountMs).toBeLessThan(500);
    expect(scrollMs).toBeLessThan(500);
  });

  it.each([500, 2000])('TagsScreen opens and filters smoothly with %i tabs', async (count) => {
    const items = makeItems(count);
    const rows = makeTagRows(10);
    const transport = makeTransport(items, rows);

    const t0 = performance.now();
    render(
      <TagsScreen
        transport={transport}
        onGoWorkspaces={vi.fn()}
        onSaid={vi.fn()}
        onProblem={vi.fn()}
      />
    );
    const search = await screen.findByRole('textbox', { name: 'Search tags and pages' });
    await screen.findByRole('region', { name: 'tag-0' });
    const openMs = performance.now() - t0;

    const t1 = performance.now();
    fireEvent.change(search, { target: { value: 'needle' } });
    const typeMs = performance.now() - t1;

    console.log(
      `PERF TagsScreen(${count}): open=${openMs.toFixed(1)}ms type=${typeMs.toFixed(1)}ms`
    );
    expect(openMs).toBeLessThan(2000);
    expect(typeMs).toBeLessThan(500);
  });

  it.each([500, 2000])('TabsScreen opens, types, and selects all with %i tabs', async (count) => {
    const items = makeItems(count);
    const transport = makeTransport(items, makeTagRows(10));

    const t0 = performance.now();
    render(
      <TabsScreen
        surface="popover"
        transport={transport}
        onOpenShortcuts={vi.fn()}
        onOpenSettings={vi.fn()}
        onCloseDialog={vi.fn()}
        onSaid={vi.fn()}
        onProblem={vi.fn()}
      />
    );
    const search = await screen.findByRole('textbox', { name: 'Search tabs' });
    await screen.findByLabelText('Select all');
    const openMs = performance.now() - t0;

    const t1 = performance.now();
    fireEvent.change(search, { target: { value: 'needle' } });
    const typeMs = performance.now() - t1;

    const t2 = performance.now();
    fireEvent.click(screen.getByLabelText('Select all'));
    const selectAllMs = performance.now() - t2;

    console.log(
      `PERF TabsScreen(${count}): open=${openMs.toFixed(1)}ms type=${typeMs.toFixed(1)}ms selectAll=${selectAllMs.toFixed(1)}ms`
    );
    expect(openMs).toBeLessThan(2500);
    expect(typeMs).toBeLessThan(500);
    expect(selectAllMs).toBeLessThan(1500);
  });

  it('WorkspacesScreen opens smoothly with 500 matched pages', async () => {
    const items = makeItems(500);
    const transport = makeTransport(items, makeTagRows(10));

    const t0 = performance.now();
    render(
      <WorkspacesScreen
        transport={transport}
        onActiveChange={vi.fn()}
        onSaid={vi.fn()}
        onProblem={vi.fn()}
      />
    );
    await screen.findByText('BigSpace');
    const openMs = performance.now() - t0;

    const renderedRows = document.querySelectorAll('.ws-pages .row').length;
    console.log(`PERF WorkspacesScreen(500): open=${openMs.toFixed(1)}ms rows=${renderedRows}`);
    expect(renderedRows).toBeLessThanOrEqual(50);
    expect(openMs).toBeLessThan(2500);
  });
});
