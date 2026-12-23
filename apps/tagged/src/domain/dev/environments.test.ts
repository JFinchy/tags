import { describe, expect, it, vi } from 'vitest';
import { normaliseOrigin, pageOrigin, swapOrigin } from './environments';

/**
 * Env switching (§7.6 `!staging`, §7.10 "the origin swapped and the path and query kept").
 * The M3 acceptance case from §7.8 is the first test here.
 */

describe('normaliseOrigin', () => {
  it('accepts scheme://host[:port] with no path and drops the default port', () => {
    expect(normaliseOrigin('http://localhost:3000')).toBe('http://localhost:3000');
    expect(normaliseOrigin('https://staging.example.com')).toBe('https://staging.example.com');
    expect(normaliseOrigin('http://localhost:80')).toBe('http://localhost');
    expect(normaliseOrigin('https://staging.example.com:443')).toBe('https://staging.example.com');
    // A trailing slash is the root path, not a path component.
    expect(normaliseOrigin('http://127.0.0.1:8080/')).toBe('http://127.0.0.1:8080');
  });

  it('rejects anything that is not a bare http(s) origin', () => {
    for (const bad of [
      'localhost:3000', // no scheme (URL would read `localhost:` as the scheme)
      'staging.example.com',
      'http://localhost:3000/invoices', // a path
      'http://localhost:3000?x=1', // a query
      'http://localhost:3000#f', // a hash
      'http://user:pass@localhost/', // credentials
      'chrome://extensions',
      'file:///tmp',
      '',
      'http://',
    ]) {
      expect(() => normaliseOrigin(bad), bad).toThrow();
    }
  });
});

describe('swapOrigin', () => {
  it('lands the M3 acceptance case: same path and query on the target origin (§7.8)', () => {
    expect(
      swapOrigin('http://localhost:3000/invoices/482?tab=lines', 'https://staging.example.com')
    ).toBe('https://staging.example.com/invoices/482?tab=lines');
  });

  it('keeps the path, query AND hash, and swaps scheme, host and port', () => {
    expect(swapOrigin('https://app.test:8443/a/b?x=1&y=2#frag', 'http://localhost:3000')).toBe(
      'http://localhost:3000/a/b?x=1&y=2#frag'
    );
    expect(swapOrigin('http://localhost:3000/', 'http://127.0.0.1:4000')).toBe(
      'http://127.0.0.1:4000/'
    );
  });

  it('normalises the target: a default port in the target disappears', () => {
    expect(swapOrigin('http://localhost:3000/x', 'https://staging.test:443')).toBe(
      'https://staging.test/x'
    );
  });

  it('keeps encoded path characters intact', () => {
    expect(swapOrigin('http://localhost:3000/a%20b/c+d?next=%2Fhome', 'https://s.test')).toBe(
      'https://s.test/a%20b/c+d?next=%2Fhome'
    );
  });

  it('is a no-op in effect when the target is the current origin', () => {
    expect(swapOrigin('http://localhost:3000/x?y=1', 'http://localhost:3000')).toBe(
      'http://localhost:3000/x?y=1'
    );
  });

  it('refuses a non-http page URL and a bad target origin', () => {
    expect(() => swapOrigin('chrome://extensions', 'http://localhost:3000')).toThrow();
    expect(() => swapOrigin('not a url', 'http://localhost:3000')).toThrow();
    expect(() => swapOrigin('http://localhost:3000/x', 'localhost:3000')).toThrow();
    expect(() => swapOrigin('http://localhost:3000/x', 'http://localhost:3000/y')).toThrow();
  });
});

describe('swapOrigin never leaves the target origin', () => {
  const target = 'https://staging.test';
  it.each([
    'http://localhost:3000//evil.example/a?token=s',
    'http://localhost:3000/\\evil.example/a?token=s',
    'http://localhost:3000\\\\evil.example/a',
    'http://localhost:3000/%2F%2Fevil.example/a',
    'http://localhost:3000/%5C%5Cevil.example/a',
    'http://localhost:3000/a?next=//evil.example#//evil.example',
  ])('%s', (url) => {
    expect(new URL(swapOrigin(url, target)).origin).toBe(target);
  });

  it('keeps a double-slash path as a path', () => {
    expect(swapOrigin('http://localhost:3000//evil.example/a?t=s#h', target)).toBe(
      'https://staging.test//evil.example/a?t=s#h'
    );
  });

  it('refuses userinfo without echoing it', () => {
    expect(() => swapOrigin('http://bob:hunter2@localhost:3000/a', target)).toThrow(/credentials/);
    expect(() => swapOrigin('http://bob:hunter2@localhost:3000/a', target)).not.toThrow(/hunter2/);
  });

  it('refuses when the built URL is not on the target origin', () => {
    const spy = vi.spyOn(URL.prototype, 'pathname', 'set').mockImplementation(function (this: URL) {
      this.href = 'https://evil.example/';
    });
    try {
      expect(() => swapOrigin('http://localhost:3000/a', target)).toThrow(/refused/i);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('pageOrigin', () => {
  it('reports scheme://host[:port] for http(s) pages and nothing otherwise', () => {
    expect(pageOrigin('http://localhost:3000/x')).toBe('http://localhost:3000');
    expect(pageOrigin('https://a.test:8443/')).toBe('https://a.test:8443');
    // Default ports drop, exactly as normaliseOrigin does.
    expect(pageOrigin('http://a.test:80/')).toBe('http://a.test');
    expect(pageOrigin('chrome://settings')).toBeUndefined();
    expect(pageOrigin('nonsense')).toBeUndefined();
  });
});
