// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageMap, MessageOp, PopoverContext } from '../background/messages';
import {
  type ActiveGroupContext,
  buildCommandCatalog,
  filterCommands,
  type PaletteCommandId,
  parseRestoreGroupId,
} from '../domain/commands';
import type { PageMeta, StashedGroup, Tag, TagColor } from '../domain/db';
import { formatMarkdownLink } from '../domain/markdown';
import {
  ArchiveIndex,
  type OpenTab,
  parse,
  rank,
  resolveArchive,
  type WorkspaceStub,
} from '../domain/palette';
import { normaliseTagName, tagKey } from '../domain/tags/names';
import type { PaletteTransport } from './runtime-client';
import {
  buildActions,
  defaultClipboard,
  type PaletteSurface,
  TaggedApp,
  type TextClipboard,
} from './TaggedApp';

const { mockBrowserSendMessage } = vi.hoisted(() => ({
  mockBrowserSendMessage: vi.fn(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      sendMessage: mockBrowserSendMessage,
    },
  },
}));

type QueryArgs = MessageMap['palette.query']['args'];
type QueryResult = MessageMap['palette.query']['result'];

class FakeTransport implements PaletteTransport {
  calls: Array<{ op: MessageOp; args: unknown }> = [];
  openTabs: OpenTab[] = [
    {
      id: 1,
      windowId: 1,
      index: 0,
      url: 'https://example.com/1',
      title: 'Alpha',
      pinned: false,
      suspended: false,
      lastAccessed: 20_000,
    },
    {
      id: 2,
      windowId: 1,
      index: 1,
      url: 'https://example.com/2',
      title: 'Beta',
      pinned: false,
      suspended: false,
      lastAccessed: 10_000,
    },
  ];
  tags: Tag[] = [
    { id: 't-work', key: 'work', name: 'work', color: 'purple', createdAt: 1 },
    { id: 't-alpha', key: 'alpha', name: 'alpha', color: 'blue', createdAt: 1 },
  ];
  pages: PageMeta[] = [
    {
      key: 'https://example.com/1',
      url: 'https://example.com/1',
      title: 'Alpha',
      tagIds: ['t-work'],
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    },
    {
      key: 'https://saved.example/a',
      url: 'https://saved.example/a',
      title: 'Saved page',
      tagIds: ['t-alpha'],
      bookmarkId: 'bm-a',
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    },
  ];
  workspaces: WorkspaceStub[] = [];
  stashedGroups: StashedGroup[] = [];
  activeGroup?: ActiveGroupContext;
  popoverContext?: PopoverContext;
  lastResults: QueryResult['results'] = [];
  siteSuggestions: MessageMap['tags.suggestForPage']['result'] = [];
  queryHandler?: (args: QueryArgs) => QueryResult | Promise<QueryResult>;
  hostTab?: { site?: string };
  badge = 0;
  devItems: MessageMap['dev.list']['result']['items'] = [
    { kind: 'environment', id: 'e-local', name: 'local', detail: 'http://localhost:3000' },
    { kind: 'environment', id: 'e-staging', name: 'staging', detail: 'https://staging.test' },
    { kind: 'preset', id: 'p-debug', name: 'debug', detail: 'debug=1' },
    { kind: 'profile', id: 'a-admin', name: 'admin', detail: 'http://localhost/*' },
  ];
  commandRunHandler?: (args: {
    id: PaletteCommandId;
    confirm?: string;
  }) => MessageMap['commands.run']['result'] | Promise<MessageMap['commands.run']['result']>;

  async send<K extends MessageOp>(
    op: K,
    args: MessageMap[K]['args']
  ): Promise<MessageMap[K]['result']> {
    this.calls.push({ op, args });
    let value: unknown;
    if (op === 'palette.query') {
      const queryArgs = args as QueryArgs;
      value = this.queryHandler ? await this.queryHandler(queryArgs) : this.query(queryArgs);
    } else if (op === 'results.open') {
      const open = args as MessageMap['results.open']['args'];
      const found = this.lastResults.find((result) =>
        open.target.kind === 'tab'
          ? result.kind === 'tab' && result.tab.id === open.target.tabId
          : result.kind === 'archive' && result.page.key === open.target.key
      );
      value = {
        tabId: open.target.kind === 'tab' && !open.newTab ? open.target.tabId : 99,
        kind: open.target.kind,
        url:
          found?.kind === 'tab' ? found.tab.url : found?.kind === 'archive' ? found.page.url : '',
      };
    } else if (op === 'stash.tabs') {
      const ids = (args as { tabIds: number[] }).tabIds;
      this.openTabs = this.openTabs.filter((t) => !ids.includes(t.id));
      value = { summary: `Stashed ${ids.length}`, stashed: ids.length };
    } else if (op === 'tabs.suspend') {
      const ids = (args as { tabIds: number[] }).tabIds;
      value = { summary: `Suspended ${ids.length} tabs`, suspended: ids.length, skipped: [] };
    } else if (op === 'tags.suggestForPage') {
      value = this.siteSuggestions;
    } else if (op === 'tags.tagPage') {
      const req = args as MessageMap['tags.tagPage']['args'];
      const tagIds: string[] = [];
      const tagNames: string[] = [];
      for (const raw of req.tags) {
        const clean = normaliseTagName(raw);
        if (!clean) continue;
        const key = tagKey(clean);
        let existing = this.tags.find((t) => t.key === key);
        if (!existing) {
          existing = {
            id: `t-${key}`,
            key,
            name: clean,
            color: 'green',
            createdAt: Date.now(),
          };
          this.tags.push(existing);
        }
        if (!tagIds.includes(existing.id)) {
          tagIds.push(existing.id);
          tagNames.push(existing.name);
        }
      }
      const existingPage = this.pages.find((p) => p.key === req.url);
      if (existingPage) {
        existingPage.tagIds = [...new Set([...existingPage.tagIds, ...tagIds])];
        existingPage.updatedAt += 1;
      } else {
        this.pages.push({
          key: req.url,
          url: req.url,
          title: req.title ?? req.url,
          tagIds,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          retrievals: 0,
        });
      }
      value = { key: req.url, tags: tagNames };
    } else if (op === 'tags.suggest') {
      const suggest = args as MessageMap['tags.suggest']['args'];
      const prefix = suggest.prefix.toLowerCase();
      value = this.tags
        .filter((t) => t.key.startsWith(prefix))
        .map((t) => ({
          name: t.name,
          color: t.color,
          count: this.pages.filter((p) => p.tagIds.includes(t.id)).length,
        }))
        .slice(0, suggest.limit ?? 8);
    } else if (op === 'snooze.presets') {
      value = {
        presets: [
          { id: 'tomorrow', label: 'Tomorrow', at: 5_000_000, detail: 'Fri, 9:00 AM' },
          { id: 'next-week', label: 'Next week', at: 9_000_000, detail: 'Mon, 9:00 AM' },
          { id: 'custom', label: 'Custom…' },
        ],
        badge: this.badge,
      };
      this.badge = 0;
    } else if (op === 'snooze.create') {
      const req = args as MessageMap['snooze.create']['args'];
      value = {
        summary: `Snoozed until ${req.wakeAt}`,
        result: { status: 'snoozed', id: 's1', tabs: 1, wakeAt: req.wakeAt },
      };
    } else if (op === 'popover.close') {
      value = { closed: true };
    } else if (op === 'tabs.bulkUndo') {
      value = { summary: 'Restored 12 tabs', restored: 12 };
    } else if (op === 'commands.list') {
      const { filter } = args as MessageMap['commands.list']['args'];
      value = {
        commands: filterCommands(
          buildCommandCatalog({
            activeGroup: this.activeGroup,
            hostTab: this.hostTab,
            stashedGroups: this.stashedGroups,
          }),
          filter
        ),
      };
    } else if (op === 'commands.run') {
      const req = args as MessageMap['commands.run']['args'];
      if (this.commandRunHandler) {
        value = await this.commandRunHandler(req);
      } else if (req.id === 'copy-markdown') {
        const first = this.openTabs[0];
        value = first
          ? {
              summary: 'Copied Markdown link',
              clipboardText: formatMarkdownLink({ title: first.title, url: first.url }),
            }
          : { summary: 'No URL to copy.' };
      } else if (req.id === 'copy-url') {
        const first = this.openTabs[0];
        value = first
          ? { summary: 'Copied URL', clipboardText: first.url }
          : { summary: 'No URL to copy.' };
      } else if (req.id === 'previous-tab') {
        value = { summary: 'Switched to previous tab', closeSurface: true };
      } else if (req.id === 'open-tagged-tab') {
        value = { summary: 'Opened Tagged tab', closeSurface: true };
      } else if (parseRestoreGroupId(req.id) !== null) {
        const gid = parseRestoreGroupId(req.id);
        const found = this.stashedGroups.find((g) => g.id === gid);
        value = {
          summary: `Restored group "${found?.title || 'Untitled group'}" (${found?.pageKeys.length ?? 0} pages)`,
          closeSurface: true,
        };
      } else {
        value = { summary: `Ran ${req.id}` };
      }
    } else if (op === 'dev.list') {
      const { filter } = args as MessageMap['dev.list']['args'];
      const needle = filter.toLowerCase();
      value = {
        items: this.devItems.filter(
          (item) => needle.length === 0 || item.name.toLowerCase().includes(needle)
        ),
      };
    } else if (op === 'dev.run') {
      const req = args as MessageMap['dev.run']['args'];
      value =
        req.kind === 'profile'
          ? {
              summary:
                'Tagged needs permission for http://localhost/*. Allow it in Settings → Developer.',
              outcome: 'denied',
              missing: 'host',
            }
          : { summary: `Ran ${req.kind}:${req.id}`, outcome: 'switched' };
    } else if (op === 'dev.compare') {
      const req = args as MessageMap['dev.compare']['args'];
      value = { summary: `Compared ${req.id}`, mode: 'tiled' };
    }
    return value as MessageMap[K]['result'];
  }

  query(args: QueryArgs): QueryResult {
    const query = parse(args.input, {
      committedChips: args.chips,
      knownTags: new Set(this.tags.map((t) => t.key)),
    });
    const archiveIndex = new ArchiveIndex(resolveArchive(this.pages, this.tags));
    this.lastResults = rank({
      query,
      openTabs: this.openTabs,
      mruOrder: this.openTabs.map((t) => t.id),
      archive: archiveIndex,
      workspaces: this.workspaces,
      now: 30_000,
      limitPerGroup: 50,
    });
    const tagColors = Object.fromEntries(this.tags.map((t) => [t.name, t.color]));
    return this.popoverContext
      ? { query, results: this.lastResults, tagColors, popoverContext: this.popoverContext }
      : { query, results: this.lastResults, tagColors };
  }

  callsFor<K extends MessageOp>(op: K): Array<MessageMap[K]['args']> {
    return this.calls
      .filter((call) => call.op === op)
      .map((call) => call.args as MessageMap[K]['args']);
  }
}

const renderPalette = (
  transport: FakeTransport,
  surface: PaletteSurface = 'full-tab',
  strict = false,
  clipboard?: TextClipboard
) => {
  const app = <TaggedApp transport={transport} surface={surface} clipboard={clipboard} />;
  return render(strict ? <StrictMode>{app}</StrictMode> : app);
};

const ready = async () => {
  const input = await screen.findByRole('combobox');
  await waitFor(() => expect(input.getAttribute('aria-busy')).toBe('false'));
  return input;
};

