import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  compileSitePattern,
  globMatch,
  MAX_PATTERN_LENGTH,
  MAX_PATTERN_WILDCARDS,
  parseSitePattern,
  SitePatternError,
  validateSitePattern,
} from './pattern';

const match = (pattern: string, url: string) => compileSitePattern(pattern).test(url);

describe('trailing dots in a pattern host', () => {
  it.each([
    ['secret.test.', 'secret.test'],
    ['secret.test...', 'secret.test'],
    ['*.secret.test./x', '*.secret.test/x'],
    ['https://secret.test.:8080/x', 'secret.test:8080/x'],
  ])('%s is stored as %s', (raw, canonical) => {
    expect(parseSitePattern(raw).canonical).toBe(canonical);
  });

  it('a dotted pattern matches the dotted and undotted URL alike (a private rule cannot fail open)', () => {
    for (const p of ['secret.test.', '*.secret.test.']) {
      expect(match(p, 'https://secret.test./x') || match(p, 'https://a.secret.test./x')).toBe(true);
    }
    expect(match('secret.test.', 'https://secret.test/x')).toBe(true);
    expect(match('secret.test.', 'https://secret.test./x')).toBe(true);
  });

  it('a pattern of only dots is rejected', () => {
    expect(() => parseSitePattern('.')).toThrow(SitePatternError);
  });
});

describe('a literal look-alike of the wildcard placeholder', () => {
  it.each([
    ['zzwildzz.com', 'zzwildzz.com'],
    ['ZZWILDZZ.com', 'zzwildzz.com'],
    ['*.zzwildzz.com', '*.zzwildzz.com'],
    ['a*zzwildzz.com', 'a*zzwildzz.com'],
    ['zzwildzzq.com', 'zzwildzzq.com'],
    ['example.com/zzwildzz', 'example.com/zzwildzz'],
    ['example.com/zzwildzz/*', 'example.com/zzwildzz/*'],
  ])('%s keeps its literal text: %s', (raw, canonical) => {
    expect(parseSitePattern(raw).canonical).toBe(canonical);
  });

  it('zzwildzz.com does not match other .com sites', () => {
    expect(match('zzwildzz.com', 'https://other.com/')).toBe(false);
    expect(match('zzwildzz.com', 'https://zzwildzz.com/')).toBe(true);
  });
});

describe('explicit default ports are scheme-aware, with and without a wildcard', () => {
  it.each([
    ['x.com:443', 'https://x.com/', true],
    ['x.com:443', 'http://x.com/', false],
    ['x.com:80', 'http://x.com/', true],
    ['x.com:80', 'https://x.com/', false],
    ['x.com:443', 'http://x.com:443/', true],
    ['x.com:80', 'https://x.com:80/', true],
    ['*.x.com:443', 'https://a.x.com/', true],
    ['*.x.com:443', 'http://a.x.com/', false],
    ['*.x.com:80', 'http://a.x.com/', true],
    ['*.x.com:80', 'https://a.x.com/', false],
    ['*.x.com:443', 'http://a.x.com:443/', true],
    ['*.x.com:80', 'https://a.x.com:80/', true],
    ['*.x.com:8080', 'https://a.x.com:8080/', true],
    ['*.x.com:8080', 'https://a.x.com/', false],
    ['*.x.com', 'http://a.x.com:99/', true],
    ['x.com/a/*', 'https://x.com/a/b', true],
  ] as const)('%s vs %s -> %s', (pattern, url, expected) => {
    expect(match(pattern, url)).toBe(expected);
  });
});

describe('parseSitePattern', () => {
  it.each([
    ['example.com', 'example.com', null, null],
    ['  Example.COM/  ', 'example.com', null, null],
    ['https://example.com/docs/', 'example.com/docs', null, '/docs'],
    ['localhost:3000', 'localhost:3000', '3000', null],
    ['localhost:03000/app', 'localhost:3000/app', '3000', '/app'],
    ['bücher.de', 'xn--bcher-kva.de', null, null],
    ['*.example.com/docs/*', '*.example.com/docs/*', null, '/docs/*'],
    ['[::1]:8080/admin', '[::1]:8080/admin', '8080', '/admin'],
  ] as const)('%s', (raw, canonical, port, path) => {
    const p = parseSitePattern(raw);
    expect(p.canonical).toBe(canonical);
    expect(p.port).toBe(port);
    expect(p.path).toBe(path);
  });

  it.each([
    '',
    '   ',
    '*',
    '*/docs',
    'example.com?x=1',
    'example.com/#a',
    'user@example.com',
    'exa mple.com',
    'example.com:99999',
    'a'.repeat(MAX_PATTERN_LENGTH + 1),
    `${'a*'.repeat(MAX_PATTERN_WILDCARDS + 1)}.com`,
    'http://',
  ])('rejects %j', (raw) => {
    expect(validateSitePattern(raw).ok).toBe(false);
  });
});

