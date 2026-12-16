import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { normalizeUrlForMatch, type UrlMatchStrategy } from './url-matching.js';

const STRICT: UrlMatchStrategy = { ignorePath: false, ignoreQueryString: false, ignoreHash: false };
// No Twins' shipped default (see core's defaultMatchStrategy()).
const DEFAULT: UrlMatchStrategy = { ignorePath: false, ignoreQueryString: false, ignoreHash: true };
const IGNORE_ALL: UrlMatchStrategy = {
  ignorePath: true,
  ignoreQueryString: true,
  ignoreHash: true,
};
const NO_PATH: UrlMatchStrategy = { ignorePath: true, ignoreQueryString: false, ignoreHash: false };
const NO_QUERY: UrlMatchStrategy = {
  ignorePath: false,
  ignoreQueryString: true,
  ignoreHash: false,
};
const NO_HASH: UrlMatchStrategy = DEFAULT;

const norm = normalizeUrlForMatch;

/** Asserts a and b are the same page (or not) under a strategy. */
function same(a: string, b: string, s: UrlMatchStrategy): boolean {
  return norm(a, s) === norm(b, s);
}

describe('normalizeUrlForMatch: strategies on the same URL', () => {
  const url = 'https://Example.com/Docs/Page/?q=1&r=2#/section';

  it.each([
    ['strict', STRICT, 'https://example.com/Docs/Page?q=1&r=2#/section'],
    ['default (ignore hash)', DEFAULT, 'https://example.com/Docs/Page?q=1&r=2'],
    ['ignore path only', NO_PATH, 'https://example.com?q=1&r=2#/section'],
    ['ignore query only', NO_QUERY, 'https://example.com/Docs/Page#/section'],
    ['ignore everything', IGNORE_ALL, 'https://example.com'],
  ])('%s', (_name, strategy, expected) => {
    expect(norm(url, strategy)).toBe(expected);
  });

  it('every strategy keeps protocol and hostname', () => {
    for (const s of [STRICT, DEFAULT, NO_PATH, NO_QUERY, IGNORE_ALL]) {
      expect(norm(url, s).startsWith('https://example.com')).toBe(true);
    }
  });

  it('different protocols are different pages under every strategy', () => {
    expect(same('http://example.com/', 'https://example.com/', IGNORE_ALL)).toBe(false);
  });

  it('different hosts are different pages under every strategy', () => {
    expect(same('https://a.example.com/', 'https://b.example.com/', IGNORE_ALL)).toBe(false);
  });
});

describe('normalizeUrlForMatch: trailing slash, root path, case', () => {
  it.each([
    ['https://example.com', 'https://example.com/', true],
    ['https://example.com/a', 'https://example.com/a/', true],
    ['https://example.com/a/b', 'https://example.com/a/b/', true],
    ['https://example.com/a', 'https://example.com/b', false],
    ['https://example.com/a/', 'https://example.com/a/b', false],
  ])('%s vs %s duplicate=%s', (a, b, expected) => {
    expect(same(a, b, STRICT)).toBe(expected);
  });

  it('root path normalises to nothing after the host', () => {
    expect(norm('https://example.com/', STRICT)).toBe('https://example.com');
  });

  it('a trailing slash before the query is dropped but the query stays', () => {
    expect(norm('https://example.com/a/?x=1', STRICT)).toBe('https://example.com/a?x=1');
    expect(norm('https://example.com/?x=1', STRICT)).toBe('https://example.com?x=1');
  });

  it('host and scheme are case-insensitive; path is case-sensitive', () => {
    expect(same('HTTPS://EXAMPLE.COM/a', 'https://example.com/a', STRICT)).toBe(true);
    expect(same('https://example.com/Path', 'https://example.com/path', STRICT)).toBe(false);
  });

  it('query and hash are case-sensitive', () => {
    expect(same('https://example.com/?Q=1', 'https://example.com/?q=1', STRICT)).toBe(false);
    expect(same('https://example.com/#A', 'https://example.com/#a', STRICT)).toBe(false);
  });

  it('resolves dot segments the way the URL parser does', () => {
    expect(same('https://example.com/a/../b', 'https://example.com/b', STRICT)).toBe(true);
    expect(same('https://example.com/a/./b', 'https://example.com/a/b', STRICT)).toBe(true);
  });

  it('only one trailing slash is removed (characterisation)', () => {
    // "/a//" is a different path from "/a/" to servers, and this keeps it so.
    expect(norm('https://example.com/a//', STRICT)).toBe('https://example.com/a/');
    expect(norm('https://example.com//', STRICT)).toBe('https://example.com/');
    expect(same('https://example.com//', 'https://example.com/', STRICT)).toBe(false);
  });
});

