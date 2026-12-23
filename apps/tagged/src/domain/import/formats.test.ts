import { describe, expect, it } from 'vitest';
import { MAX_IMPORT_BYTES, parseImport } from './formats';
import { MAX_IMPORT_LINKS, pathTag, planLinks } from './plan';

// All fixtures are invented.
const plan = (text: string, isPrivate: (url: string) => boolean = () => false) => {
  const parsed = parseImport(text);
  if (!parsed.ok) throw new Error(parsed.error);
  return {
    format: parsed.format,
    ...planLinks(parsed.links, { isPrivate, now: 2_000_000_000_000 }),
  };
};
const brief = (text: string) => plan(text).pages.map((p) => [p.url, p.title, p.tags]);

describe('OneTab', () => {
  it('reads "URL | Title" lines; a blank line ends a group; Windows line ends and a BOM', () => {
    const text =
      '﻿https://a.test/x | First | with a bar\r\nhttps://b.test/ | B\r\n\r\n\r\nhttps://c.test/\r\n';
    expect(plan(text).format).toBe('onetab');
    expect(brief(text)).toEqual([
      ['https://a.test/x', 'First | with a bar', ['onetab/group-1']],
      ['https://b.test/', 'B', ['onetab/group-1']],
      ['https://c.test/', 'https://c.test/', ['onetab/group-2']],
    ]);
  });

  it('uses one tag for a single group', () => {
    expect(brief('https://a.test/ | A')).toEqual([['https://a.test/', 'A', ['onetab']]]);
  });
});

describe('Toby', () => {
  const card = { title: 'Page title', customTitle: 'My name', url: 'https://a.test/' };
  it('reads lists of cards, preferring the custom title, keeping the description as a note', () => {
    const text = JSON.stringify({
      version: 3,
      lists: [{ title: 'Read later', cards: [{ ...card, customDescription: 'why' }] }],
    });
    const out = plan(text);
    expect(out.format).toBe('toby');
    expect(out.pages[0]).toMatchObject({ title: 'My name', tags: ['Read-later'], note: 'why' });
  });

  it('reads groups of lists, with labels as more tags', () => {
    const text = JSON.stringify({
      groups: [
        { name: 'Work', lists: [{ title: 'Docs', labelIds: ['l1', 'gone'], cards: [card] }] },
      ],
      labels: { l1: { title: 'urgent' } },
    });
    expect(brief(text)).toEqual([['https://a.test/', 'My name', ['Work/Docs', 'urgent']]]);
  });
});

describe('Session Buddy', () => {
  const at = Date.UTC(2021, 4, 1);
  it('reads collections > folders > links, with the collection date', () => {
    const text = JSON.stringify({
      collections: [
        {
          title: 'Trip',
          created: at,
          folders: [
            { links: [{ url: 'https://a.test/', title: 'A' }] },
            { title: 'Hotels', links: [{ url: 'https://b.test/', title: 'B' }] },
          ],
        },
      ],
    });
    const out = plan(text);
    expect(out.format).toBe('session-buddy');
    expect(out.pages.map((p) => [p.tags, p.createdAt])).toEqual([
      [['Trip'], at],
      [['Trip/Hotels'], at],
    ]);
  });

  it('reads the older sessions > windows > tabs shape and skips incognito windows', () => {
    const text = JSON.stringify({
      sessions: [
        {
          windows: [
            { tabs: [{ url: 'https://a.test/' }] },
            { incognito: true, tabs: [{ url: 'https://secret.test/' }] },
          ],
        },
      ],
    });
    const out = plan(text);
    expect(out.pages.map((p) => p.url)).toEqual(['https://a.test/']);
    expect(out.pages[0]?.tags).toEqual(['session-buddy/collection-1']);
    expect(out.skipped.private).toBe(1);
  });

  it('reads CSV with quoted commas, quotes and line breaks', () => {
    const text =
      'Collection,Folder,Title,URL,favIconUrl\r\nTrip,Hotels,"A, ""B""\r\nC",https://a.test/,\r\n';
    expect(plan(text).format).toBe('session-buddy');
    expect(brief(text)).toEqual([['https://a.test/', 'A, "B" C', ['Trip/Hotels']]]);
  });

  it('reads indented groups and title/URL pairs', () => {
    const text = 'Trip\n  Hotels\n    Nice place\n    https://a.test/\n\n    https://b.test/\n';
    expect(plan(text).format).toBe('session-buddy');
    expect(brief(text)).toEqual([
      ['https://a.test/', 'Nice place', ['Trip/Hotels']],
      ['https://b.test/', 'https://b.test/', ['Trip/Hotels']],
    ]);
    expect(brief('A title\nhttps://c.test/\n\nB title\nhttps://d.test/')).toEqual([
      ['https://c.test/', 'A title', []],
      ['https://d.test/', 'B title', []],
    ]);
  });
});

