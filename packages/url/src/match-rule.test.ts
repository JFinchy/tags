import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { matchesRulePattern } from './url-matching.js';

const m = matchesRulePattern;

describe('matchesRulePattern: hostname patterns', () => {
  it.each([
    ['https://example.com/', 'example.com', true],
    ['https://example.com/any/path?q=1#h', 'example.com', true],
    ['http://example.com/', 'example.com', true],
    ['https://a.example.com/', 'example.com', true],
    ['https://a.b.c.example.com/', 'example.com', true],
    ['https://www.example.com/', 'example.com', true],
    ['https://example.com/', 'www.example.com', false],
    ['https://a.example.com/', 'a.example.com', true],
    ['https://b.example.com/', 'a.example.com', false],
    ['https://EXAMPLE.com/', 'example.com', true],
    ['https://example.com/', 'example.org', false],
    ['https://example.com/', 'com', true],
  ])('%s vs "%s" -> %s', (url, pattern, expected) => {
    expect(m(url, pattern)).toBe(expected);
  });

  it('ignores the URL port when the pattern is a bare host', () => {
    expect(m('https://example.com:8080/', 'example.com')).toBe(true);
  });

  it('trims whitespace and one trailing slash on the pattern', () => {
    expect(m('https://example.com/', '  example.com  ')).toBe(true);
    expect(m('https://example.com/', 'example.com/')).toBe(true);
  });

  it('a leading http(s):// in the pattern is ignored', () => {
    expect(m('https://example.com/', 'https://example.com')).toBe(true);
    expect(m('https://example.com/', 'https://example.com/')).toBe(true);
    expect(m('http://a.example.com/x', 'HTTPS://Example.com')).toBe(true);
    expect(m('https://example.com/docs/a', 'https://example.com/docs')).toBe(true);
    expect(m('http://localhost:3000/', 'http://localhost:3000')).toBe(true);
    expect(m('https://other.com/', 'https://example.com')).toBe(false);
  });

  it('other schemes in a pattern never match', () => {
    expect(m('chrome://extensions/', 'chrome://extensions')).toBe(false);
    expect(m('file:///etc/hosts', 'file:///etc/hosts')).toBe(false);
    expect(m('https://example.com/', 'ftp://example.com')).toBe(false);
  });

  it('a trailing-dot host is asymmetric (characterisation)', () => {
    // The page host is compared as the parser gives it, so a pattern needs the
    // dot only when the page has it. Browsers show the trailing-dot form
    // rarely; unifying the two would need a decision on rule semantics.
    expect(m('https://example.com./', 'example.com.')).toBe(true);
    expect(m('https://example.com/', 'example.com.')).toBe(false);
    expect(m('https://example.com./', 'example.com')).toBe(false);
  });
});

describe('matchesRulePattern: must NOT match', () => {
  it.each([
    ['https://evilexample.com/', 'example.com'],
    ['https://notexample.com/', 'example.com'],
    ['https://example.com.evil.net/', 'example.com'],
    ['https://example.com.evil.net/path', 'example.com/path'],
    ['https://evil.net/example.com', 'example.com'],
    ['https://evil.net/?u=example.com', 'example.com'],
    ['https://evil.net/#example.com', 'example.com'],
    ['https://example.com@evil.net/', 'example.com'],
    ['https://evil.net@example.com.evil.net/', 'example.com'],
    ['https://example.com-evil.net/', 'example.com'],
    ['https://example.co/', 'example.com'],
    ['https://1.127.0.0.1/', '127.0.0.1'],
    ['https://example.com./', 'example.com'],
    ['https://example.com/', 'example.com?x=1'],
    ['https://example.com/?x=1', 'example.com?x=1'],
    ['https://example.com/', 'example.com#h'],
    ['https://example.com/', 'example.com:8080?x'],
    ['https://example.com:8080/', 'example.com:8080?x'],
    ['https://example.com/', 'user@example.com'],
    ['https://example.com/', 'user:pw@example.com'],
    ['https://example.com/a', 'example.com?x=1/a'],
    ['https://example.com/', 'https://user@example.com'],
  ])('%s does not match "%s"', (url, pattern) => {
    expect(m(url, pattern)).toBe(false);
  });

  it('a path pattern does not match a longer path segment', () => {
    expect(m('https://docs.google.com/documents/d/1', 'docs.google.com/document')).toBe(false);
    expect(m('https://docs.google.com/document2', 'docs.google.com/document')).toBe(false);
  });

  it('a path pattern does not match subdomains of the host', () => {
    expect(m('https://a.docs.google.com/document/x', 'docs.google.com/document')).toBe(false);
  });

  it('a path pattern does not look at the query or hash', () => {
    expect(m('https://example.com/other?x=/a', 'example.com/a')).toBe(false);
    expect(m('https://example.com/other#/a', 'example.com/a')).toBe(false);
    expect(m('https://example.com/a?x=1', 'example.com/a?x=1')).toBe(false);
  });

  it('unparseable URLs never match', () => {
    expect(m('not a url', 'example.com')).toBe(false);
    expect(m('', 'example.com')).toBe(false);
    expect(m('example.com', 'example.com')).toBe(false);
  });

  it('an empty or punctuation-only pattern does not match http(s) URLs', () => {
    for (const p of ['', ' ', '/', '.', '.example.com', '..']) {
      expect(m('https://example.com/', p)).toBe(false);
    }
  });
});

