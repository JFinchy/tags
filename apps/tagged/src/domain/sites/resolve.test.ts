import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type FIELD_NAMES, matchingRules, resolveSiteRules, type SiteSettings } from './resolve';
import type { SiteRule } from './types';

const SETTINGS: SiteSettings = { duplicates: { action: 'flag', match: 'ignore-hash' } };

let seq = 0;
const rule = (pattern: string, rest: Partial<SiteRule> = {}): SiteRule => ({
  id: rest.id ?? `r${++seq}`,
  pattern,
  createdAt: 1000 + seq,
  updatedAt: 1000 + seq,
  ...rest,
});

describe('resolveSiteRules: defaults', () => {
  it('with no rules every field comes from Settings or the built-in default', () => {
    const r = resolveSiteRules('https://example.com/', [], SETTINGS);
    expect(r.fields).toEqual({
      defaultTags: [],
      duplicateAction: 'flag',
      duplicateMatch: 'ignore-hash',
      shelf: 'default',
      memory: 'chrome',
      private: false,
      autoTags: true, // §7.9 default: auto-tags on until a rule opts out
    });
    expect(Object.values(r.sources).every((s) => s === null)).toBe(true);
    expect(r.matched).toEqual([]);
  });

  it('Settings supply the duplicate fields a rule leaves unset', () => {
    const r = resolveSiteRules(
      'https://example.com/',
      [rule('example.com', { id: 'a', duplicates: { match: 'exact' } })],
      { duplicates: { action: 'jump', match: 'same-path' } }
    );
    expect(r.fields.duplicateAction).toBe('jump');
    expect(r.sources.duplicateAction).toBeNull();
    expect(r.fields.duplicateMatch).toBe('exact');
    expect(r.sources.duplicateMatch).toBe('a');
  });
});

describe('resolveSiteRules: the autoTags field (§7.17 rule pack)', () => {
  it('is on by default (§7.9) with no rules at all', () => {
    const r = resolveSiteRules('https://github.com/a/b/pull/1', [], SETTINGS);
    expect(r.fields.autoTags).toBe(true);
    expect(r.sources.autoTags).toBeNull();
  });

  it('the most specific matching rule decides, and explicit false beats a broader true', () => {
    const broad = rule('github.com', { id: 'broad', autoTags: true });
    const off = rule('github.com/ledger', { id: 'off', autoTags: false });
    const offFirst = resolveSiteRules(
      'https://github.com/ledger/ledger/pull/1',
      [broad, off],
      SETTINGS
    );
    expect(offFirst.fields.autoTags).toBe(false);
    expect(offFirst.sources.autoTags).toBe('off');
    const on = resolveSiteRules('https://github.com/other/repo/pull/1', [broad, off], SETTINGS);
    expect(on.fields.autoTags).toBe(true);
    expect(on.sources.autoTags).toBe('broad');
  });

  it('a rule without the field leaves it to the next matching rule, else the default', () => {
    const broad = rule('example.com', { id: 'broad', autoTags: false });
    const quiet = rule('example.com/docs', { id: 'quiet', name: 'Docs' });
    const r = resolveSiteRules('https://example.com/docs/x', [broad, quiet], SETTINGS);
    expect(r.fields.autoTags).toBe(false);
    expect(r.sources.autoTags).toBe('broad');
    const alone = resolveSiteRules('https://other.test/page', [broad, quiet], SETTINGS);
    expect(alone.fields.autoTags).toBe(true);
    expect(alone.sources.autoTags).toBeNull();
  });
});

