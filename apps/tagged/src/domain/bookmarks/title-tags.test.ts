import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { normaliseTagName } from '../tags/names';
import { canonicalTitleTags, formatTitleTags, isTitleTagName, parseTitleTags } from './title-tags';

describe('parseTitleTags', () => {
  const table: Array<[string, string, { title: string; tags: string[] }]> = [
    ['plain', 'Hello world', { title: 'Hello world', tags: [] }],
    ['C# is text, not a tag', 'C# basics', { title: 'C# basics', tags: [] }],
    ['a trailing C# stays text', 'Learning C#', { title: 'Learning C#', tags: [] }],
    ['an all-digit token is an issue number', 'Issue #482', { title: 'Issue #482', tags: [] }],
    ['digits after a real tag', 'Fix #482 #bug', { title: 'Fix #482', tags: ['bug'] }],
    [
      'a tag, then digits: the run stops at the digits',
      'x #bug #482',
      { title: 'x #bug #482', tags: [] },
    ],
    ['a title that is just a tag keeps it as the title', '#only', { title: '#only', tags: [] }],
    ['all tags: the first token stays the title', '#a #b', { title: '#a', tags: ['b'] }],
    ['one trailing run', 'foo #a #b', { title: 'foo', tags: ['a', 'b'] }],
    ['only the maximal TRAILING run counts', 'foo #a bar #b', { title: 'foo #a bar', tags: ['b'] }],
    ['a bare # is not a tag', 'foo #', { title: 'foo #', tags: [] }],
    ['a bare # ends the run', 'foo # #a', { title: 'foo #', tags: ['a'] }],
    ['## is text', 'foo ##double', { title: 'foo ##double', tags: [] }],
    ['## ends the run', 'foo ##double #a', { title: 'foo ##double', tags: ['a'] }],
    ['emoji tags', 'party #🎉 #fun', { title: 'party', tags: ['🎉', 'fun'] }],
    ['combining marks are kept NFC', 'cafe #café', { title: 'cafe', tags: ['café'] }],
    ['rtl text and tags', 'مرحبا #عربي', { title: 'مرحبا', tags: ['عربي'] }],
    ['tabs and newlines separate tokens', 'foo\t#a\n#b', { title: 'foo', tags: ['a', 'b'] }],
    ['trailing whitespace is ignored', '  foo #a  ', { title: 'foo', tags: ['a'] }],
    ['colon tags', 'foo #a:b', { title: 'foo', tags: ['a:b'] }],
    ['a tag with a digit prefix is a tag', 'foo #1st', { title: 'foo', tags: ['1st'] }],
    ['blank', '   ', { title: '', tags: [] }],
  ];
  for (const [name, input, want] of table) {
    it(name, () => {
      const got = parseTitleTags(input);
      expect(got.tags).toEqual(want.tags);
      expect(got.title).toBe(want.title);
    });
  }

  it('a 1,000-character title and a 1,000-character tag token are handled', () => {
    const long = 'w'.repeat(1000);
    expect(parseTitleTags(`${long} #a`)).toEqual({ title: long, tags: ['a'] });
    // A name longer than a tag name may be is text.
    expect(parseTitleTags(`x #${'t'.repeat(201)}`).tags).toEqual([]);
    expect(parseTitleTags(`x #${'t'.repeat(200)}`).tags).toHaveLength(1);
  });

  it('never throws and never returns an empty title for a non-blank input', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (s) => {
        const p = parseTitleTags(s);
        if (s.trim() !== '') expect(p.title).not.toBe('');
        for (const t of p.tags) expect(isTitleTagName(t)).toBe(true);
      }),
      { numRuns: 500 }
    );
  });
});

describe('formatTitleTags', () => {
  it('orders tags by case-folded name and dedupes case-insensitively', () => {
    expect(formatTitleTags('Page', ['zeta', 'Alpha', 'beta', 'ALPHA'])).toBe(
      'Page #Alpha #beta #zeta'
    );
  });

  it('leaves out tags that could not be read back (all digits)', () => {
    expect(formatTitleTags('Page', ['2024', 'a'])).toBe('Page #a');
    expect(formatTitleTags('Page', ['2024'])).toBe('Page');
  });

  it('strips a trailing tag-like run from the title first, so the title never doubles up', () => {
    expect(formatTitleTags('Page #a', ['b'])).toBe('Page #b');
    expect(formatTitleTags('Page #a #b', ['a', 'b'])).toBe('Page #a #b');
    expect(formatTitleTags('#hashtag', ['x'])).toBe('#hashtag #x');
  });

  it('no tags: the clean title', () => {
    expect(formatTitleTags('Page #old', [])).toBe('Page');
  });

  it('is deterministic whatever order the tags arrive in', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/), { maxLength: 6 }),
        (tags) => {
          expect(formatTitleTags('T', tags)).toBe(formatTitleTags('T', [...tags].reverse()));
        }
      )
    );
  });
});

describe('format then parse', () => {
  const tagName = fc
    .string({ minLength: 1, maxLength: 12 })
    .map(normaliseTagName)
    .filter(isTitleTagName);
  // A title whose own last token is not a tag (or that is one single token).
  const title = fc
    .string({ minLength: 1, maxLength: 60 })
    .map((s) => s.trim())
    .filter((s) => s !== '' && parseTitleTags(s).tags.length === 0);

  it('round-trips every title and representable tag set', () => {
    fc.assert(
      fc.property(title, fc.array(tagName, { maxLength: 6 }), (t, tags) => {
        const parsed = parseTitleTags(formatTitleTags(t, tags));
        expect(parsed.title).toBe(t);
        expect(parsed.tags).toEqual(canonicalTitleTags(tags));
      }),
      { numRuns: 500 }
    );
  });

  it('formatting is idempotent: re-formatting a written title with its own tags changes nothing', () => {
    fc.assert(
      fc.property(title, fc.array(tagName, { maxLength: 6 }), (t, tags) => {
        const once = formatTitleTags(t, tags);
        expect(formatTitleTags(once, tags)).toBe(once);
      }),
      { numRuns: 300 }
    );
  });
});

describe('nested tags in titles (M4-4)', () => {
  it('writes #work/client-a and reads it back', () => {
    const written = formatTitleTags('Page', ['work/client-a', 'ci/cd']);
    expect(written).toBe('Page #ci/cd #work/client-a');
    expect(parseTitleTags(written)).toEqual({ title: 'Page', tags: ['ci/cd', 'work/client-a'] });
  });
});