describe('matchesRulePattern: path patterns', () => {
  it.each([
    ['https://docs.google.com/document', 'docs.google.com/document', true],
    ['https://docs.google.com/document/', 'docs.google.com/document', true],
    ['https://docs.google.com/document/d/1/edit', 'docs.google.com/document', true],
    ['https://docs.google.com/document/d/1', 'docs.google.com/document/d', true],
    ['https://docs.google.com/document', 'docs.google.com/document/', true],
    ['https://docs.google.com/spreadsheets', 'docs.google.com/document', false],
    ['https://docs.google.com/', 'docs.google.com/document', false],
    ['https://DOCS.google.com/document', 'docs.google.com/document', true],
    ['https://example.com/a b', 'example.com/a%20b', true],
    ['https://example.com/caf%C3%A9/x', 'example.com/café', true],
    ['https://example.com/caf%C3%A9/x', 'example.com/caf%C3%A9', true],
    ['https://example.com/café', 'example.com/café', true],
    ['https://example.com/cafe', 'example.com/café', false],
  ])('%s vs "%s" -> %s', (url, pattern, expected) => {
    expect(m(url, pattern)).toBe(expected);
  });

  it('path part is case-sensitive', () => {
    expect(m('https://docs.google.com/Document', 'docs.google.com/document')).toBe(false);
  });

  it('a userinfo prefix in the URL does not affect matching', () => {
    expect(m('https://u:p@example.com/a/b', 'example.com/a')).toBe(true);
  });
});

describe('matchesRulePattern: wildcards and regex-special characters are literal', () => {
  it.each([
    ['https://example.com/', '*'],
    ['https://a.example.com/', '*.example.com'],
    ['https://example.com/', '*.example.com'],
    ['https://example.com/p', 'example.com/*'],
    ['https://example.com/', '.*'],
    ['https://example.com/', 'example.com|evil.net'],
    ['https://evil.net/', 'example.com|evil.net'],
    ['https://example.com/', '^example.com$'],
    ['https://example.com/', '(example.com)'],
    ['https://example.com/', 'example\\.com'],
    ['https://examplexcom/', 'example.com'],
    ['https://axb.com/', 'a.b'],
    ['https://example.com/axb', 'example.com/a.b'],
  ])('%s vs "%s" does not match', (url, pattern) => {
    expect(m(url, pattern)).toBe(false);
  });

  it('"." in a pattern matches only a literal dot', () => {
    expect(m('https://a.b/', 'a.b')).toBe(true);
    expect(m('https://example.com/a.b', 'example.com/a.b')).toBe(true);
  });

  it('"+", "(", ")" in a path pattern are literal', () => {
    expect(m('https://example.com/a+b', 'example.com/a+b')).toBe(true);
    expect(m('https://example.com/aab', 'example.com/a+b')).toBe(false);
    expect(m('https://example.com/a(b)', 'example.com/a(b)')).toBe(true);
  });
});

