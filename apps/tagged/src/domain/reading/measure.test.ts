import { afterEach, describe, expect, it, vi } from 'vitest';
import { readArticle } from './measure';

afterEach(() => vi.unstubAllGlobals());

const page = (text: string, scroll: { top: number; height: number }) => {
  vi.stubGlobal('location', { href: 'https://a.example/' });
  vi.stubGlobal('window', { innerHeight: 1000 });
  vi.stubGlobal('document', {
    title: 't',
    body: { innerText: text },
    querySelector: () => null,
    scrollingElement: { scrollTop: scroll.top, scrollHeight: scroll.height },
  });
  return readArticle();
};

describe('what is read from an article', () => {
  it('gives no position to a page that fits, or one not scrolled', () => {
    expect(page('a b', { top: 0, height: 1000 }).progress).toBe(0);
    expect(page('a b', { top: 0, height: 1040 }).progress).toBe(0);
    expect(page('a b', { top: 500, height: 3000 }).progress).toBe(0.5);
    expect(page('a b', { top: 2000, height: 3000 }).progress).toBe(1);
  });

  it('counts words, also in a language written without spaces', () => {
    expect(page("It's two-thirds done, 3 times.", { top: 0, height: 1 }).words).toBe(6);
    expect(page('私は日本語の記事を読みます。', { top: 0, height: 1 }).words).toBeGreaterThan(4);
  });
});