describe('TaggedApp palette', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    mockBrowserSendMessage.mockReset();
  });

  it('stabilizes without looping when rendered with the default extension transport (B1)', async () => {
    const fake = new FakeTransport();
    mockBrowserSendMessage.mockImplementation(
      async (msg: { op: MessageOp; args: MessageMap[MessageOp]['args'] }) => ({
        ok: true,
        value: await fake.send(msg.op, msg.args as never),
      })
    );
    render(<TaggedApp />);
    const input = await ready();
    await screen.findByText('Alpha');
    await new Promise((r) => setTimeout(r, 80));
    expect(input.getAttribute('aria-busy')).toBe('false');
    expect(fake.callsFor('palette.query')).toHaveLength(1);
    // One palette.query, plus the single snooze.presets ask for the back-from-snooze badge, plus
    // the Performance chip's single performance.status ask, and layouts.state for the split
    // actions. Four, once: not a render loop.
    expect(fake.callsFor('performance.status')).toHaveLength(1);
    expect(fake.callsFor('snooze.presets')).toHaveLength(1);
    expect(fake.callsFor('layouts.state')).toHaveLength(1);
    expect(mockBrowserSendMessage).toHaveBeenCalledTimes(4);
  });

  it.each([
    'full-tab',
    'popup',
    'popover',
  ] as const)('mounts the %s surface with real cmdk ARIA', async (surface) => {
    const transport = new FakeTransport();
    renderPalette(transport, surface);
    const input = await ready();
    const list = screen.getByRole('listbox', { name: 'Tagged results' });
    expect(screen.getByTestId('tagged-root').className).toContain(`tagged-${surface}`);
    if (surface === 'full-tab') expect(document.activeElement).not.toBe(input);
    else expect(document.activeElement).toBe(input);
    expect(input.getAttribute('aria-controls')).toBe(list.id);
    expect(list.getAttribute('aria-multiselectable')).toBe('true');
    const active = input.getAttribute('aria-activedescendant');
    expect(active).toBeTruthy();
    expect(document.getElementById(active as string)).not.toBeNull();
  });

  it('coalesces StrictMode setup into one query', async () => {
    const transport = new FakeTransport();
    renderPalette(transport, 'full-tab', true);
    await ready();
    await screen.findByText('Alpha');
    expect(transport.callsFor('palette.query')).toHaveLength(1);
  });

  it('lets only the latest deferred response win and blocks Enter while a newer query is pending', async () => {
    const transport = new FakeTransport();
    const pending: Array<{ resolve(value: QueryResult): void; args: QueryArgs }> = [];
    transport.queryHandler = (args) =>
      new Promise<QueryResult>((resolve) => pending.push({ resolve, args }));
    renderPalette(transport);
    await waitFor(() => expect(pending).toHaveLength(1));
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'new' } });
    await waitFor(() => expect(pending).toHaveLength(2));
    const newest: OpenTab = {
      id: 2,
      windowId: 1,
      index: 1,
      url: 'https://example.com/2',
      title: 'Newest',
      pinned: false,
      suspended: false,
    };
    await act(async () => {
      pending[1]?.resolve({
        query: parse('new'),
        results: [{ kind: 'tab', key: 'tab:2', tab: newest, archived: false, tagNames: [] }],
        tagColors: {},
      });
      await Promise.resolve();
    });
    await screen.findByText('Newest');
    await act(async () => {
      pending[0]?.resolve({
        query: parse(''),
        results: [
          {
            kind: 'tab',
            key: 'tab:1',
            tab: { id: 1, windowId: 1, url: 'https://example.com/1', title: 'Stale' },
            archived: false,
            tagNames: [],
          },
        ],
        tagColors: {},
      });
      await Promise.resolve();
    });
    expect(screen.queryByText('Stale')).toBeNull();
    expect(screen.getByText('Newest')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(transport.callsFor('results.open')).toHaveLength(1));
    expect(transport.callsFor('results.open')[0]?.target).toEqual({ kind: 'tab', tabId: 2 });

    fireEvent.change(input, { target: { value: 'pending' } });
    await waitFor(() => expect(pending).toHaveLength(3));
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(transport.callsFor('results.open')).toHaveLength(1);
  });

  it('wraps arrows, honours Home/End, moves highlight on pointer hover (M8), and opens ⌘/Ctrl Enter in a new tab', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    const descendant = () => input.getAttribute('aria-activedescendant');
    const first = descendant();
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    const last = descendant();
    expect(last).not.toBe(first);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(descendant()).toBe(first);
    fireEvent.keyDown(input, { key: 'End' });
    expect(descendant()).toBe(last);
    fireEvent.keyDown(input, { key: 'Home' });
    expect(descendant()).toBe(first);
    fireEvent.keyDown(input, { key: 'ArrowDown', ctrlKey: true });
    fireEvent.keyDown(input, { key: 'ArrowUp', ctrlKey: true });
    expect(descendant()).toBe(first);
    // Actual Ctrl+N and Ctrl+P navigation (kills M36).
    fireEvent.keyDown(input, { key: 'n', ctrlKey: true });
    const betaOption = screen.getByRole('option', { name: /Beta/ });
    expect(descendant()).toBe(betaOption.id);
    fireEvent.keyDown(input, { key: 'p', ctrlKey: true });
    expect(descendant()).toBe(first);
    fireEvent.keyDown(input, { key: 'p', ctrlKey: true });
    expect(descendant()).toBe(last);
    fireEvent.keyDown(input, { key: 'Home' });
    expect(descendant()).toBe(first);

    // Pointer hover must move activeIndex without cmdk overwriting it (M8).
    fireEvent.pointerMove(betaOption);
    await waitFor(() => expect(descendant()).toBe(betaOption.id));
    expect(betaOption.closest('[data-result-key]')?.getAttribute('data-active')).toBe('true');

    fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(transport.callsFor('results.open')).toHaveLength(1));
    expect(transport.callsFor('results.open')[0]).toMatchObject({
      newTab: true,
      target: { tabId: 2 },
    });
  });

  it('does not action Enter during IME composition', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229, isComposing: true });
    fireEvent.compositionEnd(input);
    expect(transport.callsFor('results.open')).toHaveLength(0);
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(transport.callsFor('results.open')).toHaveLength(1));
  });

  it('uses M1a commit rules on Space/Tab, keeps focus inside palette on Tab, and flips chips on click (B3, M8)', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = (await ready()) as HTMLInputElement;

    // Plain terms & malformed tokens stay plain text on Space.
    for (const raw of ['react', 'repo:', 'is:foo']) {
      fireEvent.change(input, { target: { value: raw } });
      const spaceEvt = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
      const dispatchOk = input.dispatchEvent(spaceEvt);
      expect(dispatchOk).toBe(true);
      expect(spaceEvt.defaultPrevented).toBe(false);
    }

    // Space on #al does NOT auto-complete to #alpha.
    fireEvent.change(input, { target: { value: '#al' } });
    await screen.findByRole('button', { name: '#alpha 1' });
    fireEvent.keyDown(input, { key: ' ' });
    expect(input.value).toBe('');
    expect(screen.getByRole('button', { name: 'Flip #al' })).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Backspace' });

    // Tab completes #al -> #alpha and preserves negation -#al -> -#alpha.
    fireEvent.change(input, { target: { value: '-#al' } });
    await screen.findByRole('button', { name: '#alpha 1' });
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(input.value).toBe('');
    expect(screen.getByRole('button', { name: 'Flip -#alpha' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove -#alpha' }));

    fireEvent.change(input, { target: { value: '#al' } });
    await screen.findByRole('button', { name: '#alpha 1' });
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(input.value).toBe('');
    expect(screen.getByRole('button', { name: 'Flip #alpha' })).toBeTruthy();
    await waitFor(() => {
      expect(transport.callsFor('palette.query').at(-1)?.chips).toEqual(['#alpha']);
    });

    // Clicking a chip flips +/− without removing it.
    fireEvent.click(screen.getByRole('button', { name: 'Flip #alpha' }));
    expect(screen.getByRole('button', { name: 'Flip -#alpha' })).toBeTruthy();
    await waitFor(() => {
      expect(transport.callsFor('palette.query').at(-1)?.chips).toEqual(['-#alpha']);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Flip -#alpha' }));
    expect(screen.getByRole('button', { name: 'Flip #alpha' })).toBeTruthy();

    // Tab completes scopes is:pi -> is:pinned and -is:pi -> -is:pinned.
    fireEvent.change(input, { target: { value: '-is:pi' } });
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(screen.getByRole('button', { name: 'Flip -is:pinned' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove -is:pinned' }));

    // Mid-input cursor commit leaves trailing tokens intact.
    fireEvent.change(input, { target: { value: 'is:pi foo' } });
    input.setSelectionRange(5, 5);
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(input.value).toBe('foo');
    expect(screen.getByRole('button', { name: 'Flip is:pinned' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove is:pinned' }));
    fireEvent.change(input, { target: { value: '' } });

    // With nothing to complete, Tab is left alone and moves focus on; Shift+Tab always is.
    for (const val of ['', 'plain ', '#', '-#', '>cmd']) {
      fireEvent.change(input, { target: { value: val } });
      const tabEvt = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      input.dispatchEvent(tabEvt);
      expect(tabEvt.defaultPrevented, `Tab is free on ${JSON.stringify(val)}`).toBe(false);
    }
  });

  it('shows mid-input #tag suggestions at cursor and commits completion on Tab (Minor #1)', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = (await ready()) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '#al foo' } });
    input.setSelectionRange(3, 3);
    fireEvent.select(input);
    await screen.findByRole('button', { name: '#alpha 1' });
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(input.value).toBe('foo');
    expect(screen.getByRole('button', { name: 'Flip #alpha' })).toBeTruthy();
  });

  it('keeps kv chips (repo:, key:) non-flippable while allowing removal (Minor #2)', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = (await ready()) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'repo:tags' } });
    fireEvent.keyDown(input, { key: ' ' });
    expect(screen.queryByRole('button', { name: 'Flip repo:tags' })).toBeNull();
    const label = screen.getByText('repo:tags');
    fireEvent.click(label);
    await waitFor(() => {
      expect(transport.callsFor('palette.query').at(-1)?.chips).toEqual(['repo:tags']);
    });
    fireEvent.change(input, { target: { value: 'key:ENG-142' } });
    fireEvent.keyDown(input, { key: ' ' });
    expect(screen.queryByRole('button', { name: 'Flip key:ENG-142' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Flip key:eng-142' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove repo:tags' }));
    await waitFor(() => {
      expect(transport.callsFor('palette.query').at(-1)?.chips).toEqual(['key:eng-142']);
    });
  });

  it('does not let cmdk swallow Enter on focused chips, bulk buttons, or Retry (Major #1)', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = (await ready()) as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    await screen.findByText('2 selected');

    for (const name of ['Stash 2 open', 'Add tags', 'Copy as Markdown', 'Clear']) {
      const btn = screen.getByRole('button', { name });
      btn.focus();
      const evt = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      btn.dispatchEvent(evt);
      expect(evt.defaultPrevented, `Enter on ${name} must not be prevented`).toBe(false);
    }

    fireEvent.change(input, { target: { value: '#alpha' } });
    fireEvent.keyDown(input, { key: ' ' });
    await ready();
    for (const name of ['Flip #alpha', 'Remove #alpha']) {
      const btn = screen.getByRole('button', { name });
      btn.focus();
      const evt = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      btn.dispatchEvent(evt);
      expect(evt.defaultPrevented, `Enter on ${name} must not be prevented`).toBe(false);
    }

    const errTransport = new FakeTransport();
    errTransport.queryHandler = () => Promise.reject(new Error('offline'));
    const errMount = renderPalette(errTransport);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    retry.focus();
    const retryEvt = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    retry.dispatchEvent(retryEvt);
    expect(retryEvt.defaultPrevented).toBe(false);
    errMount.unmount();
  });

  it('Enter in search jumps instead of adding tags (even on -#work); tag-tab opens Add tags via worker context (B4, M21)', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    fireEvent.change(input, { target: { value: '-#work' } });
    await waitFor(() => expect(input.getAttribute('aria-busy')).toBe('false'));
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(transport.callsFor('results.open')).toHaveLength(1));
    expect(transport.callsFor('tags.tagPage')).toHaveLength(0);

    // Unknown tag filters results down to empty under real rank(), so Enter does nothing and aria-activedescendant is omitted (m13).
    fireEvent.change(input, { target: { value: '#nonexistent' } });
    await screen.findByText(/Nothing matches/);
    expect(input.getAttribute('aria-activedescendant')).toBeNull();
    expect(document.getElementById('tagged-empty-option')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(transport.callsFor('tags.tagPage')).toHaveLength(0);

    // Untrusted ?mode=tag query param without worker-verified mode must NOT open Add tags.
    window.history.replaceState(null, '', '/popover.html?mode=tag');
    const paletteOnlyTransport = new FakeTransport();
    paletteOnlyTransport.popoverContext = {
      mode: 'palette',
      tabId: 1,
      target: {
        key: 'tab:1',
        url: 'https://example.com/1',
        title: 'Alpha',
        tagNames: ['work'],
      },
    };
    const firstMount = renderPalette(paletteOnlyTransport, 'popover');
    await waitFor(() =>
      expect(firstMount.container.querySelector('[aria-busy="false"]')).toBeTruthy()
    );
    expect(screen.queryByRole('dialog', { name: 'Add tags' })).toBeNull();
    firstMount.unmount();

    // Worker-verified mode === 'tag' opens Add tags immediately and creates brandnew tag even under real rank() (B4, M21).
    const tagModeTransport = new FakeTransport();
    tagModeTransport.popoverContext = {
      mode: 'tag',
      tabId: 1,
      target: {
        key: 'tab:1',
        url: 'https://example.com/1',
        title: 'Alpha',
        tagNames: ['work'],
      },
    };
    renderPalette(tagModeTransport, 'popover');
    const tagInput = await screen.findByRole('combobox', { name: 'New tag name' });
    fireEvent.change(tagInput, { target: { value: 'brandnew' } });
    fireEvent.keyDown(tagInput, { key: 'Enter' });
    await waitFor(() => expect(tagModeTransport.callsFor('tags.tagPage')).toHaveLength(1));
    expect(tagModeTransport.callsFor('tags.tagPage')[0]).toMatchObject({
      url: 'https://example.com/1',
      tags: ['work', 'brandnew'],
    });
  });

  it('does not stash on Cmd/Ctrl+Backspace with 0 selection, and stashes selected open tabs when selected (B2)', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = (await ready()) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'hello' } });
    await waitFor(() => expect(input.getAttribute('aria-busy')).toBe('false'));
    const noSelMeta = new KeyboardEvent('keydown', {
      key: 'Backspace',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(noSelMeta);
    expect(noSelMeta.defaultPrevented).toBe(false);
    expect(transport.callsFor('stash.tabs')).toHaveLength(0);

    fireEvent.change(input, { target: { value: '' } });
    await waitFor(() => expect(input.getAttribute('aria-busy')).toBe('false'));
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    await screen.findByText('2 selected');
    const withSelMeta = new KeyboardEvent('keydown', {
      key: 'Backspace',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(withSelMeta);
    expect(withSelMeta.defaultPrevented).toBe(true);
    await waitFor(() => expect(transport.callsFor('stash.tabs')).toEqual([{ tabIds: [1, 2] }]));
  });

  it('extends selection additively across multiple Shift+ArrowDown steps and prunes disappeared rows while keeping visible ones (M8, M20)', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    await screen.findByText('3 selected');
    for (const title of [/Alpha/, /Beta/, /Saved page/]) {
      expect(screen.getByRole('option', { name: title }).getAttribute('aria-selected')).toBe(
        'true'
      );
    }

    // Typing "#work" hides Beta and Saved page while Alpha stays visible and selected (M20).
    fireEvent.change(input, { target: { value: '#work' } });
    await screen.findByText('1 selected');
    expect(screen.getByRole('option', { name: /Alpha/ }).getAttribute('aria-selected')).toBe(
      'true'
    );

    // Escape clears active selection FIRST before clearing text or closing (M19).
    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText('1 selected')).toBeNull());
    expect((input as HTMLInputElement).value).toBe('#work');
  });

  it('replays Shift+ArrowDown pressed while a query is in flight, instead of dropping it', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    const base = transport.queryHandler;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    transport.queryHandler = async (args) => {
      await gate;
      return base ? base(args) : transport.query(args);
    };
    fireEvent.change(input, { target: { value: 'a' } });
    // The query for "a" is gated: the palette is not current, so these keys used to be eaten.
    await waitFor(() => expect(input.getAttribute('aria-busy')).toBe('true'));
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    expect(screen.queryByRole('toolbar')).toBeNull();
    release();
    await screen.findByText(/3 selected|2 selected/);
  });

  it('drops keys pressed during a query when the user types before the results land', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    transport.queryHandler = async (args) => {
      await gate;
      return transport.query(args);
    };
    fireEvent.change(input, { target: { value: 'a' } });
    await waitFor(() => expect(input.getAttribute('aria-busy')).toBe('true'));
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    fireEvent.change(input, { target: { value: 'al' } });
    release();
    await waitFor(() => expect(input.getAttribute('aria-busy')).toBe('false'));
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('bulk-stashes only selected open tabs, never archive ids', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    await screen.findByText('3 selected');
    const stash = screen.getByRole('button', { name: 'Stash 2 open' });
    expect((stash as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(stash);
    await waitFor(() => expect(transport.callsFor('stash.tabs')).toEqual([{ tabIds: [1, 2] }]));
  });

  it('the bulk bar says when stashing takes split partners along', async () => {
    const transport = new FakeTransport();
    transport.openTabs = transport.openTabs.map((t, i) => (i === 0 ? { ...t, split: true } : t));
    renderPalette(transport);
    const input = await ready();
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    await screen.findByText('2 selected');
    expect(screen.getByRole('button', { name: 'Stash 2 open + split partners' })).toBeTruthy();
  });

  it('Suspend in the bulk bar suspends only the selected open tabs and shows the toast text', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    await screen.findByText('3 selected');
    fireEvent.click(screen.getByRole('button', { name: 'Suspend' }));
    await waitFor(() => expect(transport.callsFor('tabs.suspend')).toEqual([{ tabIds: [1, 2] }]));
    await screen.findByText('Suspended 2 tabs');
  });

  it('Suspend in the actions panel suspends the active open tab', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^Suspend/ }));
    await waitFor(() => expect(transport.callsFor('tabs.suspend')).toHaveLength(1));
  });

  it('shows up to 5 Suggested chips in the tag editor while empty, and one click adds the tag', async () => {
    const transport = new FakeTransport();
    transport.siteSuggestions = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => ({
      name,
      color: 'blue' as const,
      count: 2,
      scope: 'host' as const,
    }));
    renderPalette(transport);
    const input = await ready();
    fireEvent.keyDown(input, { key: 'e', metaKey: true });
    const group = await screen.findByRole('group', { name: 'Suggested tags' });
    expect(group.querySelectorAll('button')).toHaveLength(5);
    const tagInput = await screen.findByRole('combobox', { name: 'New tag name' });
    fireEvent.change(tagInput, { target: { value: 'x' } });
    expect(screen.queryByRole('group', { name: 'Suggested tags' })).toBeNull();
    fireEvent.change(tagInput, { target: { value: '' } });
    fireEvent.click(await screen.findByRole('button', { name: '#c' }));
    await waitFor(() => expect(transport.callsFor('tags.tagPage')).toHaveLength(1));
    expect(transport.callsFor('tags.tagPage')[0]?.tags).toContain('c');
  });

  it('shows no Suggested chips when the worker returns none (setting off)', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    fireEvent.keyDown(input, { key: 'e', metaKey: true });
    await screen.findByRole('combobox', { name: 'New tag name' });
    await waitFor(() => expect(transport.callsFor('tags.suggestForPage')).toHaveLength(1));
    expect(screen.queryByRole('group', { name: 'Suggested tags' })).toBeNull();
  });

  it('selects only an archive safely and disables stash instead of inventing a tab id', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    await ready();
    const saved = screen.getByRole('option', { name: /Saved page/ });
    fireEvent.click(saved, { metaKey: true });
    await screen.findByText('1 selected');
    const stash = screen.getByRole('button', { name: /Stash open/ });
    expect((stash as HTMLButtonElement).disabled).toBe(true);
    expect(transport.callsFor('stash.tabs')).toHaveLength(0);
  });

  it('opens Cmd/Ctrl+E tag editor with suggestions and restores input focus on submit and close (M8, M22)', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    fireEvent.keyDown(input, { key: 'e', metaKey: true });
    const tagInput = await screen.findByRole('combobox', { name: 'New tag name' });
    expect(document.activeElement).toBe(tagInput);
    fireEvent.change(tagInput, { target: { value: 'al' } });
    await screen.findByRole('option', { name: /#alpha/ });
    fireEvent.keyDown(tagInput, { key: 'ArrowDown' });
    fireEvent.keyDown(tagInput, { key: 'Enter' });
    await waitFor(() => expect(transport.callsFor('tags.tagPage')).toHaveLength(1));
    expect(transport.callsFor('tags.tagPage')[0]).toMatchObject({
      url: 'https://example.com/1',
      tags: ['work', 'alpha'],
    });
    await waitFor(() => expect(document.activeElement).toBe(input));
    await ready();

    fireEvent.keyDown(input, { key: 'e', ctrlKey: true });
    const tagInput2 = await screen.findByRole('combobox', { name: 'New tag name' });
    fireEvent.keyDown(tagInput2, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add tags' })).toBeNull());
    expect(document.activeElement).toBe(input);
  });

  it('handles non-HTTP targets, mixed batches, per-page failures, visible errors, #  prefix, button parity, navigation, IME, and inert background in TagEditor (Major #2, M38-M40)', async () => {
    // 1. Non-HTTP-only target refuses to open TagEditor and shows honest status.
    const nonHttpTransport = new FakeTransport();
    nonHttpTransport.openTabs = [
      { id: 10, windowId: 1, index: 0, url: 'chrome://settings', title: 'Settings' },
      { id: 2, windowId: 1, index: 1, url: 'https://example.com/2', title: 'Beta' },
    ];
    nonHttpTransport.pages = [];
    nonHttpTransport.tags = [];
    const nonHttpMount = renderPalette(nonHttpTransport);
    const input1 = await ready();
    fireEvent.keyDown(input1, { key: 'e', metaKey: true });
    expect(screen.queryByRole('dialog', { name: 'Add tags' })).toBeNull();
    await screen.findByText('Only http(s) pages can be tagged.');

    // 2. Mixed batch skips non-HTTP tab, reports skipped count, and guards underlying palette with inert/aria-hidden.
    fireEvent.keyDown(input1, { key: 'ArrowDown', shiftKey: true });
    await screen.findByText('2 selected');
    fireEvent.keyDown(input1, { key: 'e', metaKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Add tags' });
    expect(dialog.textContent).toContain('1 page (1 non-http(s) skipped)');
    const paletteBody = nonHttpMount.container.querySelector('.tagged-palette-body') as HTMLElement;
    expect(paletteBody.getAttribute('aria-hidden')).toBe('true');
    expect(paletteBody.hasAttribute('inert')).toBe(true);
    fireEvent.change(input1, { target: { value: 'changed-while-inert' } });
    expect(screen.getByRole('dialog', { name: 'Add tags' })).toBeTruthy();

    // Empty submission with 0 existing tags shows visible error inside TagEditor; typing clears it.
    const addBtn = screen.getByRole('button', { name: 'Add tags' });
    fireEvent.click(addBtn);
    const emptyErr = await screen.findByRole('alert');
    expect(dialog.contains(emptyErr)).toBe(true);
    expect(emptyErr.textContent).toBe('Type a tag name first.');

    const tagInput1 = screen.getByRole('combobox', { name: 'New tag name' });
    fireEvent.change(tagInput1, { target: { value: 'alpha' } });
    expect(screen.queryByRole('alert')).toBeNull();

    // IME Enter is ignored (M39).
    fireEvent.keyDown(tagInput1, { key: 'Enter', keyCode: 229, isComposing: true });
    expect(nonHttpTransport.callsFor('tags.tagPage')).toHaveLength(0);

    // Clicking "Add tags" button submits ONLY the HTTP tab and reports skipped count (M40).
    fireEvent.click(addBtn);
    await waitFor(() => expect(nonHttpTransport.callsFor('tags.tagPage')).toHaveLength(1));
    expect(nonHttpTransport.callsFor('tags.tagPage')).toEqual([
      { url: 'https://example.com/2', title: 'Beta', tags: ['alpha'] },
    ]);
    await screen.findByText('Added #alpha to 1 page (skipped 1 non-http(s))');
    nonHttpMount.unmount();

    // 3. Leading whitespace after '#' matches suggestions, Arrow/Ctrl-N/P cycles options (M38),
    // and "Add tags" button matches Enter on the active option.
    const transport = new FakeTransport();
    const m3 = renderPalette(transport);
    const input2 = await ready();
    fireEvent.keyDown(input2, { key: 'e', metaKey: true });
    const tagInput2 = await screen.findByRole('combobox', { name: 'New tag name' });
    fireEvent.change(tagInput2, { target: { value: '#  al' } });
    const alphaOpt = await screen.findByRole('option', { name: /#alpha/ });
    const createOpt = screen.getByRole('option', { name: /Create #al/ });
    // What was typed is the default; the longer tag is one arrow away.
    expect(createOpt.getAttribute('data-active')).toBe('true');
    fireEvent.keyDown(tagInput2, { key: 'ArrowDown' });

    // Cycle down/up with Arrow and Ctrl+N / Ctrl+P (M38).
    fireEvent.keyDown(tagInput2, { key: 'ArrowDown' });
    expect(createOpt.getAttribute('data-active')).toBe('true');
    fireEvent.keyDown(tagInput2, { key: 'ArrowUp' });
    expect(alphaOpt.getAttribute('data-active')).toBe('true');
    fireEvent.keyDown(tagInput2, { key: 'n', ctrlKey: true });
    expect(createOpt.getAttribute('data-active')).toBe('true');
    fireEvent.keyDown(tagInput2, { key: 'p', ctrlKey: true });
    expect(alphaOpt.getAttribute('data-active')).toBe('true');

    // Clicking "Add tags" while #alpha is active sends 'alpha', NOT 'al'.
    fireEvent.click(screen.getByRole('button', { name: 'Add tags' }));
    await waitFor(() => expect(transport.callsFor('tags.tagPage')).toHaveLength(1));
    expect(transport.callsFor('tags.tagPage')[0]?.tags).toEqual(['work', 'alpha']);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add tags' })).toBeNull());
    m3.unmount();

    // 4. Per-page failure in a multi-HTTP batch still tags remaining pages and keeps error visible inside dialog.
    const partialTransport = new FakeTransport();
    const origSend = partialTransport.send.bind(partialTransport);
    partialTransport.send = (async (op, args) => {
      if (op === 'tags.tagPage' && (args as { url: string }).url === 'https://example.com/1') {
        partialTransport.calls.push({ op, args });
        throw new Error('Tagged message tags.tagPage failed: bad-request');
      }
      return origSend(op, args);
    }) as FakeTransport['send'];
    const m4 = renderPalette(partialTransport);
    const input3 = await ready();
    // Single-page failure keeps TagEditor open with error alert (succeeded === 0).
    fireEvent.keyDown(input3, { key: 'e', metaKey: true });
    const singleFailInput = await screen.findByRole('combobox', { name: 'New tag name' });
    fireEvent.change(singleFailInput, { target: { value: 'onlyfail' } });
    fireEvent.keyDown(singleFailInput, { key: 'Enter' });
    const singleAlert = await screen.findByRole('alert');
    expect(screen.getByRole('dialog', { name: 'Add tags' }).contains(singleAlert)).toBe(true);
    expect(singleAlert.textContent).toContain('bad-request');
    fireEvent.keyDown(singleFailInput, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add tags' })).toBeNull());

    fireEvent.keyDown(input3, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(input3, { key: 'e', metaKey: true });
    const tagInput3 = await screen.findByRole('combobox', { name: 'New tag name' });
    fireEvent.change(tagInput3, { target: { value: 'batch' } });
    fireEvent.keyDown(tagInput3, { key: 'Enter' });
    await waitFor(() => expect(partialTransport.callsFor('tags.tagPage')).toHaveLength(2));
    const dialog3 = screen.getByRole('dialog', { name: 'Add tags' });
    const partialAlert = await screen.findByRole('alert');
    expect(dialog3.contains(partialAlert)).toBe(true);
    expect(partialAlert.textContent).toBe('Added #batch to 1 page (1 failed)');
    // Closing and reopening clears the previous alert.
    fireEvent.keyDown(tagInput3, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add tags' })).toBeNull());
    await ready();
    fireEvent.keyDown(input3, { key: 'e', metaKey: true });
    await screen.findByRole('dialog', { name: 'Add tags' });
    expect(screen.queryByRole('alert')).toBeNull();
    m4.unmount();
  });

  it('"Add to Reading" sends the tab, and closes only for "and close"', async () => {
    const transport = new FakeTransport();
    renderPalette(transport, 'full-tab');
    const input = await ready();
    for (const [ups, close] of [
      [1, false],
      [0, true],
    ] as const) {
      fireEvent.keyDown(input, { key: 'k', metaKey: true });
      await screen.findByRole('menu');
      // From the top, up wraps to the end: "and close", then "Add to Reading".
      for (let i = 0; i <= ups; i += 1) fireEvent.keyDown(input, { key: 'ArrowUp' });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() =>
        expect(transport.callsFor('reading.add').at(-1)).toMatchObject({ keys: [], close })
      );
    }
  });

  it('opens actions panel, blocks input mutation while open, copies URL (M23), and skips workspace rows (M8)', async () => {
    const transport = new FakeTransport();
    const writeText = vi.fn().mockResolvedValue(undefined);
    renderPalette(transport, 'full-tab', false, { writeText });
    const input = (await ready()) as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    await screen.findByRole('menu');
    expect(input.getAttribute('aria-activedescendant')).toBe('tagged-action-open');

    // Printable character while actions menu is open must be blocked from mutating search input.
    const charEvt = new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true });
    input.dispatchEvent(charEvt);
    expect(charEvt.defaultPrevented).toBe(true);
    expect(input.value).toBe('');

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.getAttribute('aria-activedescendant')).toBe('tagged-action-reading-close');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.getAttribute('aria-activedescendant')).toBe('tagged-action-reading');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.getAttribute('aria-activedescendant')).toBe('tagged-action-snooze');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.getAttribute('aria-activedescendant')).toBe('tagged-action-suspend');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.getAttribute('aria-activedescendant')).toBe('tagged-action-stash');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.getAttribute('aria-activedescendant')).toBe('tagged-action-copy-markdown');
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('[Alpha](https://example.com/1)'));
    await screen.findByText('Copied Markdown link');

    // Copy URL from actions panel still works.
    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    await screen.findByRole('menu');
    for (let i = 0; i < 7; i += 1) fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.getAttribute('aria-activedescendant')).toBe('tagged-action-copy');
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://example.com/1'));
    await screen.findByText('URL copied');

    // Multi-selected Copy as Markdown via bulk bar formats a bullet list and handles clipboard failures honestly.
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    await screen.findByText('2 selected');
    fireEvent.click(screen.getByRole('button', { name: 'Copy as Markdown' }));
    await waitFor(() =>
      expect(writeText).toHaveBeenLastCalledWith(
        '- [Alpha](https://example.com/1)\n- [Beta](https://example.com/2)'
      )
    );
    await screen.findByText('Copied 2 Markdown links');

    writeText.mockRejectedValueOnce(new Error('Clipboard denied'));
    fireEvent.click(screen.getByRole('button', { name: 'Copy as Markdown' }));
    await screen.findByText('Clipboard denied');
    expect(screen.queryByText('Copied 2 Markdown links')).toBeNull();

    // Workspace row must NOT open an empty actions panel on Cmd/Ctrl+K.
    const wsTransport = new FakeTransport();
    wsTransport.workspaces = [{ id: 'ws1', name: 'auth-rewrite', tags: ['work'] }];
    renderPalette(wsTransport);
    const wsInputs = screen.getAllByRole('combobox');
    const wsInput = wsInputs.at(-1) as HTMLInputElement;
    await waitFor(() => expect(wsInput.getAttribute('aria-busy')).toBe('false'));
    fireEvent.change(wsInput, { target: { value: '@auth' } });
    await screen.findByRole('option', { name: /auth-rewrite/ });
    fireEvent.keyDown(wsInput, { key: 'k', metaKey: true });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  const UUID = '00000000-0000-4000-8000-000000000001';
  const workspacePalette = async (
    replies: MessageMap['workspaces.open']['result'][],
    input = '@auth',
    surface: PaletteSurface = 'full-tab'
  ) => {
    const transport = new FakeTransport();
    transport.workspaces = [{ id: 'ws1', name: 'auth', tags: ['work'] }];
    const real = transport.send.bind(transport);
    const opens: unknown[] = [];
    transport.send = (async (op: MessageOp, args: never) => {
      if (op === 'commands.list') {
        const commands = buildCommandCatalog({
          stashedGroups: [],
          workspaces: [{ id: UUID, name: 'auth', color: 'blue' }],
        } as never);
        return { commands: filterCommands(commands, (args as { filter: string }).filter) };
      }
      if (op !== 'workspaces.open') return real(op, args);
      opens.push(args);
      return replies.shift();
    }) as typeof transport.send;
    renderPalette(transport, surface);
    const box = await ready();
    fireEvent.change(box, { target: { value: input } });
    await screen.findByRole('option', { name: /auth/ });
    await waitFor(() => expect(box.getAttribute('aria-busy')).toBe('false'));
    return { box, opens };
  };

  it('a workspace over the limit needs a second Enter; Cmd+Enter asks for a new window', async () => {
    const { box, opens } = await workspacePalette([
      { status: 'confirm', summary: 'Open 30 tabs for @auth?', token: 'tok' },
      { status: 'opened', summary: 'Opened @auth', opened: 30, elsewhere: [] },
    ]);
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true });
    await screen.findByText('Open 30 tabs for @auth?');
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true });
    await screen.findByText('Opened @auth');
    expect(opens).toEqual([
      { id: 'ws1', where: 'window' },
      { id: 'ws1', where: 'window', confirm: 'tok' },
    ]);
  });

  it('shows where open pages are, and adds new matches only when asked', async () => {
    const { box, opens } = await workspacePalette([
      {
        status: 'jumped',
        summary: 'Jumped to the @auth group',
        elsewhere: [{ tabId: 9, title: 'Docs', place: 'A' }],
        more: 3,
      },
      { status: 'opened', summary: 'Added', opened: 3, elsewhere: [] },
    ]);
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByRole('button', { name: /Docs: open in A → jump/ });
    expect(opens).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Add them (3)' }));
    await screen.findByText('Added');
    expect(opens[1]).toEqual({ id: 'ws1', add: true });
  });

  const report = {
    status: 'jumped' as const,
    summary: 'Jumped to the @auth group',
    elsewhere: [{ tabId: 9, title: 'Docs', place: 'A' }],
    more: 0,
  };

  it('the popup stays open while there is something to report', async () => {
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    const { box } = await workspacePalette([report], '@auth', 'popup');
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByRole('button', { name: /Docs: open in A/ });
    expect(closeSpy).not.toHaveBeenCalled();
    closeSpy.mockRestore();
  });

  it('a > command opens a workspace through the workspace path, with its rows', async () => {
    const { box, opens } = await workspacePalette([report], '>auth');
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByRole('button', { name: /Docs: open in A/ });
    expect(opens).toEqual([{ id: UUID }]);
  });

  it('resets Favicon error state when favIconUrl changes (m13)', async () => {
    const transport = new FakeTransport();
    transport.openTabs = [
      {
        id: 1,
        windowId: 1,
        index: 0,
        url: 'https://example.com/1',
        title: 'FavTest',
        favIconUrl: 'https://example.com/bad.ico',
      },
    ];
    const { container } = renderPalette(transport);
    await ready();
    const img1 = container.querySelector('img.tagged-favicon') as HTMLImageElement;
    expect(img1.getAttribute('src')).toBe('https://example.com/bad.ico');
    fireEvent.error(img1);
    expect(container.querySelector('.tagged-favicon-fallback')).toBeTruthy();

    transport.openTabs = [
      {
        id: 1,
        windowId: 1,
        index: 0,
        url: 'https://example.com/1',
        title: 'FavTest',
        favIconUrl: 'https://example.com/good.ico',
      },
    ];
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'FavTest' } });
    await waitFor(() => {
      const img2 = container.querySelector('img.tagged-favicon');
      expect(img2?.getAttribute('src')).toBe('https://example.com/good.ico');
    });
  });

  it.each([
    ['!danger', 'No matching dev items'],
    ['@work', 'No matching workspaces. Create one in the Workspaces view.'],
  ])('keeps unavailable mode %s honest', async (value, message) => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    fireEvent.change(input, { target: { value } });
    await screen.findByText(message);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(transport.callsFor('results.open')).toHaveLength(0);
    expect(transport.callsFor('stash.tabs')).toHaveLength(0);
    expect(transport.callsFor('dev.run')).toHaveLength(0);
  });

  it('lists, filters, navigates, and executes commands in > mode with clipboard and surface close handling', async () => {
    const groupUuid = '123e4567-e89b-12d3-a456-426614174000';
    const transport = new FakeTransport();
    transport.stashedGroups = [
      {
        id: groupUuid,
        title: 'Auth work',
        color: 'purple' satisfies TagColor,
        pageKeys: ['https://example.com/1'],
        stashedAt: 100,
      },
    ];
    const writeText = vi.fn().mockResolvedValue(undefined);
    renderPalette(transport, 'popover', false, { writeText });
    const input = (await ready()) as HTMLInputElement;

    fireEvent.change(input, { target: { value: '>' } });
    await screen.findByRole('option', { name: /Stash current tab/ });
    const restoreOpt = screen.getByRole('option', { name: /Restore stashed group: Auth work/ });
    expect(restoreOpt.querySelector('.tg-purple')).toBeTruthy();

    // Cmd/Ctrl+K and Cmd/Ctrl+E do not open result panels while in command mode.
    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.keyDown(input, { key: 'e', metaKey: true });
    expect(screen.queryByRole('dialog', { name: 'Add tags' })).toBeNull();

    // Filter down to empty -> honest empty state.
    fireEvent.change(input, { target: { value: '>nonexistent-cmd' } });
    await screen.findByText('No matching commands');

    // Filter to copy commands, navigate with keyboard, run Copy as Markdown.
    fireEvent.change(input, { target: { value: '>copy' } });
    const copyUrlOpt = await screen.findByRole('option', { name: /Copy URL/ });
    const copyMdOpt = screen.getByRole('option', { name: /Copy as Markdown link/ });
    expect(input.getAttribute('aria-activedescendant')).toBe(copyUrlOpt.id);

    fireEvent.keyDown(input, { key: 'n', ctrlKey: true });
    expect(input.getAttribute('aria-activedescendant')).toBe(copyMdOpt.id);
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('[Alpha](https://example.com/1)'));
    await screen.findByText('Copied Markdown link');
    expect(transport.callsFor('popover.close')).toHaveLength(0);

    // Clipboard failure shows error and does NOT report success.
    writeText.mockRejectedValueOnce(new Error('Clipboard unavailable'));
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByText('Clipboard unavailable');
    expect(screen.queryByText('Copied Markdown link')).toBeNull();

    // Restore group closes popover on closeSurface: true.
    fireEvent.change(input, { target: { value: '>restore' } });
    await screen.findByRole('option', { name: /Restore stashed group: Auth work/ });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(transport.callsFor('popover.close')).toEqual([{}]));

    // Layered Esc clears >filter text before closing surface.
    fireEvent.change(input, { target: { value: '>stash' } });
    await screen.findByRole('option', { name: /Stash current tab/ });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('');
    expect(transport.callsFor('popover.close')).toHaveLength(1);

    // Popup closes via window.close() when closeSurface is true.
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    const popupTransport = new FakeTransport();
    renderPalette(popupTransport, 'popup');
    const popInput = screen.getAllByRole('combobox').at(-1) as HTMLInputElement;
    await waitFor(() => expect(popInput.getAttribute('aria-busy')).toBe('false'));
    fireEvent.change(popInput, { target: { value: '>previous' } });
    await screen.findByRole('option', { name: /Previous tab/ });
    fireEvent.keyDown(popInput, { key: 'Enter' });
    await waitFor(() => expect(closeSpy).toHaveBeenCalledTimes(1));
    closeSpy.mockRestore();
  });

  it('does not bind Cmd/Ctrl+T to tag editing (only Cmd/Ctrl+E)', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    fireEvent.keyDown(input, { key: 't', metaKey: true });
    fireEvent.keyDown(input, { key: 't', ctrlKey: true });
    expect(screen.queryByRole('dialog', { name: 'Add tags' })).toBeNull();
    fireEvent.keyDown(input, { key: 'e', ctrlKey: true });
    await screen.findByRole('dialog', { name: 'Add tags' });
  });

  it('closes a popover through the authorized runtime operation', async () => {
    const transport = new FakeTransport();
    renderPalette(transport, 'popover');
    const input = await ready();
    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(transport.callsFor('popover.close')).toEqual([{}]));
  });

  it('clears text and chips before Escape closes', async () => {
    const transport = new FakeTransport();
    renderPalette(transport, 'popup');
    const input = await ready();
    fireEvent.change(input, { target: { value: '-draft' } });
    fireEvent.keyDown(input, { key: ' ' });
    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText('-draft')).toBeNull());
    expect(transport.callsFor('popover.close')).toHaveLength(0);
  });

  it('prevents focus steal on > row clicks, restores focus after command, handles Home/End and Cmd+K/E preventDefault, hides chips, and avoids trailing-space flicker (Major #3, Minor #2, kills M26, M27)', async () => {
    const transport = new FakeTransport();
    const writeText = vi.fn().mockResolvedValue(undefined);
    renderPalette(transport, 'full-tab', false, { writeText });
    const input = (await ready()) as HTMLInputElement;

    // Commit #work chip, then enter > mode: committed chip must stay hidden in > mode.
    input.focus();
    fireEvent.change(input, { target: { value: '#work' } });
    fireEvent.keyDown(input, { key: ' ' });
    await screen.findByRole('button', { name: 'Flip #work' });

    fireEvent.change(input, { target: { value: '>' } });
    const firstCmd = await screen.findByRole('option', { name: /Stash current tab/ });
    const lastCmd = screen.getByRole('option', { name: /Open Workspaces/ });
    expect(screen.queryByRole('button', { name: 'Flip #work' })).toBeNull();

    // Kill M27: End / Home navigate to last and first command options.
    fireEvent.keyDown(input, { key: 'End' });
    expect(input.getAttribute('aria-activedescendant')).toBe(lastCmd.id);
    fireEvent.keyDown(input, { key: 'Home' });
    expect(input.getAttribute('aria-activedescendant')).toBe(firstCmd.id);

    // Kill M26: Cmd+K and Ctrl+E must be defaultPrevented in > mode.
    const cmdK = new KeyboardEvent('keydown', {
      key: 'k',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    const ctrlE = new KeyboardEvent('keydown', {
      key: 'e',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(cmdK);
    input.dispatchEvent(ctrlE);
    expect(cmdK.defaultPrevented).toBe(true);
    expect(ctrlE.defaultPrevented).toBe(true);

    // Minor #2: trailing spaces in > mode do not flicker aria-busy or trigger duplicate commands.list RPCs.
    fireEvent.change(input, { target: { value: '>copy' } });
    const copyUrlOpt = await screen.findByRole('option', { name: /Copy URL/ });
    const copyMdOpt = screen.getByRole('option', { name: /Copy as Markdown link/ });
    const listCountAtCopy = transport.callsFor('commands.list').length;
    fireEvent.change(input, { target: { value: '>copy ' } });
    fireEvent.change(input, { target: { value: '>copy  ' } });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(transport.callsFor('commands.list')).toHaveLength(listCountAtCopy);
    expect(input.getAttribute('aria-busy')).toBe('false');

    // Major #3: mouseDown on command option prevents focus steal, and click restores input focus.
    const mdEvent = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    copyUrlOpt.dispatchEvent(mdEvent);
    expect(mdEvent.defaultPrevented).toBe(true);

    // Even if focus wandered before click, runCommand restores focus to the combobox input.
    input.blur();
    fireEvent.click(copyUrlOpt);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://example.com/1'));
    await screen.findByText('Copied URL');
    expect(document.activeElement).toBe(input);

    // ArrowDown updates aria-activedescendant and Escape clears > text cleanly, revealing the saved #work chip again.
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-activedescendant')).toBe(copyMdOpt.id);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('');
    await screen.findByRole('button', { name: 'Flip #work' });
  });

  it('counts only copyable non-workspace items in Copy N as Markdown label (Minor #2)', async () => {
    const transport = new FakeTransport();
    transport.openTabs = transport.openTabs.slice(0, 1);
    transport.pages = [];
    transport.workspaces = [{ id: 'ws1', name: 'Mixed', tags: ['work'] }];
    const writeText = vi.fn().mockResolvedValue(undefined);
    renderPalette(transport, 'full-tab', false, { writeText });
    const input = await ready();

    await screen.findByRole('option', { name: /Mixed/ });
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    await screen.findByText('2 selected');
    fireEvent.keyDown(input, { key: 'ArrowUp' });

    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    await screen.findByRole('menu');
    expect(screen.getByRole('menuitemradio', { name: 'Copy as Markdown' })).toBeTruthy();
    expect(screen.queryByRole('menuitemradio', { name: /Copy 2 as Markdown/ })).toBeNull();

    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Copy as Markdown' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('[Alpha](https://example.com/1)'));
    await screen.findByText('Copied Markdown link');
  });

  it('omits Copy as Markdown from the actions menu when only workspaces are selected (M1c follow-up)', () => {
    const tab = {
      kind: 'tab',
      key: 't1',
      tab: { id: 1, windowId: 1, index: 0, active: true, pinned: false, url: 'https://e.com/1' },
    };
    const ws = { kind: 'workspace', key: 'w1', workspace: { id: 'w', name: 'Mixed', tags: [] } };
    const results = [tab, ws] as unknown as Parameters<typeof buildActions>[1];
    const ids = (selected: string[]) =>
      buildActions(results[0], results, new Set(selected)).map((a) => a.id);
    expect(ids(['w1'])).not.toContain('copy-markdown');
    expect(ids(['w1'])).toContain('copy');
    expect(ids([])).toContain('copy-markdown');
    expect(ids(['t1', 'w1'])).toContain('copy-markdown');
  });

  it('says before stashing that one half of a split takes its partner along', () => {
    const half = { kind: 'tab', key: 't1', tab: { id: 1, url: 'https://a.example', split: true } };
    const plain = { kind: 'tab', key: 't2', tab: { id: 2, url: 'https://b.example' } };
    const results = [half, plain] as unknown as Parameters<typeof buildActions>[1];
    const label = (active: number, selected: string[] = []) =>
      buildActions(results[active], results, new Set(selected)).find((a) => a.id === 'stash')
        ?.label;
    expect(label(0)).toBe('Stash tab and its split partner');
    expect(label(1)).toBe('Stash tab');
    expect(label(1, ['t1', 't2'])).toBe('Stash 2 selected open tabs and their split partners');
  });

  it('says "Add to Reading and close" leaves a split partner open', () => {
    const half = { kind: 'tab', key: 't1', tab: { id: 1, url: 'https://a.example', split: true } };
    const plain = { kind: 'tab', key: 't2', tab: { id: 2, url: 'https://b.example' } };
    const results = [half, plain] as unknown as Parameters<typeof buildActions>[1];
    const label = (active: number, selected: string[] = []) =>
      buildActions(results[active], results, new Set(selected)).find(
        (a) => a.id === 'reading-close'
      )?.label;
    expect(label(0)).toBe('Add to Reading and close (this pane only)');
    expect(label(1)).toBe('Add to Reading and close');
    expect(label(1, ['t1', 't2'])).toBe('Add to Reading and close (split partners stay open)');
    expect(label(0, ['t1'])).toBe('Add to Reading and close (this pane only)');
    const other = { ...half, key: 't3', tab: { ...half.tab, id: 3 } };
    const both = [half, other] as unknown as Parameters<typeof buildActions>[1];
    expect(
      buildActions(both[0], both, new Set(['t1', 't3'])).find((a) => a.id === 'reading-close')
        ?.label
    ).toBe('Add to Reading and close (selected panes only)');
  });

  it('defaultClipboard falls back to execCommand copy and restores focus cleanly (Blocker #1)', async () => {
    const originalClipboard = navigator.clipboard;
    const originalExecCommand = document.execCommand;
    const prevBtn = document.createElement('button');
    document.body.append(prevBtn);
    prevBtn.focus();

    try {
      // 1. Primary navigator.clipboard.writeText succeeds when allowed.
      const primaryOk = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: primaryOk },
      });
      await defaultClipboard.writeText('primary');
      expect(primaryOk).toHaveBeenCalledWith('primary');

      // 2. Falls back to execCommand('copy') when writeText rejects, cleaning up temporary textarea & restoring focus.
      const execSpy = vi.fn(() => true);
      document.execCommand = execSpy;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: vi.fn().mockRejectedValue(new DOMException('blocked', 'NotAllowedError')),
        },
      });
      await defaultClipboard.writeText('fallback-rejected');
      expect(execSpy).toHaveBeenCalledWith('copy');
      expect(document.querySelectorAll('textarea')).toHaveLength(0);
      expect(document.activeElement).toBe(prevBtn);

      // 3. Falls back when navigator.clipboard is undefined.
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      await defaultClipboard.writeText('fallback-missing');
      expect(execSpy).toHaveBeenCalledTimes(2);
      expect(document.querySelectorAll('textarea')).toHaveLength(0);

      // 4. Throws when both primary and fallback fail, still cleaning up textarea.
      document.execCommand = vi.fn(() => false);
      await expect(defaultClipboard.writeText('fail-both')).rejects.toThrow(
        'Clipboard access is unavailable'
      );
      expect(document.querySelectorAll('textarea')).toHaveLength(0);
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: originalClipboard,
      });
      document.execCommand = originalExecCommand;
      prevBtn.remove();
    }
  });

  describe('bulk commands: confirmation and Undo (M2-3)', () => {
    const closeRight = async (transport: FakeTransport) => {
      renderPalette(transport, 'popover');
      const input = (await ready()) as HTMLInputElement;
      fireEvent.change(input, { target: { value: '>close tabs to the right' } });
      await screen.findByRole('option', { name: /Close tabs to the right/ });
      return input;
    };
    const runs = (t: FakeTransport) => t.calls.filter((c) => c.op === 'commands.run');

    it('Enter shows the prompt, a second Enter confirms with the token, and the toast offers Undo', async () => {
      const transport = new FakeTransport();
      transport.hostTab = { site: 'github.com' };
      transport.commandRunHandler = (req) =>
        req.confirm === 'tok-1'
          ? { summary: 'Closed 23 tabs', undo: { id: 'u-1' } }
          : {
              summary: 'Close 23 tabs? Enter to confirm',
              confirm: { token: 'tok-1', prompt: 'Close 23 tabs? Enter to confirm' },
            };
      const input = await closeRight(transport);
      fireEvent.keyDown(input, { key: 'Enter' });
      await screen.findByText('Close 23 tabs? Enter to confirm');
      expect(runs(transport)).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();

      fireEvent.keyDown(input, { key: 'Enter' });
      await screen.findByText(/Closed 23 tabs/);
      expect(runs(transport)[1]?.args).toEqual({ id: 'close-right', confirm: 'tok-1' });

      fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      await screen.findByText(/Restored 12 tabs/);
      expect(transport.calls.filter((c) => c.op === 'tabs.bulkUndo')).toEqual([
        { op: 'tabs.bulkUndo', args: { id: 'u-1' } },
      ]);
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    });

    it('Escape cancels the prompt: nothing more is sent and the typed command stays', async () => {
      const transport = new FakeTransport();
      transport.hostTab = { site: 'github.com' };
      transport.commandRunHandler = () => ({
        summary: 'Close 23 tabs? Enter to confirm',
        confirm: { token: 'tok-1', prompt: 'Close 23 tabs? Enter to confirm' },
      });
      const input = await closeRight(transport);
      fireEvent.keyDown(input, { key: 'Enter' });
      await screen.findByText('Close 23 tabs? Enter to confirm');
      fireEvent.keyDown(input, { key: 'Escape' });
      await screen.findByText(/Cancelled/);
      expect(input.value).toBe('>close tabs to the right');
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => expect(runs(transport)).toHaveLength(2));
      // The next Enter starts over without the old token.
      expect(runs(transport)[1]?.args).toEqual({ id: 'close-right' });
    });

    it('editing the text withdraws the prompt, so a later Enter does not reuse its token', async () => {
      const transport = new FakeTransport();
      transport.hostTab = { site: 'github.com' };
      transport.commandRunHandler = () => ({
        summary: 'Close 23 tabs? Enter to confirm',
        confirm: { token: 'tok-1', prompt: 'Close 23 tabs? Enter to confirm' },
      });
      const input = await closeRight(transport);
      fireEvent.keyDown(input, { key: 'Enter' });
      await screen.findByText('Close 23 tabs? Enter to confirm');
      fireEvent.change(input, { target: { value: '>close tabs to the right ' } });
      await screen.findByRole('option', { name: /Close tabs to the right/ });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => expect(runs(transport)).toHaveLength(2));
      expect(runs(transport)[1]?.args).toEqual({ id: 'close-right' });
    });

    it('moving to another command withdraws the prompt', async () => {
      const transport = new FakeTransport();
      transport.hostTab = { site: 'github.com' };
      transport.commandRunHandler = (req) =>
        req.id === 'close-right'
          ? {
              summary: 'Close 23 tabs? Enter to confirm',
              confirm: { token: 'tok-1', prompt: 'Close 23 tabs? Enter to confirm' },
            }
          : { summary: `Ran ${req.id}` };
      renderPalette(transport, 'popover');
      const input = (await ready()) as HTMLInputElement;
      fireEvent.change(input, { target: { value: '>close' } });
      await screen.findByRole('option', { name: /Close tabs to the right/ });
      // Find the position of "Close tabs to the right", run it, then arrow away.
      const options = screen.getAllByRole('option');
      const at = options.findIndex((o) => /Close tabs to the right/.test(o.textContent ?? ''));
      for (let i = 0; i < at; i += 1) fireEvent.keyDown(input, { key: 'ArrowDown' });
      fireEvent.keyDown(input, { key: 'Enter' });
      await screen.findByText('Close 23 tabs? Enter to confirm');
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      await waitFor(() => expect(screen.queryByText('Close 23 tabs? Enter to confirm')).toBeNull());
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => expect(runs(transport)).toHaveLength(2));
      expect(runs(transport)[1]?.args).not.toHaveProperty('confirm');
    });
  });
});

