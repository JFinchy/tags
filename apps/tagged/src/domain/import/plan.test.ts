import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_TAG_NAME_LENGTH, normaliseTagName, tagKey } from '../tags/names';
import type { ParsedLink } from './formats';
import { pathTag, planLinks } from './plan';

const plan = (...links: Array<Partial<ParsedLink>>) =>
  planLinks(
    links.map((l) => ({ url: 'https://a.test/', title: '', path: [], ...l })),
    { isPrivate: () => false, now: Date.UTC(2026, 0, 1) }
  );

/** A tag the domain will take as it is, or nothing. */
const validOrNone = (name: string) =>
  name === '' ||
  (normaliseTagName(name) === name &&
    tagKey(name) !== '' &&
    name.length <= MAX_TAG_NAME_LENGTH &&
    !/\p{Cs}/u.test(name));

const nasty = fc
  .array(fc.constantFrom('#', '-', '/', ' ', '\u200b', '\ud800', '😀', 'a', 'É', '\n', '.'), {
    maxLength: 80,
  })
  .map((c) => c.join(''));

describe('names', () => {
  it('any name gives either a valid tag or none', () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(nasty, fc.string({ unit: 'binary' })), { maxLength: 5 }),
        (path) => validOrNone(pathTag(path))
      ),
      { numRuns: 1_000 }
    );
  });

  it('drops a name with nothing left and still imports the link', () => {
    for (const name of ['# #', '-#', '#-#', ' # # # ', '\u200b#']) {
      const { pages } = plan({ path: [name], labels: [name] });
      expect(pages, name).toHaveLength(1);
      expect(pages[0]?.tags, name).toEqual([]);
      expect(pages[0]?.collection, name).toBeUndefined();
    }
  });

  it('never cuts a character in half', () => {
    const [page] = plan({
      title: `${'y'.repeat(999)}😀`,
      note: `${'n'.repeat(9_999)}😀`,
      path: [`${'x'.repeat(59)}😀`],
    }).pages;
    expect(JSON.stringify(page)).not.toMatch(/\\ud[89a-f]/i);
  });
});

describe('credentials', () => {
  it('are stored nowhere: not in titles, notes or names', () => {
    const raw = 'https://user:s3cret@h.test/x';
    const { pages } = plan(
      { url: raw, title: raw },
      {
        url: 'https://bob:s3cret@h.test/y',
        title: `see ${raw} here`,
        note: `mail ftp://me:s3cret@files.test/ or ${raw}`,
        path: [raw],
        labels: ['https:\\\\u:s3cret@h.test'],
      },
      { url: 'HTTPS://u:s3cret@H.test', title: 'HTTPS://u:s3cret@H.test' },
      { url: 'https://h.test/z', title: `${'t'.repeat(1_990)} https://u:s3cret@h.test/` }
    );
    expect(JSON.stringify(pages)).not.toContain('s3cret');
    expect(pages[0]?.title).toBe('https://h.test/x');
    expect(pages[2]?.title).toBe('https://h.test/');
  });

  it('are stripped from addresses without a scheme or with one slash', () => {
    const text =
      '//u:s3cret@h.test https:/u:s3cret@h.test HTTP:\\u:s3cret@h.test \\\\u:p@s3cret@h.test';
    const [page] = plan({ title: text, note: text, path: [text], labels: [text] }).pages;
    expect(JSON.stringify(page)).not.toContain('s3cret');
    expect(page?.note).toBe('//h.test https:/h.test HTTP:\\h.test \\\\h.test');
  });

  it('are stripped from an address inside a kept address’s query, raw or encoded', () => {
    for (const [query, kept] of [
      ['next=https://u:s3cret@h.test/x', 'next=https://h.test/x'],
      ['next=//u:s3cret@h.test', 'next=//h.test'],
      ['a=1&next=https%3A%2F%2Fu%3As3cret%40h.test%2Fx', 'a=1&next=https%3A%2F%2Fh.test%2Fx'],
      ['next=https%3a%2f%2fu:s3cret@h.test#f', 'next=https%3a%2f%2fh.test#f'],
      ['q=1#next=https://u:s3cret@h.test', 'q=1#next=https://h.test'],
    ]) {
      const url = `https://ok.test/p?${query}`;
      const [page] = plan({ url, title: url, note: url }).pages;
      expect(page?.url).toBe(`https://ok.test/p?${kept}`);
      expect(page?.key).not.toContain('s3cret');
      expect(JSON.stringify(page)).not.toContain('s3cret');
    }
  });

  it('leave an address whose query only looks a little like that as it is', () => {
    for (const url of [
      'https://ok.test/?next=https://h.test&email=bob@h.test',
      'https://ok.test/?next=https%3A%2F%2Fh.test%2Fa&email=bob%40h.test',
      'https://ok.test/?next=https%3A%2F%2Fh.test%3Femail%3Dbob%40h.test',
      'https://ok.test/?j={%22u%22:%22https://h.test%22,%22e%22:%22bob@h.test%22}',
      'https://ok.test/?at=10:30@office&to=mailto:bob@h.test',
      'https://ok.test//@bob?q=//@bob',
    ]) {
      expect(plan({ url }).pages[0]?.url).toBe(new URL(url).href);
    }
  });

  it('leave times, ratios and email addresses in text alone', () => {
    const text =
      'At 10:30@office, ratio 3:1@2x, To:bob@h.test, mailto:bob@h.test, C:/me@x, // ask: bob@h.test, a//@bob';
    const [page] = plan({ title: text, note: text }).pages;
    expect(page).toMatchObject({ title: text, note: text });
  });

  it('leaves ordinary text with an @ alone', () => {
    const [page] = plan({ title: 'mail bob@h.test about https://h.test/@bob' }).pages;
    expect(page?.title).toBe('mail bob@h.test about https://h.test/@bob');
  });
});

// A rename past a stored limit is refused (`MAX_TAG_NAME_LENGTH`); an import must not get there.
it('keeps the longest names a file can hold within the stored tag limit', () => {
  // U+0958 and `İ` grow under NFC and lower case.
  for (const long of ['x'.repeat(5_000), '\u0958'.repeat(5_000), '\u0130'.repeat(5_000)]) {
    const { pages } = plan({
      path: [long, `${long}2`, `${long}3`, `${long}4`],
      labels: [long, `session-buddy/${long}/${long}/${long}/${long}`],
    });
    const tags = pages[0]?.tags ?? [];
    expect(tags.length).toBeGreaterThan(1);
    for (const tag of tags) expect(tag.length).toBeLessThanOrEqual(MAX_TAG_NAME_LENGTH);
  }
});