describe('normalizeUrlForMatch: ports', () => {
  it.each([
    ['https://example.com:443/a', 'https://example.com/a'],
    ['http://example.com:80/a', 'http://example.com/a'],
    ['https://example.com/a', 'https://example.com:443/a'],
  ])('default port is the same page: %s ~ %s', (a, b) => {
    expect(same(a, b, STRICT)).toBe(true);
  });

  it('a default port of the OTHER scheme is a real port', () => {
    expect(same('http://example.com:443/', 'http://example.com/', STRICT)).toBe(false);
    expect(same('https://example.com:80/', 'https://example.com/', STRICT)).toBe(false);
    expect(norm('http://example.com:443/', STRICT)).toBe('http://example.com:443');
  });

  it('localhost:3000 and localhost:3001 are different pages', () => {
    expect(same('http://localhost:3000/', 'http://localhost:3001/', STRICT)).toBe(false);
    expect(same('http://localhost:3000/', 'http://localhost/', STRICT)).toBe(false);
    expect(same('http://localhost:3000/', 'http://localhost:3000', STRICT)).toBe(true);
  });

  it('example.com:8443 and example.com are different pages', () => {
    expect(same('https://example.com:8443/a', 'https://example.com/a', STRICT)).toBe(false);
  });

  it('a non-default port is part of the key under every strategy', () => {
    expect(norm('http://localhost:3000/x?y#z', IGNORE_ALL)).toBe('http://localhost:3000');
    for (const s of [STRICT, DEFAULT, NO_PATH, NO_QUERY, IGNORE_ALL]) {
      expect(same('http://localhost:3000/x', 'http://localhost:3001/x', s)).toBe(false);
    }
  });

  it('IPv6 keeps a non-default port', () => {
    expect(norm('https://[::1]:8080/x', STRICT)).toBe('https://[::1]:8080/x');
    expect(same('https://[::1]:8080/', 'https://[::1]:8081/', STRICT)).toBe(false);
  });
});

describe('normalizeUrlForMatch: www. and host forms', () => {
  it('www. is NOT stripped: www.example.com and example.com are different pages', () => {
    expect(same('https://www.example.com/', 'https://example.com/', STRICT)).toBe(false);
  });

  it('www. match is case-insensitive in the host', () => {
    expect(same('https://WWW.example.com/', 'https://www.example.com/', STRICT)).toBe(true);
  });

  it('a trailing-dot FQDN is a different key from the bare host (characterisation)', () => {
    expect(same('https://example.com./a', 'https://example.com/a', STRICT)).toBe(false);
  });

  it('userinfo is ignored', () => {
    expect(same('https://user:pass@example.com/a', 'https://example.com/a', STRICT)).toBe(true);
    expect(norm('https://user:pass@example.com/a', STRICT)).not.toContain('pass');
  });

  it('IPv4 hosts', () => {
    expect(norm('http://127.0.0.1:80/x/', STRICT)).toBe('http://127.0.0.1/x');
    expect(same('http://127.0.0.1/', 'http://localhost/', STRICT)).toBe(false);
  });

  it('IPv4 shorthand is canonicalised by the parser', () => {
    expect(same('http://2130706433/', 'http://127.0.0.1/', STRICT)).toBe(true);
    expect(same('http://0x7f.1/', 'http://127.0.0.1/', STRICT)).toBe(true);
  });

  it('IPv6 hosts keep brackets and are lower-cased/compressed', () => {
    expect(norm('https://[2001:DB8::1]/a', STRICT)).toBe('https://[2001:db8::1]/a');
    expect(same('https://[2001:db8:0:0:0:0:0:1]/', 'https://[2001:db8::1]/', STRICT)).toBe(true);
  });

  it('IDN hosts compare by their punycode form', () => {
    expect(norm('https://münchen.de/', STRICT)).toBe('https://xn--mnchen-3ya.de');
    expect(same('https://münchen.de/', 'https://xn--mnchen-3ya.de/', STRICT)).toBe(true);
    expect(same('https://MÜNCHEN.de/', 'https://münchen.de/', STRICT)).toBe(true);
  });

  it('visually similar IDN hosts are distinct', () => {
    // Cyrillic "а" (U+0430) vs Latin "a".
    expect(same('https://exаmple.com/', 'https://example.com/', STRICT)).toBe(false);
  });
});

