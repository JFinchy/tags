import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { PageMeta } from '../db';
import type { RankedResult } from '../palette';
import {
  escapeXml,
  OMNIBOX_LIMIT,
  omniboxSuggestions,
  pageToken,
  parseToken,
  sanitiseText,
  tabToken,
  truncate,
  unescapeXml,
} from './index';

const isWellFormedUtf16 = (s: string) =>
  !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

const tab = (
  id: number,
  title: string,
  url = `https://example.com/${id}`,
  tags: string[] = [],
  suspended = false
): RankedResult => ({
  kind: 'tab',
  key: `tab:${id}`,
  tab: { id, windowId: 1, url, title, suspended },
  archived: false,
  tagNames: tags,
});
const page = (key: string, title: string, tags: string[] = [], shelved = false): RankedResult => ({
  kind: 'archive',
  key: `page:${key}`,
  page: {
    key,
    url: key,
    title,
    tagIds: [],
    createdAt: 1,
    updatedAt: 1,
    retrievals: 0,
  } satisfies PageMeta,
  tagNames: tags,
  shelved,
  score: 1,
});

/** The description with our three tags removed; what is left must be plain escaped text. */
const OUR_TAGS = /<\/?(?:match|dim|url)>/g;
const stripOurTags = (d: string) => d.replace(OUR_TAGS, '');
/** True when `xml` is well-formed for Chrome: only our tags, balanced, every `&` an entity. */
function wellFormed(xml: string): boolean {
  const rest = stripOurTags(xml);
  if (/[<>"']/.test(rest)) return false;
  if (/&(?!(?:amp|lt|gt|quot|apos);)/.test(rest)) return false;
  const stack: string[] = [];
  for (const m of xml.matchAll(/<(\/?)(match|dim|url)>/g)) {
    if (m[1] === '') stack.push(m[2] as string);
    else if (stack.pop() !== m[2]) return false;
  }
  return stack.length === 0;
}
const textOf = (xml: string) => unescapeXml(stripOurTags(xml));

describe('escapeXml / unescapeXml', () => {
  it.each([
    ['<script>alert(1)</script>', '&lt;script&gt;alert(1)&lt;/script&gt;'],
    ['Tom & Jerry', 'Tom &amp; Jerry'],
    ['a "quoted" \'word\'', 'a &quot;quoted&quot; &apos;word&apos;'],
    ['&amp;', '&amp;amp;'], // already looks like an entity: still escaped, so it round-trips
    ['&', '&amp;'],
    ['plain', 'plain'],
    ['', ''],
  ])('%j', (input, expected) => {
    expect(escapeXml(input)).toBe(expected);
    expect(unescapeXml(escapeXml(input))).toBe(input);
  });

  it('any string survives escape then unescape, and the output has no raw markup characters', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (s) => {
        const e = escapeXml(s);
        expect(unescapeXml(e)).toBe(s);
        expect(e).not.toMatch(/[<>"']/);
        expect(e).not.toMatch(/&(?!(?:amp|lt|gt|quot|apos);)/);
      }),
      { numRuns: 500 }
    );
  });
});

describe('sanitiseText and truncate', () => {
  it('replaces control characters, separators and non-characters with a space, and tidies', () => {
    expect(sanitiseText('a\u0000b\tc\nd\r\ne\u0007')).toBe('a b c d e');
    expect(sanitiseText('x y z￾w￿')).toBe('x y z w');
    expect(sanitiseText('  many   spaces \u0085 here ')).toBe('many spaces here');
    expect(sanitiseText('\u0000\u0001')).toBe('');
  });

  it.each([
    ['RLO and PDF', 'evil\u202Efdp.exe\u202C', 'evilfdp.exe'],
    ['LRE, RLE, LRO', '\u202Aa\u202Bb\u202Dc', 'abc'],
    ['isolates U+2066-2069', '\u2066a\u2067b\u2068c\u2069', 'abc'],
    ['LRM and RLM', 'a\u200Eb\u200Fc', 'abc'],
    ['zero-width space, non-joiner, joiner, word joiner', 'a\u200Bb\u200Cc\u200Dd\u2060e', 'abcde'],
    ['BOM (U+FEFF) at the start', '\uFEFFhello', 'hello'],
    ['BOM (U+FEFF) in the middle', 'he\uFEFFllo', 'hello'],
    ['soft hyphen (U+00AD)', 'hy\u00ADphen', 'hyphen'],
    ['only format characters', '\u202E\u200B', ''],
  ])('removes format characters: %s', (_label, input, expected) => {
    expect(sanitiseText(input)).toBe(expected);
  });

  it('replaces a lone surrogate with U+FFFD and keeps valid pairs', () => {
    expect(sanitiseText('a\uD83Db')).toBe('a�b');
    expect(sanitiseText('a\uDE00b')).toBe('a�b');
    expect(sanitiseText('smile \u{1F600} ok')).toBe('smile \u{1F600} ok');
  });

  it('never cuts a surrogate pair, and counts code points', () => {
    const smiles = '\u{1F600}'.repeat(10);
    expect(truncate(smiles, 10)).toBe(smiles);
    const cut = truncate(smiles, 4);
    expect(Array.from(cut)).toEqual(['\u{1F600}', '\u{1F600}', '\u{1F600}', '…']);
    expect(truncate('abc', 3)).toBe('abc');
    expect(truncate('abcd', 3)).toBe('ab…');
    expect(truncate('abc', 0)).toBe('…');
  });

  it('output is always well-formed UTF-16 within the limit, for any input', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), fc.integer({ min: 1, max: 40 }), (s, max) => {
        const out = truncate(sanitiseText(s), max);
        expect(Array.from(out).length).toBeLessThanOrEqual(max);
        expect(out).not.toMatch(/[\p{Cc}\p{Cf}]/u);
        // No lone surrogate survives.
        expect(isWellFormedUtf16(out)).toBe(true);
      }),
      { numRuns: 500 }
    );
  });
});