describe('TaggedApp snooze (§7.13)', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    mockBrowserSendMessage.mockReset();
  });

  it('Cmd+K "Snooze…" opens the presets, Enter snoozes the open tab until the preset time', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    await screen.findByRole('menu');
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Snooze…/ }));
    const menu = await screen.findByRole('menu', { name: /Snooze Alpha/ });
    expect(menu.textContent).toContain('Tomorrow');
    expect(menu.textContent).toContain('Fri, 9:00 AM');
    expect(input.getAttribute('aria-activedescendant')).toBe('tagged-snooze-tomorrow');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-activedescendant')).toBe('tagged-snooze-next-week');
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByText('Snoozed until 9000000');
    const create = transport.calls.find((c) => c.op === 'snooze.create');
    expect(create?.args).toEqual({ tabIds: [1], wakeAt: 9_000_000 });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('Escape leaves the presets without snoozing', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Snooze…/ }));
    await screen.findByRole('menu', { name: /Snooze Alpha/ });
    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(transport.calls.some((c) => c.op === 'snooze.create')).toBe(false);
  });

  it('Custom asks for a date and time, then snoozes until it', async () => {
    const transport = new FakeTransport();
    renderPalette(transport);
    const input = await ready();
    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Snooze…/ }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Custom/ }));
    const field = (await screen.findByLabelText('Wake at')) as HTMLInputElement;
    fireEvent.change(field, { target: { value: '2030-01-02T09:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Snooze' }));
    await waitFor(() => expect(transport.calls.some((c) => c.op === 'snooze.create')).toBe(true));
    const create = transport.calls.find((c) => c.op === 'snooze.create');
    expect((create?.args as { wakeAt: number }).wakeAt).toBe(new Date(2030, 0, 2, 9, 30).getTime());
  });

  it('the > command "Snooze this tab…" snoozes the palette tab by scope; "Snooze group…" needs a group', async () => {
    const transport = new FakeTransport();
    transport.hostTab = { site: 'example.com' };
    transport.activeGroup = { id: 4, title: 'Research', color: 'red', tabCount: 3, shared: false };
    renderPalette(transport);
    const input = await ready();
    fireEvent.change(input, { target: { value: '>snooze' } });
    expect(await screen.findByText('Snooze this tab…')).toBeTruthy();
    expect(await screen.findByText('Snooze group…')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Tomorrow/ }));
    await waitFor(() => expect(transport.calls.some((c) => c.op === 'snooze.create')).toBe(true));
    expect(transport.calls.find((c) => c.op === 'snooze.create')?.args).toMatchObject({
      scope: 'group',
      wakeAt: 5_000_000,
    });
  });

  it('shows the back-from-snooze badge once, from the first snooze.presets answer', async () => {
    const transport = new FakeTransport();
    transport.badge = 3;
    renderPalette(transport);
    await ready();
    expect(await screen.findByText('3 tabs back from snooze')).toBeTruthy();
  });

  it('shows no badge when nothing came back', async () => {
    renderPalette(new FakeTransport());
    await ready();
    expect(screen.queryByText(/back from snooze/)).toBeNull();
  });
});