describe('normalizeUrlForMatch: query strings', () => {
  it('an empty "?" is dropped', () => {
    expect(same('https://example.com/a?', 'https://example.com/a', STRICT)).toBe(true);
  });

  it('a "?" with only an empty value is kept', () => {
    expect(same('https://example.com/a?x=', 'https://example.com/a', STRICT)).toBe(false);
  });

  it('param order matters (characterisation: false negatives are safe, nothing is closed)', () => {
    expect(same('https://example.com/?a=1&b=2', 'https://example.com/?b=2&a=1', STRICT)).toBe(
      false
    );
  });

  it('duplicate params are compared literally', () => {
    expect(same('https://example.com/?a=1&a=2', 'https://example.com/?a=1&a=2', STRICT)).toBe(true);
    expect(same('https://example.com/?a=1&a=2', 'https://example.com/?a=2&a=1', STRICT)).toBe(
      false
    );
    expect(same('https://example.com/?a=1&a=1', 'https://example.com/?a=1', STRICT)).toBe(false);
  });

  it('ignoreQueryString collapses different queries', () => {
    expect(same('https://example.com/a?x=1', 'https://example.com/a?x=2', NO_QUERY)).toBe(true);
    expect(same('https://example.com/a?x=1', 'https://example.com/b?x=1', NO_QUERY)).toBe(false);
  });

  it('"+" and "%20" in a query are not unified', () => {
    expect(same('https://example.com/?q=a+b', 'https://example.com/?q=a%20b', STRICT)).toBe(false);
  });
});

describe('normalizeUrlForMatch: hash fragments', () => {
  it('ignoreHash drops the fragment', () => {
    expect(same('https://example.com/a#one', 'https://example.com/a#two', NO_HASH)).toBe(true);
  });

  it('strict keeps the fragment', () => {
    expect(same('https://example.com/a#one', 'https://example.com/a#two', STRICT)).toBe(false);
  });

  it('an empty "#" is dropped', () => {
    expect(same('https://example.com/a#', 'https://example.com/a', STRICT)).toBe(true);
  });

  it('hash-routed apps are distinguished when the hash is not ignored', () => {
    const inbox = 'https://mail.example.com/#/inbox';
    const sent = 'https://mail.example.com/#/sent';
    expect(same(inbox, sent, STRICT)).toBe(false);
    expect(norm(inbox, STRICT)).toBe('https://mail.example.com#/inbox');
  });

  it('hash-routed apps collapse under the shipped default (ignoreHash: true)', () => {
    // This is a settings choice, not a bug: users override it per site.
    expect(
      same('https://mail.example.com/#/inbox', 'https://mail.example.com/#/sent', DEFAULT)
    ).toBe(true);
  });

  it('the hash comes after the query', () => {
    expect(norm('https://example.com/a?x=1#h', STRICT)).toBe('https://example.com/a?x=1#h');
  });
});

