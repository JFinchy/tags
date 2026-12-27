// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeTransport } from './fake-transport';
import { type PageToTag, usePageTags, useTagOptions } from './tag-source';

afterEach(cleanup);
const page: PageToTag = { url: 'https://a.com/x', title: 'X', tagNames: ['Work'] };

describe('what a tag field knows', () => {
  it('keeps every tag when the site cannot be asked', async () => {
    const t = fakeTransport({ 'tags.suggest': [{ name: 'design', count: 1, color: 'blue' }] });
    const { result } = renderHook(() => useTagOptions(t.transport, page.url));
    await waitFor(() => expect(result.current).toHaveLength(1));
  });
  it('marks the tags its site’s other pages have', async () => {
    const t = fakeTransport({
      'tags.suggest': [{ name: 'Design', count: 9, color: 'blue' }],
      'tags.suggestForPage': [{ name: 'design', count: 2 }],
    });
    const { result } = renderHook(() => useTagOptions(t.transport, page.url));
    await waitFor(() => expect(result.current[0]?.near).toEqual({ count: 2, site: 'a.com' }));
  });
  it('leaves out tags the page has, and still offers the rest when AI fails', async () => {
    const t = fakeTransport({
      'tags.defaultsForPage': { tags: ['work', 'docs'] },
      'ai.suggestTags': ({ kind }: { kind: string }) => {
        if (kind === 'model') throw new Error('off');
        return { tags: ['WORK', 'news'] };
      },
      'ai.cancel': {},
    });
    const { result } = renderHook(() => usePageTags(t.transport, page));
    await waitFor(() => expect(result.current.defaults).toEqual(['docs']));
    await waitFor(() => expect(result.current.offers.map((o) => o.tags)).toEqual([['news']]));
  });
  it('sends a correction once, and only when saved', async () => {
    const t = fakeTransport({
      'tags.defaultsForPage': { tags: ['docs'] },
      'ai.suggestTags': { tags: [] },
      'ai.cancel': {},
      'learned.tagCorrection': {},
    });
    const { result } = renderHook(() => usePageTags(t.transport, page));
    await waitFor(() => expect(result.current.defaults).toEqual(['docs']));
    act(() => result.current.removeDefault('docs'));
    expect(t.argsOf('learned.tagCorrection')).toEqual([]);
    result.current.reportCorrections('guide');
    result.current.reportCorrections('guide');
    expect(t.argsOf('learned.tagCorrection')).toEqual([
      { url: page.url, removed: 'docs', added: 'guide' },
    ]);
  });
  it('stops the model when the page is left', async () => {
    const t = fakeTransport({
      'tags.defaultsForPage': { tags: [] },
      'ai.suggestTags': { tags: [] },
      'ai.cancel': {},
    });
    const { unmount } = renderHook(() => usePageTags(t.transport, page));
    unmount();
    expect(t.argsOf('ai.cancel')).toHaveLength(1);
  });
});
