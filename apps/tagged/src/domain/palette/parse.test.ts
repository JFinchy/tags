import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  backspaceTarget,
  commit,
  commitOnKey,
  KNOWN_SCOPES,
  type ParsedQuery,
  parse,
  RESERVED_SCOPES,
  serialize,
} from './index';

const filters = (q: ParsedQuery) => ({
  mode: q.mode,
  include: q.include,
  exclude: q.exclude,
  terms: q.terms,
  negTerms: q.negTerms,
  scopes: q.scopes,
  negScopes: q.negScopes,
  kv: q.kv,
});
const empty: ReturnType<typeof filters> = {
  mode: 'all',
  include: [],
  exclude: [],
  terms: [],
  negTerms: [],
  scopes: [],
  negScopes: [],
  kv: [],
};

describe('parse: table', () => {
  const cases: Array<[string, string, Partial<ReturnType<typeof filters>>]> = [
    ['empty input', '', {}],
    ['whitespace only', '  \t\n ', {}],
    ['a lone #', '#', {}],
    ['a lone -', '-', {}],
    ['-# with no name', '-#', {}],
    ['##tag collapses the extra #', '##tag ', { include: ['tag'] }],
    ['#tag', '#Auth ', { include: ['auth'] }],
    ['-#tag', '-#Old ', { exclude: ['old'] }],
    ['a tag containing a colon', '#a:b ', { include: ['a:b'] }],
    ['a tag that looks like a scope', '#is:pinned ', { include: ['is:pinned'] }],
    ['plain terms are lower-cased', 'Foo BAR ', { terms: ['foo', 'bar'] }],
    ['-term', '-draft ', { negTerms: ['draft'] }],
    ['-term applies live, while typing', 'foo -dra', { terms: ['foo'], negTerms: ['dra'] }],
    ['--term keeps the second dash in the term', '--x ', { negTerms: ['-x'] }],
    ['is: with a known value', 'is:pinned ', { scopes: ['pinned'] }],
    ['is: is case-insensitive', 'IS:Open ', { scopes: ['open'] }],
    [
      'reserved scopes parse now',
      'is:pr is:issue is:ticket ',
      { scopes: ['pr', 'issue', 'ticket'] },
    ],
    ['-is: negates a known scope', '-is:pinned -IS:open ', { negScopes: ['pinned', 'open'] }],
    ['-is: with an unknown value is a negated term', '-is:foo ', { negTerms: ['is:foo'] }],
    ['-is: with a reserved scope', '-is:pr ', { negScopes: ['pr'] }],
    ['flagged and dup are accepted scopes', 'is:flagged is:dup ', { scopes: ['flagged', 'dup'] }],
    [
      'a scope and its negation are both kept',
      'is:open -is:open ',
      { scopes: ['open'], negScopes: ['open'] },
    ],
    ['is: with an unknown value is a plain term', 'is:nope ', { terms: ['is:nope'] }],
    ['is: with an empty value, complete, is a plain term', 'is: x', { terms: ['is:', 'x'] }],
    [
      'repo: and key:',
      'repo:Tags key:ENG-142 ',
      {
        kv: [
          ['repo', 'tags'],
          ['key', 'eng-142'],
        ],
      },
    ],
    ['repo: value may hold / and :', 'repo:org/name:x ', { kv: [['repo', 'org/name:x']] }],
    ['repo: with no value adds nothing', 'repo: ', {}],
    [
      'duplicates collapse',
      '#a #A is:open is:open x x ',
      { include: ['a'], scopes: ['open'], terms: ['x'] },
    ],
    [
      'a tag in both lists is kept in both (the ranker lets exclude win)',
      '#a -#a ',
      { include: ['a'], exclude: ['a'] },
    ],
    [
      '> only counts as the first character: mid-string it is a term',
      'foo >bar ',
      { terms: ['foo', '>bar'] },
    ],
    ['@ mid-string', 'x @ws ', { terms: ['x', '@ws'] }],
    ['! mid-string', 'x !dev ', { terms: ['x', '!dev'] }],
    ['a leading space defeats the mode', ' >x ', { terms: ['>x'] }],
    [
      'unicode terms and tags',
      '日本語 #Ünï -#ÉCOLE ',
      { terms: ['日本語'], include: ['ünï'], exclude: ['école'] },
    ],
    ['emoji tag', '#🔥 ', { include: ['🔥'] }],
    [
      'pasted multi-line text is one query',
      'foo\n#bar\r\n  -baz\t',
      { terms: ['foo'], include: ['bar'], negTerms: ['baz'] },
    ],
    ['a term that merely contains #', 'c#sharp a#b ', { terms: ['c#sharp', 'a#b'] }],
    ['a term with a colon that is not a scope', 'http://x.y/z ', { terms: ['http://x.y/z'] }],
  ];
  it.each(cases)('%s', (_name, input, expected) => {
    expect(filters(parse(input))).toEqual({ ...empty, ...expected });
  });

  it.each([
    ['>', 'commands', ''],
    ['> stash window', 'commands', ' stash window'],
    ['@work', 'workspaces', 'work'],
    ['!staging', 'dev', 'staging'],
  ] as const)('%j is mode %s with text %j', (input, mode, text) => {
    const q = parse(input);
    expect(q.mode).toBe(mode);
    expect(q.text).toBe(text);
  });

  it('other modes read plain words and ignore syntax and chips', () => {
    const q = parse('>Stash #x -y is:pinned', { committedChips: ['#chip'] });
    expect(q.mode).toBe('commands');
    expect(q.terms).toEqual(['stash', '#x', '-y', 'is:pinned']);
    expect(q.include).toEqual([]);
    expect(q.negTerms).toEqual([]);
    expect(q.scopes).toEqual([]);
  });

  it('the reserved scopes are known scopes', () => {
    for (const s of RESERVED_SCOPES) expect(KNOWN_SCOPES).toContain(s);
  });
});