describe('matchesRulePattern: IP hosts and IDN', () => {
  it('IPv4', () => {
    expect(m('http://127.0.0.1:8080/x', '127.0.0.1')).toBe(true);
    expect(m('http://127.0.0.1/x', '127.0.0.1/x')).toBe(true);
    expect(m('http://127.0.0.12/', '127.0.0.1')).toBe(false);
  });

  it('IPv6 (brackets included in the pattern)', () => {
    expect(m('https://[::1]:8080/', '[::1]')).toBe(true);
    expect(m('https://[::1]/', '::1')).toBe(false);
  });

  it('IDN hosts match their punycode pattern', () => {
    expect(m('https://münchen.de/', 'xn--mnchen-3ya.de')).toBe(true);
    expect(m('https://www.münchen.de/', 'xn--mnchen-3ya.de')).toBe(true);
  });

  it('IDN hosts match their Unicode pattern (canonicalised to punycode)', () => {
    expect(m('https://münchen.de/', 'münchen.de')).toBe(true);
    expect(m('https://www.xn--mnchen-3ya.de/', 'MÜNCHEN.de')).toBe(true);
    expect(m('https://münchen.de/a', 'münchen.de/a')).toBe(true);
  });

  it('host patterns are case-insensitive', () => {
    expect(m('https://example.com/', 'Example.com')).toBe(true);
    expect(m('https://a.example.com/', 'EXAMPLE.COM')).toBe(true);
    expect(m('https://docs.google.com/document', 'DOCS.Google.com/document')).toBe(true);
  });

  it('junk patterns return false and do not throw', () => {
    for (const p of ['exa mple.com', 'exa mple.com/path', 'a b:80', 'ex<ample>.com', '%zz.com']) {
      expect(() => m('https://example.com/', p)).not.toThrow();
      expect(m('https://example.com/', p)).toBe(false);
    }
  });
});

describe('matchesRulePattern: ports', () => {
  it.each([
    ['http://localhost:3000/', 'localhost:3000', true],
    ['http://localhost:3000/x/y', 'localhost:3000', true],
    ['http://localhost:3001/', 'localhost:3000', false],
    ['http://localhost/', 'localhost:3000', false],
    ['http://localhost:3000/', 'localhost', true],
    ['http://localhost:3001/', 'localhost', true],
    ['http://localhost/', 'localhost', true],
  ])('%s vs "%s" -> %s', (url, pattern, expected) => {
    expect(m(url, pattern)).toBe(expected);
  });

  it('an omitted URL port counts as the scheme default', () => {
    expect(m('https://example.com/', 'example.com:443')).toBe(true);
    expect(m('http://example.com/', 'example.com:80')).toBe(true);
    expect(m('https://example.com:443/', 'example.com:443')).toBe(true);
    expect(m('https://example.com/', 'example.com:80')).toBe(false);
    expect(m('http://example.com/', 'example.com:443')).toBe(false);
    expect(m('http://example.com:443/', 'example.com:443')).toBe(true);
  });

  it('a port pattern still matches subdomains of the host', () => {
    expect(m('https://a.example.com:8443/', 'example.com:8443')).toBe(true);
    expect(m('https://a.example.com:9000/', 'example.com:8443')).toBe(false);
    expect(m('https://a.example.com/', 'example.com:443')).toBe(true);
  });

  it('path patterns with a port require that port; without one, any port', () => {
    expect(m('http://localhost:3000/admin/users', 'localhost:3000/admin')).toBe(true);
    expect(m('http://localhost:3001/admin/users', 'localhost:3000/admin')).toBe(false);
    expect(m('http://localhost:3000/other', 'localhost:3000/admin')).toBe(false);
    expect(m('http://localhost:3000/admin', 'localhost/admin')).toBe(true);
    expect(m('http://localhost:3001/admin', 'localhost/admin')).toBe(true);
    expect(m('http://localhost/admin', 'localhost/admin')).toBe(true);
    expect(m('https://example.com/a', 'example.com:443/a')).toBe(true);
  });

  it('IPv6 literals with and without ports', () => {
    expect(m('https://[::1]:8080/', '[::1]:8080')).toBe(true);
    expect(m('https://[::1]:8081/', '[::1]:8080')).toBe(false);
    expect(m('https://[::1]:8080/', '[::1]')).toBe(true);
    expect(m('https://[::1]/', '[::1]:443')).toBe(true);
    expect(m('https://[::1]:8080/admin/x', '[::1]:8080/admin')).toBe(true);
    expect(m('https://[2001:DB8::1]:8080/', '[2001:db8:0:0:0:0:0:1]:8080')).toBe(true);
  });

  it('IPv4 with ports', () => {
    expect(m('http://127.0.0.1:8080/', '127.0.0.1:8080')).toBe(true);
    expect(m('http://127.0.0.1:8081/', '127.0.0.1:8080')).toBe(false);
  });

  it('leading zeros in a pattern port are normalised', () => {
    expect(m('http://localhost:3000/', 'localhost:03000')).toBe(true);
  });
});