it('rejects a space inside a pattern', () => {
  expect(() => parseSitePattern('example.com/a b')).toThrow(SitePatternError);
});

describe('matching (plain patterns share No Twins semantics)', () => {
  it.each([
    ['example.com', 'https://example.com/', true],
    ['example.com', 'https://www.example.com/x?y#z', true],
    ['example.com', 'https://notexample.com/', false],
    ['example.com', 'https://example.com.evil.net/', false],
    ['example.com', 'http://EXAMPLE.com:8080/', true],
    ['example.com', 'ftp://example.com/', false],
    ['example.com', 'chrome://example.com/', false],
    ['example.com/docs', 'https://example.com/docs', true],
    ['example.com/docs', 'https://example.com/docs/', true],
    ['example.com/docs', 'https://example.com/docs/a/b', true],
    ['example.com/docs', 'https://example.com/docsx', false],
    ['example.com/docs', 'https://www.example.com/docs', false],
    ['example.com/docs', 'https://example.com/other', false],
    ['example.com/Docs', 'https://example.com/docs', false],
    ['example.com/docs/', 'https://example.com/docs', true],
    ['localhost', 'http://localhost:3000/', true],
    ['localhost:3000', 'http://localhost:3000/a', true],
    ['localhost:3000', 'http://localhost:3001/a', false],
    ['localhost:3000', 'http://localhost/a', false],
    ['example.com:443', 'https://example.com/a', true],
    ['example.com:443', 'https://example.com:444/a', false],
    ['bücher.de', 'https://xn--bcher-kva.de/x', true],
    ['xn--bcher-kva.de', 'https://bücher.de/x', true],
    ['[::1]:8080', 'http://[::1]:8080/a', true],
    ['127.0.0.1', 'http://127.0.0.1:5173/', true],
    ['127.0.0.1', 'http://1127.0.0.1/', false],
    ['example.com/a%20b', 'https://example.com/a b', true],
  ] as const)('%s vs %s -> %s', (pattern, url, expected) => {
    expect(match(pattern, url)).toBe(expected);
  });
});

describe('matching wildcards (linear glob matcher)', () => {
  it.each([
    ['*.example.com', 'https://a.example.com/', true],
    ['*.example.com', 'https://a.b.example.com/x', true],
    ['*.example.com', 'https://example.com/', false],
    ['*.example.com', 'https://evilexample.com/', false],
    ['example.com/docs/*', 'https://example.com/docs', true],
    ['example.com/docs/*', 'https://example.com/docs/', true],
    ['example.com/docs/*', 'https://example.com/docs/a/b', true],
    ['example.com/docs/*', 'https://example.com/docsx', false],
    ['example.com/docs/*', 'https://www.example.com/docs/a', false],
    ['example.com/*/edit', 'https://example.com/a/edit', true],
    ['example.com/*/edit', 'https://example.com/a/b/edit/more', true],
    ['example.com/*/edit', 'https://example.com/edit', false],
    ['*.example.com:8080', 'http://a.example.com:8080/', true],
    ['*.example.com:8080', 'http://a.example.com:8081/', false],
    ['*.example.com:8080', 'http://a.example.com/', false],
    ['*.example.com:443', 'https://a.example.com/', true],
    ['*.example.com:443', 'https://a.example.com:444/', false],
    ['*.bücher.de', 'https://shop.xn--bcher-kva.de/', true],
    ['docs.*.com', 'https://docs.acme.com/x', true],
    ['docs.*.com', 'https://docs.acme.org/x', false],
    ['*.example.com', 'https://a.example.com./', true],
    ['*.example.com', 'https://A.EXAMPLE.com../x', true],
    ['example.com/docs/*', 'chrome://example.com/docs/a', false],
    ['example.com/docs/*', 'not a url', false],
  ] as const)('%s vs %s -> %s', (pattern, url, expected) => {
    expect(match(pattern, url)).toBe(expected);
  });
});