describe('parse: committed chips', () => {
  it('chips apply before the typed text, in all mode', () => {
    const q = parse('foo', {
      committedChips: ['#auth', '-#old', '-draft', 'is:pinned', 'repo:tags', 'key:ENG-1'],
    });
    expect(filters(q)).toEqual({
      ...empty,
      include: ['auth'],
      exclude: ['old'],
      negTerms: ['draft'],
      scopes: ['pinned'],
      kv: [
        ['repo', 'tags'],
        ['key', 'eng-1'],
      ],
      terms: ['foo'],
    });
  });

  it('a chip is never partial, even with no trailing space in the text', () => {
    const q = parse('', { committedChips: ['#au'] });
    expect(q.include).toEqual(['au']);
    expect(q.partialToken).toBeNull();
  });
});

describe('parse: the token being typed', () => {
  it('a trailing #au is a tag prefix, not an include', () => {
    const q = parse('foo #au');
    expect(q.include).toEqual([]);
    expect(q.partialToken).toEqual({ raw: '#au', kind: 'tag', negated: false, value: 'au' });
    expect(q.completion).toEqual({ kind: 'tag', negated: false, prefix: 'au', candidates: [] });
  });

  it('a trailing tag that exactly matches a known tag is an include', () => {
    const q = parse('#Auth', { knownTags: new Set(['auth']) });
    expect(q.include).toEqual(['auth']);
    expect(q.partialToken?.kind).toBe('tag');
  });

  it('a space after the token completes it', () => {
    const q = parse('#au ');
    expect(q.include).toEqual(['au']);
    expect(q.partialToken).toBeNull();
    expect(q.completion).toBeNull();
  });

  it('a trailing -#au excludes live; -fo excludes live', () => {
    expect(parse('-#au').exclude).toEqual(['au']);
    expect(parse('-#au').completion).toMatchObject({ kind: 'tag', negated: true, prefix: 'au' });
    expect(parse('-fo').negTerms).toEqual(['fo']);
  });

  it('a trailing is:pi applies nothing and offers scopes', () => {
    const q = parse('x is:pi');
    expect(q.terms).toEqual(['x']);
    expect(q.scopes).toEqual([]);
    expect(q.completion).toEqual({
      kind: 'scope',
      negated: false,
      prefix: 'pi',
      candidates: ['pinned'],
    });
    expect(parse('is:').completion?.candidates).toEqual([...KNOWN_SCOPES]);
    expect(parse('is:pinned').scopes).toEqual(['pinned']);
  });

  it('a trailing is:zzz that no scope starts with is a term', () => {
    expect(parse('is:zzz').terms).toEqual(['is:zzz']);
  });

  it('a lone # is a partial tag with an empty prefix (suggest everything)', () => {
    const q = parse('#');
    expect(q.partialToken).toMatchObject({ kind: 'tag', value: '' });
    expect(q.completion).toMatchObject({ kind: 'tag', prefix: '' });
  });
});