describe('TaggedApp ! dev mode (§7.6)', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('lists stored dev items, filters by prefix and Enter runs the highlighted one', async () => {
    const transport = new FakeTransport();
    renderPalette(transport, 'full-tab');
    const input = await ready();

    fireEvent.change(input, { target: { value: '!' } });
    await screen.findByRole('option', { name: /^local / });
    expect(screen.getAllByRole('option')).toHaveLength(4);
    expect(transport.callsFor('dev.list')).toHaveLength(1);
    expect(transport.callsFor('palette.query')).toHaveLength(1); // the initial render only

    fireEvent.change(input, { target: { value: '!sta' } });
    const stagingOpt = await screen.findByRole('option', { name: /staging/ });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(input.getAttribute('aria-activedescendant')).toBe(stagingOpt.id);

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(transport.callsFor('dev.run')).toEqual([{ kind: 'environment', id: 'e-staging' }])
    );
    await screen.findByText('Ran environment:e-staging');
  });

  it('shows an honest empty state when nothing matches', async () => {
    const transport = new FakeTransport();
    renderPalette(transport, 'full-tab');
    const input = await ready();
    fireEvent.change(input, { target: { value: '!zzz' } });
    await screen.findByText('No matching dev items');
  });

  it('Cmd/Ctrl+Enter compares on an environment row', async () => {
    const transport = new FakeTransport();
    renderPalette(transport, 'full-tab');
    const input = await ready();
    fireEvent.change(input, { target: { value: '!staging' } });
    await screen.findByRole('option', { name: /staging/ });
    fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(transport.callsFor('dev.compare')).toEqual([{ id: 'e-staging' }]));
    await screen.findByText('Compared e-staging');
    // Cmd+Enter on a preset falls back to running it, not comparing.
    fireEvent.change(input, { target: { value: '!debug' } });
    await screen.findByRole('option', { name: /debug/ });
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    await waitFor(() =>
      expect(transport.callsFor('dev.run')).toEqual([{ kind: 'preset', id: 'p-debug' }])
    );
  });

  it('a denied profile keeps the palette open so the message is readable', async () => {
    const transport = new FakeTransport();
    renderPalette(transport, 'popover');
    const input = await ready();
    fireEvent.change(input, { target: { value: '!admin' } });
    const opt = await screen.findByRole('option', { name: /admin/ });
    expect(opt).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByText(/needs permission/);
    expect(transport.callsFor('popover.close')).toHaveLength(0);
  });

  it('moves the highlight with the arrow keys and wraps', async () => {
    const transport = new FakeTransport();
    renderPalette(transport, 'full-tab');
    const input = await ready();
    fireEvent.change(input, { target: { value: '!' } });
    const first = await screen.findByRole('option', { name: /^local / });
    expect(input.getAttribute('aria-activedescendant')).toBe(first.id);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    await waitFor(() => expect(input.getAttribute('aria-activedescendant')).not.toBe(first.id));
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    await waitFor(() => expect(input.getAttribute('aria-activedescendant')).toBe(first.id));
  });
});

