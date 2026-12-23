import { describe, expect, it } from 'vitest';
import {
  DUPLICATE_MATCH_MODES,
  type DuplicateMatchMode,
  findDuplicateTab,
  strategyForMatchMode,
} from './find-duplicate.js';
import { normalizeUrlForMatch, type UrlMatchStrategy } from './url-matching.js';

const STRICT: UrlMatchStrategy = { ignorePath: false, ignoreQueryString: false, ignoreHash: false };
const DEFAULT: UrlMatchStrategy = { ignorePath: false, ignoreQueryString: false, ignoreHash: true };
const SITE_RULE: UrlMatchStrategy = { ignorePath: true, ignoreQueryString: true, ignoreHash: true };

describe('findDuplicateTab', () => {
  const tab = { id: 1, url: 'https://example.com/a#x' };

  it('finds a tab with the same key and skips the tab itself', () => {
    const open = [
      { id: 1, url: 'https://example.com/a' },
      { id: 2, url: 'https://example.com/a#y' },
    ];
    expect(findDuplicateTab(tab, open, DEFAULT)?.id).toBe(2);
  });

  it('returns the FIRST matching candidate, in order', () => {
    const open = [
      { id: 5, url: 'https://example.com/a#one' },
      { id: 2, url: 'https://example.com/a#two' },
      { id: 9, url: 'https://example.com/a#three' },
    ];
    expect(findDuplicateTab(tab, open, DEFAULT)?.id).toBe(5);
    expect(findDuplicateTab(tab, [...open].reverse(), DEFAULT)?.id).toBe(9);
  });

  it('returns undefined when nothing matches', () => {
    expect(
      findDuplicateTab(tab, [{ id: 2, url: 'https://example.com/b' }], DEFAULT)
    ).toBeUndefined();
  });

  it('ignores non-http candidates and candidates without a URL', () => {
    const open = [
      { id: 2, url: undefined },
      { id: 3, url: 'chrome://extensions/' },
      { id: 4, url: 'file:///a' },
    ];
    expect(findDuplicateTab(tab, open, SITE_RULE)).toBeUndefined();
  });

  it('keeps different ports apart (two local dev servers are not duplicates)', () => {
    const open = [{ id: 2, url: 'http://localhost:3001/app' }];
    expect(findDuplicateTab({ id: 1, url: 'http://localhost:3000/app' }, open, SITE_RULE)).toBe(
      undefined
    );
  });

  describe('per-site rule on the new tab, candidate on another site (asymmetric)', () => {
    // The new tab's site has a very loose rule (ignore path, query and hash);
    // the other site has no rule, so its own strategy would be STRICT.
    const newTab = { id: 1, url: 'https://docs.example.com/doc/1?x=1' };

    it('uses the new tab strategy for same-site candidates', () => {
      const open = [{ id: 2, url: 'https://docs.example.com/doc/2?x=2' }];
      expect(findDuplicateTab(newTab, open, SITE_RULE)?.id).toBe(2);
      expect(findDuplicateTab(newTab, open, STRICT)).toBeUndefined();
    });

    it('never matches a candidate on another site, however loose the rule is', () => {
      const open = [
        { id: 2, url: 'https://other.example.org/doc/1?x=1' },
        { id: 3, url: 'https://example.com/doc/1?x=1' },
        { id: 4, url: 'https://docs.example.com.evil.net/doc/1?x=1' },
      ];
      expect(findDuplicateTab(newTab, open, SITE_RULE)).toBeUndefined();
    });

    it('a candidate on the other site is judged by the new tab strategy, not its own', () => {
      // other.example.org is itself looked up with the STRICT default, but
      // the new tab is on other.example.org with a loose rule: the candidate
      // on the same host with a different path IS a duplicate.
      const loose = { id: 1, url: 'https://other.example.org/p1' };
      const open = [{ id: 2, url: 'https://other.example.org/p2' }];
      expect(findDuplicateTab(loose, open, SITE_RULE)?.id).toBe(2);
      expect(findDuplicateTab(loose, open, STRICT)).toBeUndefined();
    });
  });
});

describe('strategyForMatchMode', () => {
  const key = (mode: DuplicateMatchMode, url: string) =>
    normalizeUrlForMatch(url, strategyForMatchMode(mode));

  it.each([
    ['exact', 'https://a.com/p?q=1#h', 'https://a.com/p?q=1#h2', false],
    ['exact', 'https://a.com/p?q=1#h', 'https://a.com/p?q=1#h', true],
    ['ignore-hash', 'https://a.com/p?q=1#h', 'https://a.com/p?q=1#other', true],
    ['ignore-hash', 'https://a.com/p?q=1#h', 'https://a.com/p?q=2#h', false],
    ['ignore-query', 'https://a.com/p?q=1#h', 'https://a.com/p?q=2#x', true],
    ['ignore-query', 'https://a.com/p', 'https://a.com/other', false],
    ['same-path', 'https://a.com/p/?q=1', 'https://a.com/p?z=9#x', true],
    ['same-path', 'https://a.com:3000/p', 'https://a.com:3001/p', false],
  ] as const)('%s: %s vs %s -> %s', (mode, a, b, same) => {
    expect(key(mode, a) === key(mode, b)).toBe(same);
  });

  it('covers every mode', () => {
    for (const mode of DUPLICATE_MATCH_MODES) expect(strategyForMatchMode(mode)).toBeDefined();
  });
});
