import { describe, expect, it } from 'vitest';
import { copiedUrl, formatMarkdownLink, formatMarkdownLinks } from './markdown';

describe('markdown link formatter', () => {
  it('formats a normal link', () => {
    expect(formatMarkdownLink({ title: 'Example Domain', url: 'https://example.com/' })).toBe(
      '[Example Domain](https://example.com/)'
    );
  });

  it('escapes square brackets in titles', () => {
    expect(
      formatMarkdownLink({ title: '[WIP] Fix [bug] in parser', url: 'https://example.com/pr/1' })
    ).toBe('[\\[WIP\\] Fix \\[bug\\] in parser](https://example.com/pr/1)');
  });

  it('collapses newlines, tabs, and strips control characters in titles', () => {
    const raw = `Line 1\n\tLine 2\r\n${String.fromCharCode(0, 7, 31, 127)}Line${String.fromCharCode(1)}3`;
    expect(formatMarkdownLink({ title: raw, url: 'https://example.com/' })).toBe(
      '[Line 1 Line 2 Line3](https://example.com/)'
    );
  });

  it('falls back to the URL when the title is missing or whitespace/control-only', () => {
    expect(formatMarkdownLink({ url: 'https://example.com/a' })).toBe(
      '[https://example.com/a](https://example.com/a)'
    );
    expect(
      formatMarkdownLink({
        title: `  \n\t${String.fromCharCode(0)} `,
        url: 'https://example.com/b',
      })
    ).toBe('[https://example.com/b](https://example.com/b)');
  });

  it('wraps URLs containing whitespace, parentheses, or angle brackets in <...> per CommonMark', () => {
    expect(
      formatMarkdownLink({
        title: 'Wiki',
        url: 'https://en.wikipedia.org/wiki/Foo_(bar)',
      })
    ).toBe('[Wiki](<https://en.wikipedia.org/wiki/Foo_(bar)>)');

    expect(
      formatMarkdownLink({
        title: 'Spaces',
        url: 'https://example.com/my file.pdf',
      })
    ).toBe('[Spaces](<https://example.com/my file.pdf>)');

    expect(
      formatMarkdownLink({
        title: 'Angles',
        url: 'https://example.com/?q=<a>',
      })
    ).toBe('[Angles](<https://example.com/?q=%3Ca%3E>)');
  });

  it.each([
    [
      'trailing backslash in title',
      { title: 'Trailing backslash \\', url: 'https://example.com/' },
      '[Trailing backslash \\\\](https://example.com/)',
    ],
    [
      'backslash before brackets in title',
      { title: 'Escaped \\[brackets]', url: 'https://example.com/' },
      '[Escaped \\\\\\[brackets\\]](https://example.com/)',
    ],
    [
      'URL ending with backslash',
      { title: 'Path', url: 'https://example.com/foo\\' },
      '[Path](https://example.com/foo%5C)',
    ],
    [
      'URL with spaces and backslash',
      { title: 'Space backslash', url: 'https://example.com/a \\' },
      '[Space backslash](<https://example.com/a %5C>)',
    ],
    [
      'URL with parentheses and backslash',
      { title: 'Parens', url: 'https://example.com/(a\\)' },
      '[Parens](<https://example.com/(a%5C)>)',
    ],
    ['empty URL', { title: 'Empty', url: '' }, ''],
    ['whitespace-only URL', { title: '', url: '   \t\n' }, ''],
    ['control-only URL', { title: 'Ctrl', url: String.fromCharCode(0, 31, 127) }, ''],
  ])('handles CommonMark backslash and empty-URL edge case: %s', (_label, input, expected) => {
    expect(formatMarkdownLink(input)).toBe(expected);
  });

  it('formats 0 items as empty, 1 item without bullet, and multiple items as a bullet list (skipping empty URLs)', () => {
    expect(formatMarkdownLinks([])).toBe('');
    expect(formatMarkdownLinks([{ title: 'Empty', url: '   ' }])).toBe('');
    expect(
      formatMarkdownLinks([
        { title: 'Empty', url: '  ' },
        { title: 'Solo', url: 'https://example.com/solo' },
      ])
    ).toBe('[Solo](https://example.com/solo)');
    expect(formatMarkdownLinks([{ title: 'Solo', url: 'https://example.com/solo' }])).toBe(
      '[Solo](https://example.com/solo)'
    );
    expect(
      formatMarkdownLinks([
        { title: 'First', url: 'https://example.com/1' },
        { title: 'Second [2]', url: 'https://example.com/foo(2)' },
      ])
    ).toBe('- [First](https://example.com/1)\n- [Second \\[2\\]](<https://example.com/foo(2)>)');
  });
});

it('escapes HTML, autolinks and code spans in a title someone else wrote', () => {
  expect(
    formatMarkdownLink({ title: 'Bad <https://evil.example> <img src=x> `', url: 'https://a.b/' })
  ).toBe('[Bad \\<https://evil.example\\> \\<img src=x\\> \\`](https://a.b/)');
});

describe('a name and password in an address', () => {
  const secret = 'https://bob:hunter2@a.example/x?q=1#top';
  it('is never copied, as an address or as Markdown', () => {
    expect(copiedUrl(` ${secret} `)).toBe('https://a.example/x?q=1#top');
    expect(formatMarkdownLink({ title: 'A', url: secret })).toBe(
      '[A](https://a.example/x?q=1#top)'
    );
    expect(formatMarkdownLinks([{ url: secret }, { title: secret, url: secret }])).not.toMatch(
      /bob|hunter2/
    );
  });
  it('leaves every other address exactly as it was', () => {
    for (const url of [
      'https://A.example',
      'http://x.test/a@b?c=d:e@f',
      'mailto:a@b.test',
      'chrome://flags',
    ]) {
      expect(copiedUrl(url)).toBe(url);
    }
  });
});