describe('commit (Space or Tab; never Enter)', () => {
  const run = (input: string, cursor = input.length, opts = {}) => commit(input, cursor, opts);

  it.each([
    ['#auth', '#auth', ''],
    ['foo #Auth', '#auth', 'foo '],
    ['-#old', '-#old', ''],
    ['-draft', '-draft', ''],
    ['is:pinned', 'is:pinned', ''],
    ['repo:Tags', 'repo:tags', ''],
    ['key:ENG-142', 'key:eng-142', ''],
    ['a b #c', '#c', 'a b '],
  ])('%j commits %s leaving %j', (input, raw, rest) => {
    const r = run(input);
    expect(r).toMatchObject({ committed: true, chip: { raw }, input: rest, cursor: rest.length });
  });

  it.each([
    ['empty', ''],
    ['a plain term', 'foo'],
    ['a lone #', '#'],
    ['a lone -', '-'],
    ['-#', '-#'],
    ['an unknown scope', 'is:nope'],
    ['a prefix mode', '>#auth'],
    ['caret after whitespace', '#auth '],
    ['repo: with no value', 'repo:'],
  ])('does not commit %s', (_n, input) => {
    expect(run(input)).toEqual({ committed: false });
  });

  it('does not commit when the caret is inside a token', () => {
    expect(commit('#auth', 3)).toEqual({ committed: false });
  });

  it('commits the token before the caret and keeps what follows', () => {
    expect(commit('#au foo', 3)).toMatchObject({ committed: true, input: 'foo', cursor: 0 });
    expect(commit('x #au  foo', 5)).toMatchObject({ committed: true, input: 'x foo', cursor: 2 });
  });

  it('Tab completes a tag to the chosen suggestion, keeping the sign', () => {
    expect(run('#au', 3, { completeTag: 'Auth' })).toMatchObject({ chip: { raw: '#auth' } });
    expect(run('-#ol', 4, { completeTag: 'old' })).toMatchObject({
      chip: { raw: '-#old', negated: true },
    });
    // Completion only applies to tag tokens.
    expect(run('foo', 3, { completeTag: 'auth' })).toEqual({ committed: false });
  });

  it('Tab completes a scope to the chosen known scope, keeping the sign', () => {
    expect(run('is:pi', 5, { completeScope: 'pinned' })).toMatchObject({
      chip: { raw: 'is:pinned', kind: 'scope', negated: false },
    });
    expect(run('-is:pi', 6, { completeScope: 'pinned' })).toMatchObject({
      chip: { raw: '-is:pinned', kind: 'scope', negated: true },
    });
    expect(run('is:', 3, { completeScope: 'open' })).toMatchObject({
      chip: { raw: 'is:open', kind: 'scope', negated: false },
    });
    expect(commitOnKey('Tab', 'is:pi', 5, { completeScope: 'pinned' })).toMatchObject({
      committed: true,
      chip: { raw: 'is:pinned', kind: 'scope', negated: false },
    });
    expect(run('is:pi', 5, { completeScope: 'nope' })).toEqual({ committed: false });
    expect(run('foo', 3, { completeScope: 'pinned' })).toEqual({ committed: false });
    expect(commitOnKey(' ', 'is:pi', 5)).toEqual({ committed: false });
    expect(commitOnKey(' ', 'react', 5)).toEqual({ committed: false });
    expect(commitOnKey(' ', 'repo:', 5)).toEqual({ committed: false });
    expect(commitOnKey(' ', 'is:foo', 6)).toEqual({ committed: false });
  });

  it('a committed chip never creates anything: it is only a string', () => {
    expect(run('#brandnew')).toMatchObject({ chip: { raw: '#brandnew', kind: 'tag' } });
  });

  it('a chip survives a round trip through parse', () => {
    const r = run('#Auth');
    if (!r.committed) throw new Error('expected a chip');
    expect(parse('', { committedChips: [r.chip.raw] }).include).toEqual(['auth']);
  });
});

describe('commitOnKey: Space and Tab commit, Enter never does', () => {
  it.each([' ', 'Tab'])('%j commits a complete token', (key) => {
    expect(commitOnKey(key, '#auth', 5)).toMatchObject({ committed: true, chip: { raw: '#auth' } });
  });
  it.each([
    'Enter',
    'NumpadEnter',
    'Escape',
    'a',
    'Backspace',
    'ArrowDown',
    '',
  ])('%j never commits', (key) => {
    expect(commitOnKey(key, '#auth', 5)).toEqual({ committed: false });
    expect(commitOnKey(key, '-draft', 6)).toEqual({ committed: false });
  });
});