describe('matchesRulePattern: non-http schemes', () => {
  it.each([
    ['chrome://extensions/', 'extensions', true],
    ['chrome://extensions/', 'chrome.com', false],
    ['chrome-extension://abcdef/popup.html', 'abcdef', true],
    ['about:blank', 'blank', false],
    ['data:text/plain,hi', 'text', false],
    ['javascript:alert(1)', 'alert', false],
  ])('%s vs "%s" -> %s', (url, pattern, expected) => {
    expect(m(url, pattern)).toBe(expected);
  });

  // QUESTIONABLE (left as is): host-less URLs have hostname "", so an empty
  // pattern matches them. A rule with an empty pattern is not creatable from
  // the options UI and No Twins only checks http(s) tabs.
  it('CURRENT behaviour: an empty pattern matches host-less URLs', () => {
    expect(m('file:///etc/hosts', '')).toBe(true);
    expect(m('about:blank', '')).toBe(true);
  });
});

describe('matchesRulePattern: very long inputs', () => {
  it('handles long paths and long patterns', () => {
    const long = 'a'.repeat(100_000);
    expect(m(`https://example.com/${long}`, 'example.com')).toBe(true);
    expect(m(`https://example.com/${long}/x`, `example.com/${long}`)).toBe(true);
    expect(m('https://example.com/a', `example.com/${long}`)).toBe(false);
  });

  it('does not backtrack catastrophically on regex-looking patterns', () => {
    const start = Date.now();
    m('https://example.com/', `${'(a+)+'.repeat(1000)}$`);
    expect(Date.now() - start).toBeLessThan(500);
  });
});

describe('matchesRulePattern: properties', () => {
  it('never throws on arbitrary input', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (url, pattern) => {
        expect(typeof m(url, pattern)).toBe('boolean');
      }),
      { numRuns: 500 }
    );
  });

  it('a URL matches its own hostname, and every subdomain of it', () => {
    fc.assert(
      fc.property(fc.webUrl(), fc.domain(), (url, sub) => {
        const host = new URL(url).hostname;
        expect(m(url, host)).toBe(true);
        expect(m(`https://${sub}.${host}/`, host)).toBe(true);
      })
    );
  });

  it('prefixing extra characters onto the host label never matches (no suffix tricks)', () => {
    fc.assert(
      fc.property(fc.domain(), fc.stringMatching(/^[a-z0-9]{1,8}$/), (host, junk) => {
        expect(m(`https://${junk}${host}/`, host)).toBe(false);
      })
    );
  });

  it('appending a label after the host never matches', () => {
    fc.assert(
      fc.property(fc.domain(), fc.stringMatching(/^[a-z]{2,8}$/), (host, tld) => {
        expect(m(`https://${host}.${tld}/`, host)).toBe(false);
      })
    );
  });

  it('a hostname pattern ignores path, query and hash', () => {
    fc.assert(
      fc.property(fc.domain(), fc.stringMatching(/^[a-z0-9/]{0,20}$/), (host, tail) => {
        expect(m(`https://${host}/${tail}?q=1#h`, host)).toBe(true);
      })
    );
  });
});