describe('Tabox', () => {
  const collection = (name: string, parentId?: string) => ({
    uid: `c-${name}`,
    name,
    createdOn: Date.UTC(2022, 0, 1),
    ...(parentId ? { parentId } : {}),
    chromeGroups: [{ id: 7, uid: 'g1', title: 'Refs' }],
    tabs: [
      { url: `https://${name}.test/`, title: name, groupId: -1 },
      { url: `https://${name}.test/g`, title: 'g', groupId: 7, groupUid: 'g1' },
    ],
  });

  it('reads a full export: folder / collection / group', () => {
    const text = JSON.stringify({
      type: 'full_export',
      folders: [{ uid: 'f1', name: 'Work', type: 'folder' }],
      collections: [collection('api', 'f1'), collection('misc')],
    });
    const out = plan(text);
    expect(out.format).toBe('tabox');
    expect(out.pages.map((p) => p.tags)).toEqual([
      ['Work/api'],
      ['Work/api/Refs'],
      ['misc'],
      ['misc/Refs'],
    ]);
  });

  it('reads a folder export, one collection, and an array of them', () => {
    for (const data of [
      { type: 'folder', folder: { uid: 'f', name: 'F' }, collections: [collection('a')] },
      collection('a'),
      [collection('a')],
    ]) {
      const out = plan(JSON.stringify(data));
      expect(out.format).toBe('tabox');
      expect(out.pages).toHaveLength(2);
    }
  });
});