describe('resolveSiteRules: most specific wins', () => {
  const broad = rule('example.com', { id: 'broad', private: false, shelf: 'slow', name: 'Broad' });
  const mid = rule('example.com/docs', { id: 'mid', shelf: 'fast' });
  const narrow = rule('example.com/docs/internal', { id: 'narrow', private: true });

  it('picks the longest literal prefix, whatever the list order', () => {
    const url = 'https://example.com/docs/internal/x';
    for (const order of [
      [broad, mid, narrow],
      [narrow, mid, broad],
      [mid, narrow, broad],
    ]) {
      const r = resolveSiteRules(url, order, SETTINGS);
      expect(r.matched.map((x) => x.id)).toEqual(['narrow', 'mid', 'broad']);
      expect(r.fields.private).toBe(true);
    }
  });

  it('resolves each field from the most specific rule that SETS it (field by field)', () => {
    const r = resolveSiteRules(
      'https://example.com/docs/internal/x',
      [broad, mid, narrow],
      SETTINGS
    );
    expect(r.fields.private).toBe(true);
    expect(r.sources.private).toBe('narrow');
    expect(r.fields.shelf).toBe('fast'); // narrow does not set it; mid does
    expect(r.sources.shelf).toBe('mid');
    expect(r.sources.memory).toBeNull();
  });

  it("a narrower rule that only sets a name does not hide the broader rule's private flag", () => {
    const priv = rule('example.com', { id: 'p', private: true });
    const named = rule('example.com/docs', { id: 'n', name: 'Docs' });
    const r = resolveSiteRules('https://example.com/docs/a', [named, priv], SETTINGS);
    expect(r.fields.private).toBe(true);
    expect(r.sources.private).toBe('p');
  });

  it('an explicit `default` / `chrome` / private:false on a narrower rule overrides a broader value', () => {
    const wide = rule('example.com', {
      id: 'w',
      shelf: 'never',
      memory: 'keep-loaded',
      private: true,
    });
    const tight = rule('example.com/open', {
      id: 't',
      shelf: 'default',
      memory: 'chrome',
      private: false,
    });
    const r = resolveSiteRules('https://example.com/open/x', [wide, tight], SETTINGS);
    expect(r.fields).toMatchObject({ shelf: 'default', memory: 'chrome', private: false });
    expect(r.sources).toMatchObject({ shelf: 't', memory: 't', private: 't' });
  });

  it('fewer wildcards beats more at the same literal prefix; then the older rule; then the id', () => {
    const star = rule('example.com/a*', { id: 'star', shelf: 'fast' });
    const double = rule('example.com/a*/b*', { id: 'double', shelf: 'slow' });
    expect(
      resolveSiteRules('https://example.com/ax/bx', [double, star], SETTINGS).sources.shelf
    ).toBe('star');
    const older = rule('example.com/a*', { id: 'zz', createdAt: 1, shelf: 'slow' });
    const newer = rule('example.com/a*', { id: 'aa', createdAt: 2, shelf: 'fast' });
    expect(resolveSiteRules('https://example.com/ax', [newer, older], SETTINGS).sources.shelf).toBe(
      'zz'
    );
    const t1 = rule('example.com', { id: 'b', createdAt: 5, shelf: 'slow' });
    const t2 = rule('example.com', { id: 'a', createdAt: 5, shelf: 'fast' });
    expect(resolveSiteRules('https://example.com/', [t1, t2], SETTINGS).sources.shelf).toBe('a');
  });

  it('a wildcard host (prefix 0) loses to any literal host', () => {
    const wild = rule('*.example.com', { id: 'wild', shelf: 'slow' });
    const lit = rule('shop.example.com', { id: 'lit', shelf: 'fast' });
    expect(resolveSiteRules('https://shop.example.com/', [wild, lit], SETTINGS).sources.shelf).toBe(
      'lit'
    );
  });
});

describe('resolveSiteRules: URL shapes', () => {
  it.each([
    ['localhost', 'http://localhost:3000/app', true],
    ['localhost:3000', 'http://localhost:3000/app', true],
    ['localhost:3000', 'http://localhost:4000/app', false],
    ['example.com/docs', 'https://example.com/docs/', true],
    ['example.com/docs', 'https://example.com/docs?x=1#top', true],
    ['example.com/docs', 'https://example.com/other?next=/docs', false],
    ['bücher.de', 'https://xn--bcher-kva.de/', true],
    ['xn--bcher-kva.de', 'https://BÜCHER.de/', true],
    ['example.com', 'https://EXAMPLE.com./x', true],
    ['example.com', 'about:blank', false],
    ['example.com', 'not a url', false],
  ] as const)('%s vs %s -> %s', (pattern, url, applies) => {
    const r = resolveSiteRules(url, [rule(pattern, { private: true })], SETTINGS);
    expect(r.fields.private).toBe(applies);
  });

  it('an invalid pattern never matches and does not break the others', () => {
    const bad = rule('?!bad pattern', { id: 'bad', private: true });
    const good = rule('example.com', { id: 'good', shelf: 'fast' });
    const r = resolveSiteRules('https://example.com/', [bad, good], SETTINGS);
    expect(r.fields.private).toBe(false);
    expect(r.fields.shelf).toBe('fast');
    expect(matchingRules('https://example.com/', [bad])).toEqual([]);
  });

  it('default tags come from the most specific rule that has some, not merged', () => {
    const a = rule('example.com', { id: 'a', defaultTags: ['work'] });
    const b = rule('example.com/docs', { id: 'b', defaultTags: ['docs', 'ref'] });
    const r = resolveSiteRules('https://example.com/docs/x', [a, b], SETTINGS);
    expect(r.fields.defaultTags).toEqual(['docs', 'ref']);
    expect(r.sources.defaultTags).toBe('b');
  });
});

