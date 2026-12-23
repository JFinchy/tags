// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiCard } from './AiCard';
import { AiPageHelp } from './AiPageHelp';
import type { PaletteTransport } from './runtime-client';
import { TidyView } from './TidyView';

afterEach(cleanup);

const transport = (replies: Record<string, unknown>) => {
  const send = vi.fn(async (op: string, args: { kind?: string }) =>
    op === 'ai.suggestTags' ? replies[`tags:${args.kind}`] : replies[op]
  );
  return { send, port: { send } as unknown as PaletteTransport };
};
const ops = (send: ReturnType<typeof transport>['send']) => send.mock.calls.map((c) => c[0]);

describe('AiPageHelp', () => {
  const page = { key: 'k', url: 'https://a.example/', title: 'A', tagNames: ['have'] };

  it('adds a suggestion only on a click, and summarises only on a click', async () => {
    const onAdd = vi.fn(async () => undefined);
    const t = transport({
      'tags:similar': { tags: ['near', 'have'] },
      'tags:model': { tags: ['near', '<img src=x>'] },
      'ai.summary': { available: true },
      'ai.summarise': { available: true, text: '<b>bold</b> [run](javascript:alert(1))' },
    });
    const { container } = render(
      <AiPageHelp page={page} transport={t.port} busy={false} onAdd={onAdd} />
    );
    const near = await screen.findByRole('button', { name: '#near' });
    expect(screen.getAllByRole('button', { name: '#near' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '#have' })).toBeNull();
    expect(onAdd).not.toHaveBeenCalled();
    expect(ops(t.send)).not.toContain('ai.summarise');
    fireEvent.click(near);
    expect(onAdd).toHaveBeenCalledWith('near');
    fireEvent.click(screen.getByRole('button', { name: 'Summarise this page' }));
    expect((await screen.findByTestId('page-summary')).textContent).toContain('<b>bold</b>');
    expect(container.querySelector('b, img, a')).toBeNull();
  });
});