describe('untrusted input', () => {
  it('keeps only web pages and counts the rest by reason', () => {
    const urls = [
      'chrome://settings',
      'chrome-extension://abc/x.html',
      'about:blank',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' data:text/html,<script>1</script>',
      'ftp://a.test/',
      'not a url',
      `https://a.test/${'x'.repeat(9000)}`,
      'https://ok.test/',
    ];
    const out = plan(JSON.stringify({ links: urls.map((url) => ({ url })) }));
    expect(out.pages.map((p) => p.url)).toEqual(['https://ok.test/']);
    expect(out.skipped).toMatchObject({
      browser: 3,
      file: 1,
      javascript: 2,
      data: 1,
      other: 1,
      invalid: 1,
      tooLong: 1,
    });
  });

  it('never carries a private address or credentials into the plan', () => {
    const out = plan('https://bank.test/account | Money\nhttps://user:pw@a.test/ | A', (url) =>
      url.includes('bank.test')
    );
    expect(JSON.stringify(out)).not.toContain('bank');
    expect(out.skipped.private).toBe(1);
    expect(out.pages.map((p) => p.url)).toEqual(['https://a.test/']);
  });

  it('is not moved by prototype keys', () => {
    const text =
      '{"__proto__":{"x":1},"lists":[{"title":"__proto__","labelIds":["constructor"],' +
      '"cards":[{"url":"https://a.test/","title":"constructor","__proto__":1}]}],"labels":{}}';
    expect(brief(text)).toEqual([['https://a.test/', 'constructor', ['__proto__']]]);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('flattens markup-like, multi-line and huge titles to one capped line of text', () => {
    const [page] = plan(
      JSON.stringify({
        links: [{ url: 'https://a.test/', title: `<img src=x onerror=1>\n‮${'y'.repeat(5000)}` }],
      })
    ).pages;
    expect(page?.title.startsWith('<img src=x onerror=1> y')).toBe(true);
    expect(page?.title).toHaveLength(1000);
    expect(page?.title).not.toContain('‮');
  });

  it('makes nested tag names of at most three levels', () => {
    expect(pathTag(['a', 'b/c', '#d e', 'f'])).toBe('a/b-c/d-e');
    expect(pathTag([' / ', '', 'x'])).toBe('x');
    expect(pathTag(['z'.repeat(500)]).length).toBeLessThanOrEqual(60);
  });

  it('refuses broken JSON, unknown shapes, nothing at all and more than 20 MB', () => {
    expect(parseImport('{"lists": [')).toEqual({ ok: false, error: 'broken-json' });
    expect(parseImport('{"a": 1}')).toEqual({ ok: false, error: 'unknown-format' });
    expect(parseImport('just words')).toEqual({ ok: false, error: 'unknown-format' });
    expect(parseImport('  \r\n ')).toEqual({ ok: false, error: 'empty' });
    expect(parseImport('a'.repeat(MAX_IMPORT_BYTES + 1))).toEqual({
      ok: false,
      error: 'too-large',
    });
    expect(parseImport('é'.repeat(MAX_IMPORT_BYTES / 2 + 1))).toEqual({
      ok: false,
      error: 'too-large',
    });
    expect(parseImport(`[${'['.repeat(200_000)}`)).toEqual({ ok: false, error: 'broken-json' });
  });

  it('follows the chosen format over the detected one', () => {
    const json = JSON.stringify({ lists: [] });
    expect(parseImport(json, 'tabox')).toEqual({ ok: false, error: 'unknown-format' });
    const chosen = parseImport('https://a.test/', 'onetab');
    expect(chosen.ok && chosen.format).toBe('onetab');
  });

  it('stops at 20,000 pages and says how many were left out', () => {
    const text = Array.from({ length: MAX_IMPORT_LINKS + 3 }, (_, i) => `https://a.test/${i}`);
    const out = plan(text.join('\n'));
    expect(out.pages).toHaveLength(MAX_IMPORT_LINKS);
    expect(out.skipped.overLimit).toBe(3);
  });
});

describe('every container is read or counted (B5)', () => {
  const at = (n: string) => ({ url: `https://${n}.test/` });
  const read = (data: unknown) => {
    const parsed = parseImport(JSON.stringify(data));
    return parsed.ok
      ? { links: parsed.links.map((l) => l.url), unreadable: parsed.unreadable }
      : parsed.error;
  };
  const a = 'https://a.test/';
  const b = 'https://b.test/';

  it('refuses a JSON file that yields no links, never a silent nothing', () => {
    for (const data of [
      { lists: [{ title: 'a', tabs: [at('a')] }] },
      { lists: [] },
      { collections: [], sessions: [] },
      [{ uid: '1', name: 'x', tabs: [] }],
    ]) {
      expect(read(data), JSON.stringify(data)).toBe('unknown-format');
    }
  });

  it('reads Toby lists AND groups', () => {
    const group = { name: 'g', lists: [{ title: 'b', cards: [at('b')] }] };
    expect(read({ lists: [{ title: 'a', cards: [at('a')] }], groups: [group] })).toEqual({
      links: [a, b],
      unreadable: 0,
    });
    expect(read({ lists: [], groups: [group] })).toEqual({ links: [b], unreadable: 0 });
  });

  it('reads Session Buddy collections AND sessions, folders AND links', () => {
    expect(read({ collections: [], sessions: [{ windows: [{ tabs: [at('b')] }] }] })).toEqual({
      links: [b],
      unreadable: 0,
    });
    expect(
      read({
        collections: [{ name: 'c', folders: [], links: [at('a')] }],
        sessions: [{ tabs: [at('b')] }],
      })
    ).toEqual({ links: [a, b], unreadable: 0 });
    expect(read({ folders: [{ links: [at('a')] }], links: [at('b')] })).toEqual({
      links: [a, b],
      unreadable: 0,
    });
  });

  it('counts what it cannot read', () => {
    const cards = [at('a')];
    const tobyBad = {
      lists: [{ title: 'ok', cards }, { title: 'no cards' }, 7, { cards, tabs: [at('z')] }],
      groups: [{ name: 'no lists', cards }],
    };
    expect(read(tobyBad)).toEqual({ links: [a, a], unreadable: 4 });
    expect(
      read([
        { uid: '1', name: 'x', tabs: [at('a')] },
        { uid: '2', name: 'y', items: [at('b')] },
      ])
    ).toEqual({ links: [a], unreadable: 1 });
    expect(
      read({ type: 'full_export', collections: [{ tabs: [at('a')] }, { name: 'bare' }] })
    ).toEqual({ links: [a], unreadable: 1 });
    expect(
      read({
        collections: [
          { folders: [{ links: [at('a')] }, { folders: [{ links: [at('z')] }] }] },
          { name: 'bare' },
          'junk',
        ],
      })
    ).toEqual({ links: [a], unreadable: 3 });
  });

  it('counts containers beside the ones the reader looks into', () => {
    const lists = [{ title: 'a', cards: [at('a')] }];
    for (const key of ['cards', 'collections']) {
      expect(read({ lists, [key]: [at('z')] }), key).toEqual({ links: [a], unreadable: 1 });
    }
    const single = { uid: '1', name: 'x', tabs: [at('a')] };
    expect(read({ ...single, collections: [{ tabs: [at('z')] }] })).toEqual({
      links: [a],
      unreadable: 1,
    });
    // Toby's label table and Tabox's groups are not containers of links.
    expect(read({ lists, labels: [{ title: 'l' }] })).toEqual({ links: [a], unreadable: 0 });
    expect(read({ ...single, chromeGroups: [{ uid: 'g' }] })).toEqual({
      links: [a],
      unreadable: 0,
    });
  });
});

describe('text formats are not mistaken for each other (N7)', () => {
  it('does not call a plain URL list OneTab', () => {
    const parsed = parseImport('https://a.test/\nhttps://b.test/\n');
    expect(parsed.ok && parsed.format).toBe('session-buddy');
    expect(brief('https://a.test/\nhttps://b.test/\n').map((p) => p[2])).toEqual([[], []]);
  });

  const unknown = { ok: false, error: 'unknown-format' };

  it('refuses OneTab’s "URL | Title" lines when Session Buddy is chosen', () => {
    for (const text of ['https://a.test/ | A', 'https://a.test/ | A\nhttps://b.test/ | B']) {
      expect(parseImport(text, 'session-buddy'), text).toEqual(unknown);
    }
    // A page whose title looks like that, above its address, is still a title.
    const parsed = parseImport('https://a.test/ | Home\nhttps://a.test/', 'session-buddy');
    expect(parsed.ok && parsed.links.map((l) => [l.url, l.title])).toEqual([
      ['https://a.test/', 'https://a.test/ | Home'],
    ]);
  });

  it('never reads a semicolon or tab CSV as pages', () => {
    for (const text of [
      'url;title\nhttps://a.test/;A\n',
      '"URL";"Title"\n"https://a.test/";"A"\n',
      'url;\nhttps://a.test/;\n',
      'title\turl\nA\thttps://a.test/\n',
    ]) {
      for (const format of [undefined, 'session-buddy', 'onetab'] as const) {
        expect(parseImport(text, format), `${format} ${text}`).toEqual(unknown);
      }
    }
  });

  it('reads a one-column "url" CSV without its header, commas and all', () => {
    expect(brief('url\nhttps://a.test/@1,2\n"https://b.test/"\n')).toEqual([
      ['https://a.test/@1,2', 'https://a.test/@1,2', []],
      ['https://b.test/', 'https://b.test/', []],
    ]);
    expect(plan('url\nhttps://a.test/\n').skipped.invalid).toBe(0);
    expect(parseImport('url\nhttps://a.test/\n', 'onetab')).toEqual(unknown);
  });

  it('refuses a CSV when OneTab is chosen', () => {
    expect(parseImport('url,title\nhttps://a.test/,A\n', 'onetab')).toEqual({
      ok: false,
      error: 'unknown-format',
    });
  });
});