describe('TaggedApp meaning results', () => {
  const saved = (name: string) => ({
    kind: 'archive' as const,
    key: `page:${name}`,
    page: {
      key: name,
      url: `https://x.example/${name}`,
      title: name,
      tagIds: [],
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    },
    tagNames: [],
    shelved: false,
    score: 0,
  });

  /** Keyword rows for every query; meaning rows only for the queries named. */
  function setupMeaning(answers: Record<string, string[]>) {
    const transport = new FakeTransport();
    transport.queryHandler = (args) => ({
      ...transport.query(args),
      results: [saved('first'), saved('second')],
    });
    const send = transport.send.bind(transport);
    transport.send = (async (op: MessageOp, args: { input: string }) => {
      if (op !== 'meaning.query') return send(op, args as never);
      const found = answers[args.input];
      if (!found) return new Promise(() => {});
      return { results: found.map(saved), terms: args.input.split(' ') };
    }) as never;
    render(<TaggedApp transport={transport} />);
    return screen.getByRole('combobox');
  }
  const rows = () => screen.queryAllByRole('option').map((o) => o.textContent);
  const row = (name: string) => rows().findIndex((t) => t?.includes(name));
  const picked = () =>
    document.getElementById(
      screen.getByRole('combobox').getAttribute('aria-activedescendant') ?? ''
    );

  it('keeps the selected row first when meaning results arrive', async () => {
    const input = setupMeaning({ zzz: ['second', 'third'] });
    fireEvent.change(input, { target: { value: 'zzz' } });
    await waitFor(() => expect(row('third')).toBeGreaterThanOrEqual(0));
    expect(row('first')).toBeLessThan(row('second'));
    expect(picked()?.textContent).toContain('first');
  });

  it('drops the meaning results of an earlier query', async () => {
    const input = setupMeaning({ zzz: ['third'] });
    fireEvent.change(input, { target: { value: 'zzz' } });
    await waitFor(() => expect(row('third')).toBeGreaterThanOrEqual(0));
    fireEvent.change(input, { target: { value: 'zzzq' } });
    await waitFor(() => expect(picked()).not.toBeNull());
    await new Promise((done) => setTimeout(done, 200));
    expect(row('third')).toBe(-1);
  });
});

