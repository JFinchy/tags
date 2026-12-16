import { describe, expect, it } from 'vitest';
import { extractDomain } from './url-matching.js';

describe('extractDomain', () => {
  it.each([
    ['https://github.com/user/repo', 'github.com'],
    ['http://localhost:3000/path', 'localhost'],
    ['https://WWW.Example.COM/', 'www.example.com'],
    ['https://user:pass@example.com/', 'example.com'],
    ['https://example.com:8443/', 'example.com'],
    ['https://münchen.de/', 'xn--mnchen-3ya.de'],
    ['http://127.0.0.1:8080/', '127.0.0.1'],
    ['https://[::1]:8080/', '[::1]'],
    ['https://a.b.c.example.co.uk/x?y#z', 'a.b.c.example.co.uk'],
  ])('%s -> %s', (url, expected) => {
    expect(extractDomain(url)).toBe(expected);
  });

  it.each([
    ['not a url'],
    [''],
    ['http://'],
    ['//example.com/path'],
    ['example.com'],
  ])('returns "" for unparseable %j', (url) => {
    expect(extractDomain(url)).toBe('');
  });

  it.each([
    ['about:blank'],
    ['data:text/plain,hi'],
    ['javascript:alert(1)'],
    ['file:///Users/a/b.txt'],
  ])('returns "" for host-less scheme %s', (url) => {
    expect(extractDomain(url)).toBe('');
  });

  it('returns the extension id for chrome-extension:// URLs', () => {
    expect(extractDomain('chrome-extension://abcdefgh/popup.html')).toBe('abcdefgh');
  });

  it('keeps a trailing dot (fully qualified host) as-is', () => {
    expect(extractDomain('https://example.com./')).toBe('example.com.');
  });
});
