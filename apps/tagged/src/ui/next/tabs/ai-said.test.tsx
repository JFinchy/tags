// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TabListItem } from '../../../domain/tabs/list';
import { fakeTransport } from '../fake-transport';
import { PeekPanel } from './PeekPanel';
import { TagPickerScreen } from './TagPickerScreen';

afterEach(cleanup);
const item: TabListItem = {
  id: 'tab:1',
  kind: 'tab',
  tabId: 1,
  key: 'https://a.example/x',
  url: 'https://a.example/x',
  title: 'A page',
  site: 'a.example',
  open: true,
  tags: [],
  workspaceIds: [],
  lastUsed: 0,
};

/** What AI did is said where it did it, also when it did nothing. */
describe('Summarise in Peek', () => {
  const peek = (summary: unknown, made: unknown = {}) => {
    const t = fakeTransport({
      'tabs.peek': { title: 'A page', url: item.url, private: false, tags: [], related: [] },
      'ai.summary': summary,
      'ai.summarise': made,
      'quotes.list': { quotes: [] },
      'trail.get': {},
    });
    render(
      <PeekPanel
        transport={t.transport}
        item={item}
        onClose={vi.fn()}
        onTrail={vi.fn()}
        onSaid={vi.fn()}
        onOpened={vi.fn()}
      />
    );
    return t;
  };
  it('is not offered where nothing can come of it', async () => {
    const t = peek({ available: false });
    await waitFor(() => expect(t.argsOf('ai.summary')).toHaveLength(1));
    await screen.findByText(/No description saved/);
    expect(screen.queryByRole('button', { name: 'Summarise' })).toBeNull();
  });
  it('says why there is no summary, and can be pressed again', async () => {
    const t = peek({ available: true }, { available: true, problem: 'unreachable' });
    fireEvent.click(await screen.findByRole('button', { name: 'Summarise' }));
    expect(await screen.findByText(/did not answer\. Is it running/)).toBeTruthy();
    t.answers['ai.summarise'] = {
      available: true,
      text: 'Short.',
      source: 'local',
      model: 'small',
    };
    fireEvent.click(screen.getByRole('button', { name: 'Summarise' }));
    expect(await screen.findByText('Short.')).toBeTruthy();
    expect(screen.getByText('From small on this computer.')).toBeTruthy();
    expect(screen.queryByText(/did not answer/)).toBeNull();
  });
});

describe('suggested tags', () => {
  const pick = (model: unknown) => {
    const t = fakeTransport({
      'tags.suggest': [],
      'tags.suggestForPage': [],
      'tags.defaultsForPage': { tags: [] },
      'ai.cancel': { cancelled: true },
      'ai.suggestTags': ({ kind }: { kind: string }) =>
        kind === 'model' ? model : { tags: ['near'], source: 'similar' },
    });
    render(
      <TagPickerScreen transport={t.transport} targets={[item]} onBack={vi.fn()} onDone={vi.fn()} />
    );
  };
  it('say which model they are from, until all of its tags are taken', async () => {
    pick({ tags: ['cake'], source: 'local', model: 'small' });
    expect(await screen.findByText('From small on this computer.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '#cake' }));
    expect(screen.queryByText(/From small/)).toBeNull();
    expect(screen.getByRole('button', { name: '#near' })).toBeTruthy();
  });
  it('say why the model gave none', async () => {
    pick({ tags: [], problem: 'timeout' });
    expect(await screen.findByText('The model took too long.')).toBeTruthy();
  });
  it('say nothing about AI when there is none', async () => {
    pick({ tags: [] });
    await screen.findByRole('button', { name: '#near' });
    expect(screen.queryByText(/on this computer|built-in|model/)).toBeNull();
  });
});