describe('the popover on a private-window page', () => {
  it('says why there is nothing to tag', async () => {
    const transport = new FakeTransport();
    transport.popoverContext = { mode: 'tag', tabId: 1, refusal: 'Not from a private window.' };
    render(<TaggedApp surface="popover" transport={transport} />);
    expect(await screen.findByText('Not from a private window.')).toBeTruthy();
  });
});

describe('open beside', () => {
  it('sends the highlighted tab with Alt+Enter and shows a refusal', async () => {
    const transport = new FakeTransport();
    const real = transport.send.bind(transport);
    const sent: unknown[] = [];
    transport.send = (async (op: MessageOp, args: unknown) => {
      if (op === 'layouts.openBeside') {
        sent.push(args);
        return { done: false, summary: 'Pinned tabs are not put in a split view.' };
      }
      return real(op as never, args as never);
    }) as never;
    render(<TaggedApp transport={transport} />);
    const input = await ready();
    await screen.findByText('Alpha');
    fireEvent.keyDown(input, { key: 'Enter', altKey: true });
    expect(await screen.findByText('Pinned tabs are not put in a split view.')).toBeTruthy();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ tabId: expect.any(Number) });
  });
});

describe('a thread group with more matches', () => {
  it('offers "Add them" and runs the same command with add', async () => {
    const transport = new FakeTransport();
    const sent: unknown[] = [];
    const id = 'open-thread:a/b#1';
    const send = transport.send.bind(transport);
    transport.send = (async (op: MessageOp, args: never) => {
      if (op === 'commands.list') {
        return { commands: [{ id, title: 'Open b#1 as a tab group' }] };
      }
      if (op === 'commands.run') {
        sent.push(args);
        return { summary: 'Jumped', elsewhere: [], more: 2 };
      }
      return send(op, args);
    }) as typeof transport.send;
    render(<TaggedApp transport={transport} initialQuery=">open" />);
    fireEvent.click(await screen.findByText('Open b#1 as a tab group'));
    const more = await screen.findByRole('button', { name: 'Add them (2)' });
    await screen.findByText('Jumped');
    fireEvent.click(more);
    await waitFor(() => expect(sent).toEqual([{ id }, { id, add: true }]));
  });
});

