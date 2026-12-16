import { describe, expect, it } from 'vitest';
import { findRuleForUrl } from '../services/dedupe-service.js';
import type { DedupeRule } from '../types/index.js';

const rule = (pattern: string): DedupeRule => ({
  id: pattern,
  pattern,
  preventDuplicates: true,
  createdAt: new Date(0),
});

describe('findRuleForUrl', () => {
  it('a localhost:3000 rule wins over localhost for http://localhost:3000/', () => {
    for (const rules of [
      [rule('localhost'), rule('localhost:3000')],
      [rule('localhost:3000'), rule('localhost')],
    ]) {
      expect(findRuleForUrl(rules, 'http://localhost:3000/')?.pattern).toBe('localhost:3000');
    }
  });

  it('falls back to the portless rule on other ports', () => {
    const rules = [rule('localhost'), rule('localhost:3000')];
    expect(findRuleForUrl(rules, 'http://localhost:3001/')?.pattern).toBe('localhost');
  });

  it('a path rule beats its host rule', () => {
    const rules = [rule('docs.example.com'), rule('docs.example.com/admin')];
    expect(findRuleForUrl(rules, 'https://docs.example.com/admin/x')?.pattern).toBe(
      'docs.example.com/admin'
    );
    expect(findRuleForUrl(rules, 'https://docs.example.com/home')?.pattern).toBe(
      'docs.example.com'
    );
  });

  it('returns undefined when nothing matches', () => {
    expect(findRuleForUrl([rule('example.com')], 'https://evilexample.com/')).toBeUndefined();
    expect(findRuleForUrl([], 'https://example.com/')).toBeUndefined();
  });
});