describe('trailing prose punctuation and negated scopes in commit', () => {
  it.each([
    ['#auth,', '#auth'],
    ['#auth.', '#auth'],
    ['#auth;', '#auth'],
    ['#auth:', '#auth'],
    ['#auth!?', '#auth'],
    ['-#auth,', '-#auth'],
    ['#a:b,', '#a:b'],
    ['-is:pinned', '-is:pinned'],
  ])('%j commits as %s', (input, raw) => {
    expect(commit(input, input.length)).toMatchObject({ committed: true, chip: { raw } });
  });
  it('a tag that is only punctuation is not a chip', () => {
    expect(commit('#,', 2)).toEqual({ committed: false });
    // An unknown negated scope stays text: it filters (as a negated term) but is not a chip.
    expect(commit('-is:foo', 7)).toEqual({ committed: false });
  });
  it('a trailing -is:pi offers scope completions and filters nothing', () => {
    const q = parse('-is:pi');
    expect(q.negScopes).toEqual([]);
    expect(q.negTerms).toEqual([]);
    expect(q.completion).toMatchObject({ kind: 'scope', negated: true, candidates: ['pinned'] });
  });
});

describe('backspaceTarget', () => {
  it('on empty input it names the last chip', () => {
    expect(backspaceTarget('', ['#a', '-#b'])).toEqual({ remove: 'chip', index: 1, raw: '-#b' });
  });
  it('removes nothing with text (even a space) or with no chips', () => {
    expect(backspaceTarget(' ', ['#a'])).toBeNull();
    expect(backspaceTarget('x', ['#a'])).toBeNull();
    expect(backspaceTarget('', [])).toBeNull();
  });
});

describe('performance and robustness', () => {
  const CI_MARGIN = 3;

  it(`parses 10k characters under ${5 * CI_MARGIN} ms on CI (5 ms budget x ${CI_MARGIN})`, () => {
    const big = Array.from({ length: 1500 }, (_, i) => `#t${i} -x${i} w${i}`)
      .join(' ')
      .slice(0, 10_000);
    parse(big); // warm the JIT
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 3; i += 1) {
      const t0 = performance.now();
      const q = parse(big);
      best = Math.min(best, performance.now() - t0);
      expect(q.include.length).toBeGreaterThan(100);
    }
    expect(big.length).toBeGreaterThanOrEqual(10_000);
    expect(best).toBeLessThan(5 * CI_MARGIN);
  });

  it('survives one 10k-character token', () => {
    const t0 = performance.now();
    expect(parse('#'.repeat(10_000)).include).toEqual([]);
    expect(parse('a'.repeat(10_000)).terms).toHaveLength(1);
    expect(performance.now() - t0).toBeLessThan(50 * CI_MARGIN);
  });
});

describe('properties', () => {
  const anyText = fc.oneof(
    fc.string({ unit: 'binary', maxLength: 60 }),
    fc.string({ maxLength: 60 }),
    fc
      .array(
        fc.constantFrom(
          '#',
          '-',
          '-#',
          'is:',
          'repo:',
          'key:',
          '>',
          '@',
          '!',
          ' ',
          '\n',
          'a',
          'B',
          'pinned',
          'open',
          ':',
          'é',
          '🔥',
          'İ'
        ),
        { maxLength: 14 }
      )
      .map((p) => p.join(''))
  );

  it('parse never throws, whatever the input', () => {
    fc.assert(
      fc.property(anyText, fc.array(anyText, { maxLength: 3 }), (input, chips) => {
        const q = parse(input, { committedChips: chips });
        expect(q.include.every((t) => t.length > 0)).toBe(true);
        expect(q.scopes.every((s) => KNOWN_SCOPES.includes(s))).toBe(true);
      }),
      { numRuns: 500 }
    );
  });

  it('commit and backspaceTarget never throw and never leave a token behind', () => {
    fc.assert(
      fc.property(anyText, fc.integer({ min: -3, max: 80 }), (input, cursor) => {
        const r = commit(input, cursor);
        if (r.committed) {
          expect(r.cursor).toBeGreaterThanOrEqual(0);
          expect(r.cursor).toBeLessThanOrEqual(r.input.length);
          expect(parse('', { committedChips: [r.chip.raw] }).partialToken).toBeNull();
        }
        backspaceTarget(input, []);
      }),
      { numRuns: 500 }
    );
  });

  it('parse(serialize(parse(x))) keeps the same filters and partial token', () => {
    fc.assert(
      fc.property(anyText, fc.array(anyText, { maxLength: 2 }), (input, chips) => {
        const once = parse(input, { committedChips: chips });
        const again = parse(serialize(once));
        expect(filters(again)).toEqual(filters(once));
        if (once.mode === 'all') expect(again.partialToken?.raw).toBe(once.partialToken?.raw);
        // And serializing is a fixed point from there on.
        expect(serialize(parse(serialize(again)))).toBe(serialize(again));
      }),
      { numRuns: 1000 }
    );
  });
});