describe('AiCard', () => {
  const status = {
    server: 'ollama',
    url: 'http://localhost:11434/v1',
    model: 'm',
    hasKey: false,
    granted: false,
    builtin: { prompt: false, summary: false },
  };

  it('offers Reconnect, asks only for that host, inside the click', async () => {
    const t = transport({ 'ai.status': status, 'ai.set': { status }, 'ai.models': { models: [] } });
    const request = vi.fn(async () => true);
    render(
      <AiCard
        transport={t.port}
        permission={{ request, extensionOrigin: () => 'chrome-extension://abc' }}
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Reconnect' }));
    expect(request).toHaveBeenCalledWith('http://localhost/*');
    expect(screen.getByText('OLLAMA_ORIGINS=chrome-extension://abc')).toBeTruthy();
    await waitFor(() => expect(ops(t.send)).toContain('ai.models'));
  });

  it('offers Reconnect when access is taken away while it is open', async () => {
    const replies = { 'ai.status': { ...status, granted: true }, 'ai.models': { models: [] } };
    const t = transport(replies);
    let change = () => {};
    render(
      <AiCard
        transport={t.port}
        permission={{
          request: vi.fn(async () => true),
          extensionOrigin: () => 'x',
          onChange: (listener) => {
            change = listener;
            return () => {};
          },
        }}
      />
    );
    await screen.findByRole('button', { name: 'Connect' });
    replies['ai.status'] = { ...status, granted: false };
    change();
    await screen.findByRole('button', { name: 'Reconnect' });
  });

  it('asks for nothing when the address is not on this computer', async () => {
    const t = transport({ 'ai.status': status });
    const request = vi.fn(async () => true);
    render(<AiCard transport={t.port} permission={{ request, extensionOrigin: () => 'x' }} />);
    fireEvent.change(await screen.findByLabelText('Address'), {
      target: { value: 'http://example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    expect(request).not.toHaveBeenCalled();
    expect(ops(t.send)).toEqual(['ai.status']);
  });
});

describe('every AI result says where it came from', () => {
  const page = { key: 'k', url: 'https://a.example/', title: 'A', tagNames: [] };
  const help = (replies: Record<string, unknown>) => {
    const t = transport(replies);
    render(<AiPageHelp page={page} transport={t.port} busy={false} onAdd={async () => {}} />);
    return t;
  };

  it('tags and summaries from a local model', async () => {
    help({
      'tags:similar': { tags: ['near'], source: 'similar' },
      'tags:model': { tags: ['far'], source: 'local', model: 'qwen3.5:2b' },
      'ai.summary': { available: true, text: 'S.', source: 'local', model: 'qwen3.5:2b' },
    });
    await screen.findByTestId('page-summary');
    expect(screen.getAllByText('From qwen3.5:2b on this computer')).toHaveLength(2);
    expect(screen.getByText('Suggested without AI')).toBeTruthy();
  });

  it('a summary from the built-in model, and a stale one offered again', async () => {
    help({ 'ai.summary': { available: true, text: 'S.', source: 'builtin' } });
    await screen.findByText("From Chrome's built-in AI");
    cleanup();
    help({
      'ai.summary': { available: true, stale: true },
      'ai.summarise': { available: true, text: 'New.', source: 'builtin' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Summarise again' }));
    await screen.findByText('New.');
  });

  it.each([
    [{ namedBy: 'local', namedModel: 'qwen3.5:2b' }, 'From qwen3.5:2b on this computer'],
    [{ namedBy: 'builtin', problem: 'unreachable' }, "From Chrome's built-in AI"],
    [{}, 'Suggested without AI'],
  ])('Tidy names %j', async (named, label) => {
    const t = transport({
      'tidy.plan': {
        status: 'ok',
        windowId: 1,
        method: 'site',
        left: 0,
        groups: [
          {
            name: 'A',
            color: 'blue',
            source: 'namedBy' in named ? 'model' : 'none',
            tabs: [{ tabId: 1, title: 'T', url: 'u' }],
          },
        ],
        ...named,
      },
    });
    render(<TidyView transport={t.port} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview groups' }));
    expect((await screen.findByTestId('tidy-name-source')).textContent).toContain(label);
  });
});

describe('AiCard and models elsewhere', () => {
  const connected = (server: string, model = 'm') => ({
    server,
    url: 'http://localhost:11434/v1',
    model,
    hasKey: false,
    granted: true,
    builtin: { prompt: false, summary: false },
  });
  const card = (status: unknown, models: unknown) => {
    const t = transport({ 'ai.status': status, 'ai.models': models });
    render(
      <AiCard
        transport={t.port}
        permission={{ request: async () => true, extensionOrigin: () => 'x' }}
      />
    );
  };

  it('says how many cloud models it hid, and why', async () => {
    card(connected('ollama'), { models: ['m'], hidden: 2 });
    await screen.findByText('2 cloud models hidden, because they send data off your computer.');
  });

  it('never offers a model that the server list left out', async () => {
    card(connected('ollama', 'renamed'), { models: ['m'], hidden: 1 });
    await screen.findByText('1 cloud model hidden, because it sends data off your computer.');
    expect(screen.queryByRole('option', { name: 'renamed' })).toBeNull();
  });

  it.each([
    ['custom', true],
    ['lmstudio', true],
    ['ollama', false],
  ])('%s: says when it cannot check where data goes', async (server, warned) => {
    card(connected(server), { models: ['m'], hidden: 0 });
    await screen.findByRole('option', { name: 'm' });
    expect(!!screen.queryByText("Tagged can't check whether this app sends data elsewhere.")).toBe(
      warned
    );
  });
});

describe('TidyView', () => {
  it('applies only what is left after editing, on a click, and offers Undo', async () => {
    const tab = (tabId: number) => ({
      tabId,
      title: `T${tabId}`,
      url: `https://a.example/${tabId}`,
    });
    const t = transport({
      'tidy.plan': {
        status: 'ok',
        windowId: 1,
        method: 'site',
        left: 0,
        groups: [{ name: 'A', color: 'blue', tabs: [tab(1), tab(2), tab(3)] }],
      },
      'tidy.apply': { summary: 'Grouped 2 tabs', undo: { kind: 'group', id: 'u' } },
      'tidy.undo': { summary: 'Ungrouped 2 tabs' },
    });
    render(<TidyView transport={t.port} />);
    expect(t.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Preview groups' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Leave T2 out' }));
    expect(ops(t.send)).toEqual(['tidy.plan']);
    fireEvent.change(screen.getByLabelText('Name of group 1'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make tab groups' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await screen.findByText('Ungrouped 2 tabs');
    expect(t.send.mock.calls[1]?.[1]).toEqual({
      windowId: 1,
      mode: 'group',
      groups: [
        {
          name: 'Mine',
          tabs: [1, 3].map((n) => ({ tabId: n, url: `https://a.example/${n}` })),
        },
      ],
    });
  });

  it('labels each group with the source of its own name, until the person renames it', async () => {
    const group = (name: string, source: string, tabId: number) => ({
      name,
      color: 'blue',
      source,
      tabs: [{ tabId, title: `T${tabId}`, url: `https://a.example/${tabId}` }],
    });
    const t = transport({
      'tidy.plan': {
        status: 'ok',
        windowId: 1,
        method: 'meaning',
        namedBy: 'local',
        namedModel: 'm',
        left: 0,
        groups: [group('Work', 'rule', 1), group('Db', 'model', 2), group('x', 'none', 3)],
      },
    });
    render(<TidyView transport={t.port} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview groups' }));
    const labels = async () =>
      (await screen.findAllByTestId('tidy-name-source')).map((n) => n.textContent);
    expect(await labels()).toEqual([
      'From your rule',
      'From m on this computer',
      'Suggested without AI',
    ]);
    expect(screen.getByTestId('tidy-source').textContent).not.toContain('From m');
    fireEvent.change(screen.getByLabelText('Name of group 1'), { target: { value: 'Mine' } });
    expect(await labels()).toEqual(['From m on this computer', 'Suggested without AI']);
  });
});