describe('normalizeUrlForMatch: percent-encoding', () => {
  it('spaces are encoded by the parser', () => {
    expect(same('https://example.com/a b', 'https://example.com/a%20b', STRICT)).toBe(true);
  });

  it('already-encoded paths are left alone', () => {
    expect(norm('https://example.com/a%20b', STRICT)).toBe('https://example.com/a%20b');
  });

  it('unicode in the path is encoded', () => {
    expect(same('https://example.com/é', 'https://example.com/%C3%A9', STRICT)).toBe(true);
  });

  it('hex case in escapes is NOT unified (characterisation)', () => {
    expect(same('https://example.com/%c3%a9', 'https://example.com/%C3%A9', STRICT)).toBe(false);
  });

  it('encoded unreserved characters are NOT decoded (characterisation)', () => {
    expect(same('https://example.com/%7Euser', 'https://example.com/~user', STRICT)).toBe(false);
  });

  it('an encoded slash is not a path separator', () => {
    expect(same('https://example.com/a%2Fb', 'https://example.com/a/b', STRICT)).toBe(false);
  });
});

describe('normalizeUrlForMatch: non-http and unparseable input', () => {
  it.each([
    ['chrome://extensions/', 'chrome://extensions'],
    ['chrome-extension://abcdef/popup.html', 'chrome-extension://abcdef/popup.html'],
    ['file:///Users/a/b.txt', 'file:///Users/a/b.txt'],
    ['about:blank', 'about://blank'],
    ['data:text/plain,hi', 'data://text/plain,hi'],
    ['javascript:alert(1)', 'javascript://alert(1)'],
  ])('%s -> %s (strict; characterisation of the current format)', (input, expected) => {
    expect(norm(input, STRICT)).toBe(expected);
  });

  it('distinct chrome:// pages stay distinct', () => {
    expect(same('chrome://settings/', 'chrome://extensions/', STRICT)).toBe(false);
    expect(same('chrome://settings/', 'chrome://settings', STRICT)).toBe(true);
  });

  it('distinct extension pages stay distinct unless ignorePath', () => {
    const a = 'chrome-extension://abc/a.html';
    const b = 'chrome-extension://abc/b.html';
    expect(same(a, b, STRICT)).toBe(false);
    expect(same(a, b, IGNORE_ALL)).toBe(true);
  });

  // QUESTIONABLE (left as is): with ignorePath, host-less schemes collapse to
  // a bare "scheme://", so every data:/file:/about: URL looks identical.
  // Unreachable in No Twins, which only dedupes http(s) tabs (isHttpUrl guard
  // in background.ts), but a trap for future callers.
  it('CURRENT behaviour: host-less schemes all collide under ignorePath', () => {
    expect(same('file:///a.txt', 'file:///b.txt', IGNORE_ALL)).toBe(true);
    expect(same('data:text/plain,a', 'data:text/plain,b', IGNORE_ALL)).toBe(true);
  });

  it.each([
    [''],
    ['   '],
    ['not a url'],
    ['example.com/path'],
    ['//example.com'],
    ['http://'],
    ['https://exa mple.com/'],
  ])('returns the input unchanged for unparseable %j', (input) => {
    expect(norm(input, STRICT)).toBe(input);
  });

  it('does not trim whitespace of otherwise valid URLs differently from the parser', () => {
    expect(same('  https://example.com/a  ', 'https://example.com/a', STRICT)).toBe(true);
  });
});