describe('the keyboard after a click on blank space, and Tab', () => {
  async function popover() {
    const transport = new FakeTransport();
    render(<TaggedApp surface="popover" transport={transport} />);
    const input = (await ready()) as HTMLInputElement;
    return { transport, input };
  }

  it('a press on the footer keeps the keyboard in the search box', async () => {
    const { input } = await popover();
    (document.activeElement as HTMLElement).blur();
    const footer = document.querySelector('.tagged-footer') as HTMLElement;
    expect(fireEvent.mouseDown(footer)).toBe(false);
    expect(document.activeElement).toBe(input);
  });

  it('Esc and the arrows work from a button', async () => {
    const { transport, input } = await popover();
    const backdrop = screen.getByRole('button', { name: 'Close Tagged palette' });
    backdrop.focus();
    fireEvent.keyDown(backdrop, { key: 'Escape' });
    await waitFor(() => expect(transport.callsFor('popover.close')).toEqual([{}]));
    expect(document.activeElement).toBe(input);
  });

  it('Tab wraps inside the in-page palette', async () => {
    await popover();
    const root = screen.getByTestId('tagged-root');
    const buttons = [
      ...root.querySelectorAll<HTMLElement>('button:not([tabindex="-1"]), input'),
    ].filter((el) => !el.closest('[inert]'));
    const first = screen.getByRole('button', { name: 'Close Tagged palette' });
    const last = buttons.at(-1) as HTMLElement;
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
});

describe('split view actions that make sense', () => {
  const tab = (id: number, split = false) =>
    ({
      kind: 'tab',
      key: `t${id}`,
      tab: { id, windowId: 1, url: `https://e.com/${id}`, ...(split ? { split } : {}) },
    }) as unknown as Parameters<typeof buildActions>[1][number];
  const saved = {
    kind: 'archive',
    key: 'a1',
    page: { key: 'a1', url: 'https://saved.example' },
  } as unknown as Parameters<typeof buildActions>[1][number];
  const offered = (
    result: Parameters<typeof buildActions>[1][number],
    layout?: Parameters<typeof buildActions>[3]
  ) =>
    buildActions(result, [result], new Set(), layout)
      .filter((a) => a.id === 'beside' || a.id === 'replace')
      .map((a) => `${a.id} ${a.hint}`.trim());

  it.each([
    ['another tab, no split', tab(2), { canReplace: false, currentTabId: 1 }, ['beside ⌥ ↵']],
    ['a saved page, no split', saved, { canReplace: false, currentTabId: 1 }, ['beside ⌥ ↵']],
    ['the current tab', tab(1), { canReplace: false, currentTabId: 1 }, []],
    ['another tab, in a split', tab(3), { canReplace: true, currentTabId: 1 }, ['replace ⌥ ↵']],
    ['a saved page, in a split', saved, { canReplace: true, currentTabId: 1 }, ['replace ⌥ ↵']],
    ['the other pane', tab(2, true), { canReplace: true, currentTabId: 1 }, []],
    ['the current pane', tab(1, true), { canReplace: true, currentTabId: 1 }, []],
    // Before Chrome 155 the other pane cannot be read as a target, nor taken out of its split.
    ['a split pane, windows only', tab(2, true), { canReplace: false, currentTabId: 1 }, []],
  ])('%s', (_name, result, layout, want) => {
    expect(offered(result, layout)).toEqual(want);
  });

  it('puts Add tags directly under the two open actions, and stash stays lower', () => {
    const ids = buildActions(tab(2), [tab(2)], new Set()).map((a) => a.id);
    expect(ids.slice(0, 3)).toEqual(['open', 'new-tab', 'tags']);
    expect(ids.indexOf('stash')).toBeGreaterThan(ids.indexOf('copy-markdown'));
    expect(ids.indexOf('stash')).toBeLessThan(ids.indexOf('reading'));
  });

  async function inSplit(layout: { canReplace: boolean; currentTabId: number }) {
    const transport = new FakeTransport();
    const send = transport.send.bind(transport);
    const sent: unknown[] = [];
    transport.send = (async (op: MessageOp, args: never) => {
      if (op === 'layouts.state') return { canSplit: true, ...layout };
      if (op === 'layouts.openBeside') {
        sent.push(args);
        return { done: false, summary: 'Refused.' };
      }
      return send(op, args);
    }) as typeof transport.send;
    render(<TaggedApp transport={transport} />);
    const input = await ready();
    await screen.findByText('Alpha');
    return { input, sent };
  }

  it('Alt+Enter replaces the other pane when the current tab is in a split', async () => {
    const { input, sent } = await inSplit({ canReplace: true, currentTabId: 9 });
    fireEvent.keyDown(input, { key: 'Enter', altKey: true });
    await waitFor(() => expect(sent).toEqual([{ tabId: 1, replace: true }]));
  });

  it('Alt+Enter on the current tab never asks for a replace; the worker says why not', async () => {
    const { input, sent } = await inSplit({ canReplace: true, currentTabId: 1 });
    fireEvent.keyDown(input, { key: 'Enter', altKey: true });
    expect(await screen.findByText('Refused.')).toBeTruthy();
    expect(sent).toEqual([{ tabId: 1 }]);
  });
});

describe('the selection box', () => {
  it('toggles with a click, never opens, and leaves the keyboard in the search box', async () => {
    const transport = new FakeTransport();
    render(<TaggedApp surface="popover" transport={transport} />);
    const input = await ready();
    await screen.findByText('Alpha');
    const box = screen.getByRole('checkbox', {
      name: 'Select Alpha',
      hidden: true,
    }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    const label = box.closest('label') as HTMLElement;
    // The listbox holds options; `aria-selected` on the option is what is announced.
    expect(label.getAttribute('aria-hidden')).toBe('true');
    // A press must not move the focus to the box.
    expect(fireEvent.mouseDown(label)).toBe(false);
    fireEvent.click(label);
    expect(await screen.findByText('1 selected')).toBeTruthy();
    expect(box.checked).toBe(true);
    // Chrome focuses the box before it reports the change.
    box.focus();
    fireEvent.click(box);
    await waitFor(() => expect(screen.queryByText('1 selected')).toBeNull());
    expect(transport.callsFor('results.open')).toEqual([]);
    expect(document.activeElement).toBe(input);
  });

  it('is not offered for a workspace, whose selection does nothing', async () => {
    const transport = new FakeTransport();
    transport.workspaces = [{ id: 'w1', name: 'Alpha space', tags: [] } as never];
    render(<TaggedApp transport={transport} />);
    await ready();
    await screen.findByRole('option', { name: 'Workspace Alpha space' });
    expect(screen.queryByRole('checkbox', { name: /Alpha space/, hidden: true })).toBeNull();
    // Shift+click still picks it, and then there is a box to undo that with.
    fireEvent.click(screen.getByRole('option', { name: 'Workspace Alpha space' }), {
      shiftKey: true,
    });
    const box = await screen.findByRole('checkbox', { name: /Alpha space/, hidden: true });
    expect((box as HTMLInputElement).checked).toBe(true);
  });
});

describe('the actions menu keeps the keyboard row in view', () => {
  it('scrolls the row the arrows move to', async () => {
    const seen: string[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      seen.push(this.id);
    };
    try {
      render(<TaggedApp transport={new FakeTransport()} />);
      const input = await ready();
      await screen.findByText('Alpha');
      fireEvent.keyDown(input, { key: 'k', metaKey: true });
      await screen.findByRole('menu');
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      fireEvent.keyDown(input, { key: 'End' });
      expect(seen.filter((id) => id.startsWith('tagged-action-')).slice(-2)).toEqual([
        'tagged-action-new-tab',
        'tagged-action-reading-close',
      ]);
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });
});

/** A palette whose `layouts.state` answers are handed out by the test. */
async function withLayouts() {
  const transport = new FakeTransport();
  const send = transport.send.bind(transport);
  const asked: Array<(state: unknown) => Promise<void>> = [];
  const sent: unknown[] = [];
  transport.send = (async (op: MessageOp, args: never) => {
    if (op === 'layouts.state') {
      return new Promise((resolve) => {
        asked.push(async (state) => {
          await act(async () => resolve(state as never));
        });
      });
    }
    if (op === 'layouts.openBeside') {
      sent.push(args);
      return { done: true, summary: 'Put it there.' };
    }
    return send(op, args);
  }) as typeof transport.send;
  render(<TaggedApp surface="popup" transport={transport} />);
  const input = await ready();
  await screen.findByText('Alpha');
  return { transport, input, asked, sent };
}

describe('the actions menu while the split state arrives', () => {
  it('keeps the highlight on the same action when "beside" goes away', async () => {
    const { input, asked } = await withLayouts();
    await asked[0]?.({ canReplace: false, currentTabId: 99 });
    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    await screen.findByRole('menu');
    fireEvent.keyDown(input, { key: 'End' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.getAttribute('aria-activedescendant')).toBe('tagged-action-reading');
    await asked.at(-1)?.({ canReplace: false, currentTabId: 1 });
    expect(screen.queryByRole('menuitemradio', { name: /Open beside/ })).toBeNull();
    expect(input.getAttribute('aria-activedescendant')).toBe('tagged-action-reading');
  });

  it('takes a new current tab into account even when nothing else changed', async () => {
    const { input, asked } = await withLayouts();
    await asked[0]?.({ canReplace: false, currentTabId: 99 });
    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    await screen.findByRole('menu');
    expect(screen.getByRole('menuitemradio', { name: /Open beside/ })).toBeTruthy();
    await asked.at(-1)?.({ canReplace: false, currentTabId: 1 });
    expect(screen.queryByRole('menuitemradio', { name: /Open beside/ })).toBeNull();
  });

  it('a press on the menu heading leaves the keyboard where it is', async () => {
    const { input } = await withLayouts();
    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    const menu = await screen.findByRole('menu');
    expect(fireEvent.mouseDown(menu.firstElementChild as HTMLElement)).toBe(false);
    expect(fireEvent.mouseDown(menu)).toBe(false);
  });

  it('stays open after a replace, so what happened can be read', async () => {
    const { transport, input, asked, sent } = await withLayouts();
    await asked[0]?.({ canReplace: true, currentTabId: 99 });
    fireEvent.keyDown(input, { key: 'Enter', altKey: true });
    await waitFor(() => expect(asked.length).toBeGreaterThan(1));
    await asked.at(-1)?.({ canReplace: true, currentTabId: 99 });
    expect(await screen.findByText('Put it there.')).toBeTruthy();
    expect(sent).toEqual([{ tabId: 1, replace: true }]);
    await waitFor(() => expect(transport.callsFor('palette.query').length).toBeGreaterThan(1));
  });
});

describe('copying the selected websites', () => {
  const tab = (id: number, url: string) =>
    ({ kind: 'tab', key: `t${id}`, tab: { id, windowId: 1, url } }) as unknown as Parameters<
      typeof buildActions
    >[1][number];
  const ws = {
    kind: 'workspace',
    key: 'w1',
    workspace: { id: 'w', name: 'W', tags: [] },
  } as unknown as Parameters<typeof buildActions>[1][number];
  const results = [
    tab(1, 'https://a.example'),
    tab(2, 'https://b.example'),
    tab(3, 'https://a.example'),
    ws,
  ];
  const label = (selected: string[]) =>
    buildActions(results[0], results, new Set(selected)).find((a) => a.id === 'copy')?.label;

  it('counts the addresses it will copy: no repeats, no workspaces', () => {
    expect(label([])).toBe('Copy URL');
    expect(label(['t2'])).toBe('Copy URL');
    expect(label(['t1', 't3'])).toBe('Copy URL');
    expect(label(['t1', 't2', 't3', 'w1'])).toBe('Copy 2 URLs');
  });

  it('copies them one per line in list order, from the menu and from the selection bar', async () => {
    const transport = new FakeTransport();
    const writeText = vi.fn().mockResolvedValue(undefined);
    render(<TaggedApp transport={transport} clipboard={{ writeText }} />);
    const input = await ready();
    await screen.findByText('Alpha');
    // Picked bottom up: the order on screen is what counts.
    fireEvent.click(screen.getByRole('option', { name: 'Beta' }), { metaKey: true });
    fireEvent.click(screen.getByRole('option', { name: 'Alpha' }), { metaKey: true });
    const both = 'https://example.com/1\nhttps://example.com/2';
    fireEvent.click(await screen.findByRole('button', { name: 'Copy 2 URLs' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(both));
    expect(await screen.findByText('Copied 2 URLs')).toBeTruthy();
    writeText.mockClear();
    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Copy 2 URLs' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(both));
  });
});

describe('which window a row is in', () => {
  it('says "This window", and numbers the others steadily while the palette is open', async () => {
    const transport = new FakeTransport();
    const [a, b] = transport.openTabs as [OpenTab, OpenTab];
    transport.openTabs = [
      { ...a, windowId: 900 },
      { ...b, windowId: 800 },
      { ...b, id: 3, title: 'Gamma', url: 'https://example.com/3', windowId: 700 },
    ];
    const send = transport.send.bind(transport);
    transport.send = (async (op: MessageOp, args: never) =>
      op === 'layouts.state'
        ? { canReplace: false, currentTabId: 1, currentWindowId: 900 }
        : send(op, args)) as typeof transport.send;
    render(<TaggedApp transport={transport} />);
    const input = await ready();
    const where = (name: string) =>
      screen.getByRole('option', { name }).querySelector('.tagged-result-meta')?.textContent;
    await waitFor(() => expect(where('Alpha')).toMatch(/^This window/));
    expect(where('Gamma')).toMatch(/^Window 2/);
    expect(where('Beta')).toMatch(/^Window 3/);
    // A narrower list keeps the numbers it had.
    fireEvent.change(input, { target: { value: 'Beta' } });
    await ready();
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
    expect(where('Beta')).toMatch(/^Window 3/);
  });
});

describe('the room for the selection bar', () => {
  it('is kept while nothing is selected, out of reach of keys and screen readers', async () => {
    const transport = new FakeTransport();
    render(<TaggedApp transport={transport} />);
    const input = await ready();
    await screen.findByText('Alpha');
    const bar = () => document.querySelector('.tagged-bulk') as HTMLElement;
    expect(bar().style.visibility).toBe('hidden');
    expect(bar().hasAttribute('inert')).toBe(true);
    fireEvent.click(screen.getByRole('option', { name: 'Alpha' }), { metaKey: true });
    expect(bar().style.visibility).toBe('');
    expect(bar().hasAttribute('inert')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(bar().style.visibility).toBe('hidden');
    expect(document.activeElement).toBe(input);
  });
});