describe('trailing-dot and case normalisation of the URL host', () => {
  it.each([
    'https://example.com./',
    'https://EXAMPLE.com/',
    'https://EXAMPLE.COM./x',
    'https://www.example.com../x',
  ])('rule example.com matches %s', (url) => {
    expect(match('example.com', url)).toBe(true);
    expect(match('www.example.com/x', url)).toBe(url.includes('www') && url.endsWith('/x'));
  });
  it('does not turn a different host into a match', () => {
    expect(match('example.com', 'https://example.com.evil.net./')).toBe(false);
  });
});

describe('globMatch', () => {
  it.each([
    ['a*b', 'ab', true],
    ['a*b', 'axxb', true],
    ['a*b', 'axxbc', false],
    ['*', '', true],
    ['**a', 'xa', true],
    ['a*', 'a', true],
    ['*a*b*c', 'xaxbxc', true],
    ['*a*b*c', 'xaxcxb', false],
    ['abc', 'abc', true],
    ['abc', 'abcd', false],
  ] as const)('%s vs %s -> %s', (g, t, expected) => {
    expect(globMatch(g, t)).toBe(expected);
  });
});

describe('hostile patterns cannot hang the matcher', () => {
  const evil = 'a*a*a*a*a*a*a*b.com';
  const host = 'a'.repeat(60);
  it('the reviewer pattern against a 60 character host finishes fast', () => {
    const m = compileSitePattern(evil);
    const start = performance.now();
    expect(m.test(`https://${host}.com/`)).toBe(false);
    expect(performance.now() - start).toBeLessThan(50);
  });
  it('a stored pattern past the caps still matches, and fast', () => {
    const long = `${'a*'.repeat(100)}b.com`;
    expect(() => compileSitePattern(long)).toThrow(SitePatternError);
    const m = compileSitePattern(long, { enforceCaps: false });
    const start = performance.now();
    expect(m.test(`https://${'a'.repeat(200)}.com/`)).toBe(false);
    expect(m.test(`https://${'a'.repeat(200)}b.com/`)).toBe(true);
    expect(performance.now() - start).toBeLessThan(50);
  });
  it('property: matching stays fast for any wildcard-heavy pattern and long text', () => {
    const piece = fc.constantFrom('a', 'b', '*', '.', '/');
    fc.assert(
      fc.property(
        fc.array(piece, { minLength: 1, maxLength: 60 }),
        fc.array(fc.constantFrom('a', 'b'), { maxLength: 300 }),
        (pat, txt) => {
          const start = performance.now();
          globMatch(pat.join(''), txt.join(''));
          expect(performance.now() - start).toBeLessThan(50);
        }
      ),
      { numRuns: 100 }
    );
  });
  it('property: glob agrees with a reference regex on small inputs', () => {
    const piece = fc.constantFrom('a', 'b', '*');
    fc.assert(
      fc.property(
        fc.array(piece, { maxLength: 8 }),
        fc.array(fc.constantFrom('a', 'b'), { maxLength: 8 }),
        (pat, txt) => {
          const re = new RegExp(`^${pat.join('').replace(/\*/g, '.*')}$`);
          expect(globMatch(pat.join(''), txt.join(''))).toBe(re.test(txt.join('')));
        }
      ),
      { numRuns: 300 }
    );
  });
});

describe('specificity inputs', () => {
  it('reports the literal prefix and the wildcard count', () => {
    const plain = compileSitePattern('example.com/docs');
    expect([plain.literalPrefix, plain.wildcards]).toEqual([16, 0]);
    const wild = compileSitePattern('example.com/docs/*');
    expect([wild.literalPrefix, wild.wildcards]).toEqual([17, 1]);
    const sub = compileSitePattern('*.example.com');
    expect([sub.literalPrefix, sub.wildcards]).toEqual([0, 1]);
  });
});

describe('a wildcard beside letters of another alphabet', () => {
  it.each([
    'mün*.de',
    '*ü.de',
    'a.mün*.example',
    'm%C3%BCn*.de',
    'bücher*',
  ])('%s is refused: it would match nothing', (raw) => {
    expect(validateSitePattern(raw)).toMatchObject({ ok: false });
    expect(() => compileSitePattern(raw, { enforceCaps: false })).toThrow(SitePatternError);
  });

  it.each([
    ['*.münchen.de', 'https://a.münchen.de/', true],
    ['münchen.*', 'https://münchen.de/', true],
    ['münchen.de/mün*', 'https://münchen.de/münster', true],
    ['xn--*.de', 'https://münchen.de/', true],
  ] as const)('%s still works', (raw, url, expected) => {
    expect(match(raw, url)).toBe(expected);
  });
});