describe('omniboxSuggestions', () => {
  it('shows open tabs first, then the archive, in the order given, with opaque tokens', () => {
    const rows = omniboxSuggestions('react', [
      tab(7, 'React docs', 'https://react.dev/docs'),
      tab(3, 'Reactive', 'https://example.com/r'),
      page('https://react.dev/learn', 'Learn React', ['docs']),
    ]);
    expect(rows.map((r) => r.content)).toEqual(['tab:7', 'tab:3', 'page:https://react.dev/learn']);
    expect(rows[0]?.description).toContain('<dim>Open tab</dim>');
    expect(rows[2]?.description).toContain('<dim>Saved</dim>');
    expect(rows[2]?.description).toContain('<dim>#docs</dim>');
    expect(rows[0]?.description).toContain('<url>react.dev/docs</url>');
    // The URL is shown, never put in `content`.
    for (const r of rows) expect(r.content).not.toMatch(/^https?:/);
  });

  it('caps the list at 8 by default, honours a smaller limit, and skips workspaces', () => {
    const many = Array.from({ length: 20 }, (_, i) => tab(i + 1, `Tab ${i + 1}`));
    expect(omniboxSuggestions('', many)).toHaveLength(OMNIBOX_LIMIT);
    expect(OMNIBOX_LIMIT).toBe(8);
    expect(omniboxSuggestions('', many, 3)).toHaveLength(3);
    expect(omniboxSuggestions('', many, 0)).toEqual([]);
    const ws: RankedResult = {
      kind: 'workspace',
      key: 'ws:1',
      workspace: { id: '1', name: 'Work', tags: [] },
    };
    expect(omniboxSuggestions('', [ws, tab(1, 'Only')]).map((r) => r.content)).toEqual(['tab:1']);
  });

  it('highlights the query terms, case-insensitively, inside the title only', () => {
    const [row] = omniboxSuggestions('USE effect', [tab(1, 'useEffect cleanup - React')]);
    expect(row?.description).toContain('<match>useEffect</match> cleanup');
    expect(wellFormed(row?.description ?? '')).toBe(true);
  });

  it('a hostile title is escaped, not interpreted', () => {
    const titles = [
      '<script>alert(1)</script>',
      'A & B &amp; C',
      '</dim><url>spoof</url><dim>',
      '"><img src=x onerror=alert(1)>',
      "O'Reilly <match>fake</match>",
      '<![CDATA[ x ]]>',
      '&#60;b&#62;',
    ];
    for (const title of titles) {
      const [row] = omniboxSuggestions('x', [tab(1, title, `https://e.test/?a=1&b=<2>`, [title])]);
      const d = row?.description ?? '';
      expect(wellFormed(d), d).toBe(true);
      // The title text comes back verbatim once unescaped, and no extra tag appeared.
      expect(textOf(d)).toContain(title.replace(/\s+/g, ' '));
      expect(d.match(/<url>/g)).toHaveLength(1);
      expect(d.match(/<dim>/g)).toHaveLength(2); // kind + tags
    }
  });

  it('control characters never reach the dropdown, and an empty title falls back to the URL', () => {
    const [a, b] = omniboxSuggestions('', [
      tab(1, 'two\nlines\u0000here\ttab'),
      tab(2, '   ', 'https://example.com/fallback'),
    ]);
    expect(a?.description).not.toMatch(/\p{Cc}/u);
    expect(textOf(a?.description ?? '')).toContain('two lines here tab');
    expect(textOf(b?.description ?? '')).toContain('example.com/fallback');
  });

  it('truncates long text by code point', () => {
    const long = '\u{1F600}'.repeat(300);
    const [row] = omniboxSuggestions('', [tab(1, long, `https://e.test/${'p'.repeat(500)}`)]);
    const d = row?.description ?? '';
    expect(wellFormed(d)).toBe(true);
    expect(isWellFormedUtf16(d)).toBe(true);
    expect(Array.from(textOf(d)).length).toBeLessThan(300);
    expect(d).toContain('…');
  });

  it('shows suspended and shelved states, and caps the tag list', () => {
    const [t, p] = omniboxSuggestions('', [
      tab(1, 'Sleepy', 'https://e.test/', ['a', 'b', 'c', 'd', 'e', 'f'], true),
      page('https://e.test/s', 'Shelved one', [], true),
    ]);
    expect(t?.description).toContain('<dim>Open tab · suspended</dim>');
    expect(t?.description).toContain('<dim>#a #b #c #d</dim>');
    expect(p?.description).toContain('<dim>Saved · shelved</dim>');
  });

  it('every description is well-formed for arbitrary page text (property)', () => {
    const text = fc.string({ unit: 'binary', maxLength: 300 });
    fc.assert(
      fc.property(text, text, fc.array(text, { maxLength: 6 }), text, (title, url, tags, query) => {
        const rows = omniboxSuggestions(query, [
          tab(1, title, url, tags),
          page(`https://e.test/${url}`, title, tags),
        ]);
        for (const row of rows) {
          expect(wellFormed(row.description), JSON.stringify(row.description)).toBe(true);
          expect(row.description).not.toMatch(/\p{Cc}/u);
          expect(isWellFormedUtf16(row.description)).toBe(true);
        }
      }),
      { numRuns: 400 }
    );
  });
});

describe('tokens', () => {
  it('a page token over 2048 characters is not a token', () => {
    expect(parseToken(`page:${'k'.repeat(2100)}`)).toBeUndefined();
    expect(parseToken(`page:${'k'.repeat(2000)}`)).toBeDefined();
  });

  it('round-trip', () => {
    expect(parseToken(tabToken(42))).toEqual({ kind: 'tab', tabId: 42 });
    expect(parseToken(pageToken('https://e.test/a?b=1#c'))).toEqual({
      kind: 'page',
      key: 'https://e.test/a?b=1#c',
    });
  });

  it.each([
    'tab:0',
    'tab:-1',
    'tab:01',
    'tab:1.5',
    'tab:1e3',
    'tab: 5',
    'tab:5 ',
    'tab:',
    'TAB:5',
    'tab:99999999999999999999999',
    'tab:5:6',
    'page:',
    'Page:x',
    'react hooks',
    '',
    'https://evil.test/',
  ])('%j is not a token (it is text the user typed)', (content) => {
    expect(parseToken(content)).toBeUndefined();
  });
});