describe('normalizeUrlForMatch: hash routes and tracking params', () => {
  it('a "?" inside a hash route is part of the hash, not the query', () => {
    const a = 'https://app.example.com/#/a?b=1';
    const b = 'https://app.example.com/#/a?b=2';
    expect(same(a, b, STRICT)).toBe(false);
    expect(same(a, b, NO_PATH)).toBe(false);
    expect(same(a, b, NO_QUERY)).toBe(false); // ignoreQueryString does not touch hash routes
    expect(same(a, b, DEFAULT)).toBe(true);
    expect(same(a, b, IGNORE_ALL)).toBe(true);
    expect(norm(a, STRICT)).toBe('https://app.example.com#/a?b=1');
  });

  it('hash routes with nested slashes compare literally', () => {
    expect(same('https://x.com/#/a/b/', 'https://x.com/#/a/b', STRICT)).toBe(false);
    expect(same('https://x.com/#/a/b', 'https://x.com/#/a/c', STRICT)).toBe(false);
  });

  it('ignoreQueryString drops the real query but keeps hash-routed params', () => {
    const a = 'https://app.example.com/?real=1#/a?b=1';
    const b = 'https://app.example.com/?real=2#/a?b=1';
    const c = 'https://app.example.com/?real=1#/a?b=2';
    expect(same(a, b, NO_QUERY)).toBe(true);
    expect(same(a, c, NO_QUERY)).toBe(false);
  });

  // Intended for now: tracking params are real query params. Stripping
  // utm_*, fbclid and friends is a later Tagged decision (it would need a
  // user-facing setting), so No Twins keeps these tabs distinct.
  it('utm_* params are NOT stripped', () => {
    const plain = 'https://example.com/post';
    const tracked = 'https://example.com/post?utm_source=news&utm_medium=email';
    expect(same(plain, tracked, STRICT)).toBe(false);
    expect(same(plain, tracked, DEFAULT)).toBe(false);
    expect(same(plain, tracked, NO_QUERY)).toBe(true);
  });
});

describe('normalizeUrlForMatch: pairs that must stay distinct (§7.16.7)', () => {
  // Pairs that are different pages. `mergedBy` lists the strategies that are
  // MEANT to merge them; under every other strategy they must stay distinct.
  const ALL = { STRICT, DEFAULT, NO_PATH, NO_QUERY, IGNORE_ALL };
  const table: Array<[string, string, string, Array<keyof typeof ALL>]> = [
    ['different path', 'https://x.com/a', 'https://x.com/b', ['NO_PATH', 'IGNORE_ALL']],
    ['path vs root', 'https://x.com/a', 'https://x.com/', ['NO_PATH', 'IGNORE_ALL']],
    ['different query', 'https://x.com/?a=1', 'https://x.com/?a=2', ['NO_QUERY', 'IGNORE_ALL']],
    ['query vs none', 'https://x.com/?a=1', 'https://x.com/', ['NO_QUERY', 'IGNORE_ALL']],
    ['different hash', 'https://x.com/#a', 'https://x.com/#b', ['DEFAULT', 'IGNORE_ALL']],
    [
      'double trailing slash vs none',
      'https://x.com/a//',
      'https://x.com/a',
      ['NO_PATH', 'IGNORE_ALL'],
    ],
    ['scheme', 'http://x.com/a', 'https://x.com/a', []],
    ['host', 'https://x.com/a', 'https://y.com/a', []],
    ['subdomain', 'https://x.com/a', 'https://www.x.com/a', []],
    ['port', 'http://localhost:3000/a', 'http://localhost:3001/a', []],
    ['port vs default', 'http://x.com:8080/a', 'http://x.com/a', []],
    ['wrong-scheme default port', 'http://x.com:443/a', 'http://x.com/a', []],
    ['encoded slash', 'https://x.com/a%2Fb', 'https://x.com/a/b', ['NO_PATH', 'IGNORE_ALL']],
    ['path case', 'https://x.com/A', 'https://x.com/a', ['NO_PATH', 'IGNORE_ALL']],
    [
      'query param order',
      'https://x.com/?a=1&b=2',
      'https://x.com/?b=2&a=1',
      ['NO_QUERY', 'IGNORE_ALL'],
    ],
    ['homoglyph host', 'https://exаmple.com/', 'https://example.com/', []],
  ];

  for (const [name, a, b, mergedBy] of table) {
    for (const [stratName, strat] of Object.entries(ALL)) {
      const expected = mergedBy.includes(stratName as keyof typeof ALL);
      it(`${name}: ${stratName} -> ${expected ? 'merged' : 'distinct'}`, () => {
        expect(same(a, b, strat)).toBe(expected);
      });
    }
  }
});

