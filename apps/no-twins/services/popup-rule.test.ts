import type { DedupeRule } from '@tag-manager/core';
import { describe, expect, it } from 'vitest';
import { cleanRulePattern, ruleForUrl, rulePatternForUrl } from './popup-rule';

const rule = (pattern: string, id = pattern): DedupeRule => ({
  id,
  pattern,
  preventDuplicates: false,
  createdAt: new Date(0),
});

describe('rulePatternForUrl', () => {
  it.each([
    ['https://example.com/a?b#c', 'example.com'],
    ['https://example.com:443/a', 'example.com'],
    ['http://example.com:80/', 'example.com'],
    ['http://localhost:3000/app', 'localhost:3000'],
    ['http://localhost/', 'localhost'],
    ['https://example.com:8443/', 'example.com:8443'],
    ['http://example.com:443/', 'example.com:443'],
    ['https://[::1]:8080/x', '[::1]:8080'],
    ['https://[::1]/x', '[::1]'],
    ['https://user:pw@example.com/', 'example.com'],
    ['https://MÜNCHEN.de/', 'xn--mnchen-3ya.de'],
  ])('%s -> %s', (url, expected) => {
    expect(rulePatternForUrl(url)).toBe(expected);
  });

  it('returns null for unparseable or host-less URLs', () => {
    expect(rulePatternForUrl('nope')).toBeNull();
    expect(rulePatternForUrl('about:blank')).toBeNull();
  });

  it('the pattern it creates matches the URL it came from', async () => {
    const { matchesRulePattern } = await import('@tag-manager/url');
    for (const url of ['http://localhost:3000/x', 'https://example.com/', 'https://[::1]:8080/']) {
      expect(matchesRulePattern(url, rulePatternForUrl(url) as string)).toBe(true);
    }
  });
});

describe('ruleForUrl', () => {
  it('finds the rule that the matcher would apply (longest pattern wins)', () => {
    const rules = [rule('localhost'), rule('localhost:3000')];
    expect(ruleForUrl(rules, 'http://localhost:3000/')?.pattern).toBe('localhost:3000');
    expect(ruleForUrl(rules, 'http://localhost:3001/')?.pattern).toBe('localhost');
  });

  it('finds a broader rule for a subdomain page', () => {
    expect(ruleForUrl([rule('example.com')], 'https://a.example.com/')?.pattern).toBe(
      'example.com'
    );
  });

  it('returns undefined without a URL or a matching rule', () => {
    expect(ruleForUrl([rule('example.com')], null)).toBeUndefined();
    expect(ruleForUrl([rule('example.com')], 'https://other.org/')).toBeUndefined();
  });
});

describe('cleanRulePattern', () => {
  it.each([
    ['  example.com  ', 'example.com'],
    ['https://example.com', 'example.com'],
    ['HTTP://Example.com/path', 'Example.com/path'],
    ['chrome://extensions', 'chrome://extensions'],
  ])('%j -> %j', (input, expected) => {
    expect(cleanRulePattern(input)).toBe(expected);
  });
});