describe('resolveSiteRules: property', () => {
  // Patterns whose specificity order is known by construction: each is strictly longer than the
  // one before and every URL below matches all of them.
  const LADDER = ['example.com', 'example.com/a', 'example.com/a/b', 'example.com/a/b/c'];
  const URL_ALL = 'https://example.com/a/b/c/d';

  const fieldSet = fc.record(
    {
      shelf: fc.constantFrom('default', 'fast', 'slow', 'never'),
      memory: fc.constantFrom('chrome', 'keep-loaded', 'suspend-first'),
      private: fc.boolean(),
      action: fc.constantFrom('allow', 'jump', 'close-old', 'flag'),
    },
    { requiredKeys: [] }
  );

  it('each field equals the value of the most specific rule that sets it', () => {
    fc.assert(
      fc.property(
        fc.array(fieldSet, { minLength: 4, maxLength: 4 }),
        fc.integer({ min: 0, max: 1000 }),
        (sets, shuffleSeed) => {
          const rules = LADDER.map((pattern, i) => {
            const s = sets[i] as Record<string, unknown>;
            return rule(pattern, {
              id: `L${i}`,
              ...(s.shelf ? { shelf: s.shelf as SiteRule['shelf'] } : {}),
              ...(s.memory ? { memory: s.memory as SiteRule['memory'] } : {}),
              ...(s.private !== undefined ? { private: s.private as boolean } : {}),
              ...(s.action ? { duplicates: { action: s.action as never } } : {}),
            });
          });
          const shuffled = [...rules].sort(
            (a, b) =>
              ((a.id.charCodeAt(1) * 31 + shuffleSeed) % 7) -
              ((b.id.charCodeAt(1) * 31 + shuffleSeed) % 7)
          );
          const r = resolveSiteRules(URL_ALL, shuffled, SETTINGS);
          const expectField = (
            name: (typeof FIELD_NAMES)[number],
            read: (x: SiteRule) => unknown,
            fallback: unknown
          ) => {
            const winner = [...rules].reverse().find((x) => read(x) !== undefined);
            expect(r.fields[name]).toEqual(winner ? read(winner) : fallback);
            expect(r.sources[name]).toBe(winner ? winner.id : null);
          };
          expectField('shelf', (x) => x.shelf, 'default');
          expectField('memory', (x) => x.memory, 'chrome');
          expectField('private', (x) => x.private, false);
          expectField('duplicateAction', (x) => x.duplicates?.action, 'flag');
        }
      ),
      { numRuns: 200 }
    );
  });
});

describe('a private path rule covers the other spellings of the path', () => {
  const rules = (isPrivate: boolean) => [
    {
      id: 'p',
      pattern: 'bank.example/private',
      private: isPrivate,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  const covered = (url: string, isPrivate = true) =>
    resolveSiteRules(url, rules(isPrivate), SETTINGS).matched.length > 0;

  it.each([
    'https://bank.example/%70rivate',
    'https://bank.example//private/x',
    'https://bank.example/pri%76ate?q=1',
  ])('%s', (url) => {
    expect(covered(url)).toBe(true);
    // Only private rules read loosely.
    expect(covered(url, false)).toBe(false);
  });

  it('leaves other paths and reserved characters alone', () => {
    expect(covered('https://bank.example/privatex')).toBe(false);
    expect(covered('https://bank.example/a%2Fprivate')).toBe(false);
  });

  it('also with a wildcard, and with the odd spelling in the rule', () => {
    const at = (pattern: string, url: string) =>
      resolveSiteRules(url, [{ ...rules(true)[0]!, pattern }], SETTINGS).matched.length > 0;
    expect(at('*.bank.example/private', 'https://a.bank.example//%70rivate')).toBe(true);
    expect(at('bank.example/%70rivate', 'https://bank.example/private')).toBe(true);
    expect(at('bank.example//private', 'https://bank.example/private')).toBe(true);
  });
});