describe('normalizeUrlForMatch: very long URLs', () => {
  it('handles a 100k-character path and query without throwing', () => {
    const longPath = `/${'a'.repeat(100_000)}`;
    const longQuery = `?q=${'b'.repeat(100_000)}`;
    const out = norm(`https://example.com${longPath}${longQuery}#h`, STRICT);
    expect(out).toBe(`https://example.com${longPath}${longQuery}#h`);
  });

  it('differs when only the last character of a long URL differs', () => {
    const base = `https://example.com/${'x'.repeat(50_000)}`;
    expect(same(`${base}a`, `${base}b`, STRICT)).toBe(false);
  });

  it('handles very deep paths', () => {
    const deep = `https://example.com/${'a/'.repeat(10_000)}`;
    expect(norm(deep, STRICT).endsWith('/a')).toBe(true);
  });
});

describe('normalizeUrlForMatch: properties', () => {
  const strategyArb = fc.record({
    ignorePath: fc.boolean(),
    ignoreQueryString: fc.boolean(),
    ignoreHash: fc.boolean(),
  });
  const anyString = fc.oneof(fc.string(), fc.string({ unit: 'binary' }), fc.webUrl());

  // Keys never get re-fed into normalizeUrlForMatch, so they only need to be
  // stable for URLs people actually visit. A path ending in "//" is the one
  // known non-idempotent shape ("/a//" -> "/a/" -> "/a"): it is deliberately
  // NOT merged with "/a", because collapsing slash runs could make distinct
  // pages collide (§7.16.7). The generators below exclude it.
  const noDoubleSlashEnd = (u: string) => !new URL(u).pathname.endsWith('//');

  // Hosts with ports and userinfo, queries and fragments.
  const webUrlWithPort = fc
    .webUrl({
      withQueryParameters: true,
      withFragments: true,
      authoritySettings: { withPort: true, withUserInfo: true },
    })
    .filter(noDoubleSlashEnd);

  // Non-ASCII path segments (the parser percent-encodes them).
  const unicodeSegment = fc.string({
    unit: fc.constantFrom('é', 'ü', '日', '本', 'ß', '😀', 'a', 'b', ' ', '%'),
    minLength: 1,
    maxLength: 8,
  });
  const unicodeUrl = fc
    .tuple(
      fc.webUrl({ withQueryParameters: false, withFragments: false }),
      unicodeSegment,
      unicodeSegment
    )
    .map(([base, a, b]) => `${base.replace(/\/+$/, '')}/${a}/${b}`)
    .filter((u) => URL.canParse(u) && noDoubleSlashEnd(u));

  const urlArb = fc.oneof(webUrlWithPort, unicodeUrl);

  it('never throws on arbitrary strings', () => {
    fc.assert(
      fc.property(anyString, strategyArb, (s, strat) => {
        expect(typeof norm(s, strat)).toBe('string');
      }),
      { numRuns: 500 }
    );
  });

  it('is idempotent on web URLs (including ports, userinfo and non-ASCII paths)', () => {
    fc.assert(
      fc.property(urlArb, strategyArb, (u, strat) => {
        const once = norm(u, strat);
        expect(norm(once, strat)).toBe(once);
      }),
      { numRuns: 500 }
    );
  });

  it('gives the same key for a string and its parsed href', () => {
    fc.assert(
      fc.property(urlArb, strategyArb, (u, strat) => {
        expect(norm(new URL(u).href, strat)).toBe(norm(u, strat));
      })
    );
  });

  it('keys survive JSON.stringify/parse unchanged', () => {
    fc.assert(
      fc.property(fc.oneof(urlArb, anyString), strategyArb, (u, strat) => {
        const key = norm(u, strat);
        expect(JSON.parse(JSON.stringify([key]))[0]).toBe(key);
      })
    );
  });

  // Perturbations of ONE url, so the interesting cases actually run
  // (two independent random URLs almost never collide).
  type Variant = { kind: 'hash' | 'query' | 'slash' | 'port'; url: string };
  const variantOf = (original: string, kind: Variant['kind'], salt: string): Variant => {
    const u = new URL(original);
    if (kind === 'hash') u.hash = `v-${salt}`;
    else if (kind === 'query') u.search = `?v=${salt}`;
    else if (kind === 'slash') {
      u.pathname = u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : `${u.pathname}/`;
    } else {
      // A port that is never the scheme default, and differs from the current one.
      const next = u.port === '8081' ? '8082' : '8081';
      u.port = next;
    }
    return { kind, url: u.href };
  };
  const variantArb = fc
    .tuple(
      urlArb,
      fc.constantFrom<Variant['kind']>('hash', 'query', 'slash', 'port'),
      fc.stringMatching(/^[a-z0-9]{1,6}$/)
    )
    .map(([url, kind, salt]) => ({ url, variant: variantOf(url, kind, salt) }));

  it('ignoring more can only merge keys: STRICT-equal => DEFAULT-equal => IGNORE_ALL-equal', () => {
    let strictEqualRuns = 0;
    const kindsSeen = new Set<string>();
    fc.assert(
      fc.property(variantArb, ({ url, variant }) => {
        kindsSeen.add(variant.kind);
        if (same(url, variant.url, STRICT)) {
          strictEqualRuns++;
          expect(same(url, variant.url, DEFAULT)).toBe(true);
        }
        if (same(url, variant.url, DEFAULT)) expect(same(url, variant.url, IGNORE_ALL)).toBe(true);
      }),
      { numRuns: 500 }
    );
    // Guard against a vacuous property: slash variants are STRICT-equal.
    expect(strictEqualRuns).toBeGreaterThan(0);
    expect([...kindsSeen].sort()).toEqual(['hash', 'port', 'query', 'slash']);
  });

  it('hash-only variants are equal under ignoreHash; query-only under ignoreQueryString', () => {
    const ran = { hash: 0, query: 0, slash: 0, port: 0 };
    fc.assert(
      fc.property(variantArb, ({ url, variant }) => {
        ran[variant.kind]++;
        if (variant.kind === 'hash') {
          expect(same(url, variant.url, DEFAULT)).toBe(true);
          expect(same(url, variant.url, IGNORE_ALL)).toBe(true);
        }
        if (variant.kind === 'query') {
          expect(
            same(url, variant.url, { ...STRICT, ignoreQueryString: true, ignoreHash: false })
          ).toBe(true);
          expect(same(url, variant.url, IGNORE_ALL)).toBe(true);
        }
        if (variant.kind === 'slash') {
          for (const s of [STRICT, DEFAULT, NO_PATH, NO_QUERY, IGNORE_ALL]) {
            expect(same(url, variant.url, s)).toBe(true);
          }
        }
      }),
      { numRuns: 500 }
    );
    // Vacuity guard: every variant kind was exercised, including ports.
    expect(ran.hash).toBeGreaterThan(0);
    expect(ran.query).toBeGreaterThan(0);
    expect(ran.slash).toBeGreaterThan(0);
    expect(ran.port).toBeGreaterThan(0);
  });

  it('a port change is never equal under any strategy', () => {
    fc.assert(
      fc.property(urlArb, fc.stringMatching(/^[a-z0-9]{1,6}$/), (url, salt) => {
        const changed = variantOf(url, 'port', salt).url;
        for (const s of [STRICT, DEFAULT, NO_PATH, NO_QUERY, IGNORE_ALL]) {
          expect(same(url, changed, s)).toBe(false);
        }
      }),
      { numRuns: 500 }
    );
  });

  it('the key never contains userinfo, and carries exactly the non-default port', () => {
    fc.assert(
      fc.property(urlArb, (url) => {
        const u = new URL(url);
        const key = norm(url, IGNORE_ALL);
        expect(key).toBe(`${u.protocol}//${u.host}`);
        if (u.username) expect(key).not.toContain(`${u.username}@`);
        if (u.password) expect(key).not.toContain(`:${u.password}@`);
        if (u.port) expect(key.endsWith(`:${u.port}`)).toBe(true);
        else expect(key).not.toMatch(/:\d+$/);
      })
    );
  });

  it('generators exercise ports, userinfo and non-ASCII paths', () => {
    const sample = fc.sample(urlArb, 300).map((u) => new URL(u));
    expect(sample.some((u) => u.port !== '')).toBe(true);
    expect(sample.some((u) => u.username !== '')).toBe(true);
    expect(sample.some((u) => u.pathname.includes('%C3'))).toBe(true);
  });
});
