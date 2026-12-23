import { describe, expect, it } from 'vitest';
import { MAX_PASTE_LINKS, parseLinks } from './links';

describe('a pasted list of links', () => {
  it('reads bare and Markdown links, keeping titles and brackets that belong', () => {
    const r = parseLinks(
      [
        'https://a.example/one.',
        '- [Two [draft]](https://b.example/two)',
        'see (https://en.wikipedia.org/wiki/Rust_(language)), and https://c.example/x?q=1#h',
      ].join('\n')
    );
    expect(r.links).toEqual([
      { url: 'https://a.example/one' },
      { url: 'https://b.example/two', title: 'Two [draft]' },
      { url: 'https://en.wikipedia.org/wiki/Rust_(language)' },
      { url: 'https://c.example/x?q=1#h' },
    ]);
    expect(r.notLinks).toBe(0);
  });

  it('takes http and https only, and counts the rest', () => {
    const r = parseLinks(
      'ftp://a.example/f\nchrome://settings\n[x](javascript:alert(1))\nplain words\n\nmailto:a@b.example'
    );
    expect(r.links).toEqual([]);
    expect(r.notLinks).toBe(5);
  });

  it('counts one page written twice once, and never keeps a password', () => {
    const r = parseLinks('https://user:pw@a.example/p\nhttps://a.example/p\nhttps://A.example/p');
    expect(r.links).toEqual([{ url: 'https://a.example/p' }]);
    expect(r.repeated).toBe(2);
  });

  it('returns every link: what is over the limit is counted by the caller, not dropped', () => {
    const text = Array.from({ length: MAX_PASTE_LINKS + 5 }, (_, i) => `https://a.example/${i}`);
    expect(parseLinks(text.join('\n')).links).toHaveLength(MAX_PASTE_LINKS + 5);
  });

  it('stays quick on a long line with no spaces or many brackets', () => {
    const start = performance.now();
    for (const line of ['a.'.repeat(500_000), '['.repeat(1_000_000)]) parseLinks(line);
    expect(performance.now() - start).toBeLessThan(10_000);
  }, 30_000);

  // Each of these took 20 s or more.
  it.each([
    ['an address followed by closing brackets', `https://x.example/a${')'.repeat(100_000)}`],
    ['two runs of dots', `https://x.example/${'.'.repeat(100_000)}${'.'.repeat(100_000)}a`],
    ['a Markdown link of opening brackets', `[t](http://x/${'('.repeat(100_000)}`],
  ])('counts %s as not added, at once', (_name, line) => {
    const start = performance.now();
    const r = parseLinks(line);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(r).toEqual({ links: [], notLinks: 1, repeated: 0 });
  });

  it('stays quick on many addresses just under the cap', () => {
    const line = [')', '.', '('].map((c) => `[t](http://x/${c.repeat(8000)}a`).join(' ');
    const start = performance.now();
    parseLinks(Array.from({ length: 40 }, () => line).join('\n'));
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('takes an address of 8,192 characters and no longer, so every row can be opened', () => {
    const at = (n: number) => `https://x.example/${'a'.repeat(n - 'https://x.example/'.length)}`;
    for (const wrap of [(u: string) => u, (u: string) => `[t](${u})`]) {
      expect(parseLinks(wrap(at(8192))).links).toHaveLength(1);
      expect(parseLinks(wrap(at(8193)))).toMatchObject({ links: [], notLinks: 1 });
    }
    // Encoding can make a short paste a long address.
    expect(parseLinks(`https://x.example/${'é'.repeat(2000)}`)).toMatchObject({ notLinks: 1 });
  });
});
