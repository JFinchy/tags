import { describe, expect, it } from 'vitest';
import { conflictingTags, matchWorkspace } from '../workspaces/match';
import {
  ancestorNames,
  effectiveColors,
  keyCovers,
  leafName,
  movedName,
  segmentPrefix,
  tagCovers,
  tagTree,
  termWithin,
} from './match';
import { normaliseTagName } from './names';
import { newTagName } from './tags';

describe('the matching function', () => {
  it.each([
    ['work', 'work', true],
    ['work', 'work/client-a', true],
    ['work', 'Work/Client-A/x', true],
    ['#work', 'work/client-a', true],
    ['work', 'workshop', false],
    ['work', 'workshop/a', false],
    ['work', 'homework', false],
    ['work', 'a/work', false],
    ['work/client', 'work/client-a', false],
    ['work/client-a', 'work', false],
    ['=#work', 'work', true],
    ['=#Work', 'work', true],
    ['=#work', 'work/client-a', false],
    ['ci', 'ci/cd', true],
    ['', 'work', false],
    ['#', 'work', false],
    ['=#', 'work', false],
  ])('%s covers %s: %s', (term, name, covers) => {
    expect(tagCovers(term, name)).toBe(covers);
  });

  it('keyCovers is the same test on folded keys', () => {
    expect(keyCovers('work', 'work/a')).toBe(true);
    expect(keyCovers('work', 'workshop')).toBe(false);
    expect(keyCovers('=#work', 'work/a')).toBe(false);
    expect(keyCovers('', '/a')).toBe(false);
  });

  it('knows when one term is inside another', () => {
    expect(termWithin('work/a', 'work')).toBe(true);
    expect(termWithin('=#work', 'work')).toBe(true);
    expect(termWithin('work', '=#work')).toBe(false);
    expect(termWithin('work', 'work/a')).toBe(false);
    expect(termWithin('workshop', 'work')).toBe(false);
  });

  it('autocomplete matches the start of any segment only', () => {
    expect(segmentPrefix('work/client-a', 'cli')).toBe(true);
    expect(segmentPrefix('work/client-a', 'wor')).toBe(true);
    expect(segmentPrefix('work/client-a', 'ent')).toBe(false);
  });

  it('old names with empty segments keep working', () => {
    expect(ancestorNames('a//b')).toEqual(['a']);
    expect(ancestorNames('/a')).toEqual([]);
    expect(ancestorNames('a/')).toEqual([]);
    expect(leafName('a/')).toBe('a');
    expect(leafName('/')).toBe('/');
  });

  it('moves whole segments and keeps the child spelling', () => {
    expect(movedName('Work/ClientA', 'work', 'job')).toBe('job/ClientA');
    expect(movedName('=#work', 'work', 'job')).toBe('=#job');
    expect(movedName('workshop', 'work', 'job')).toBeUndefined();
  });

  it('builds a tree with parents that exist only through children', () => {
    const [a] = tagTree([{ name: 'a/b/c' }, { name: 'a/x' }]);
    expect(a?.item).toBeUndefined();
    expect(a?.children.map((n) => [n.name, n.depth])).toEqual([
      ['a/b', 1],
      ['a/x', 1],
    ]);
  });

  it('inherits the nearest ancestor colour unless one is set', () => {
    const colors = effectiveColors([
      { name: 'a', color: 'red' },
      { name: 'a/b/c', color: 'blue', inherits: true },
      { name: 'a/d', color: 'pink', colorSet: true, inherits: true },
      { name: 'a/d/e', color: 'cyan', inherits: true },
      { name: 'z/y', color: 'green', inherits: true },
      { name: 'a/old', color: 'grey' },
    ]);
    expect(colors).toEqual({
      a: 'red',
      'a/b/c': 'red',
      'a/d': 'pink',
      'a/d/e': 'pink',
      'z/y': 'green',
      // From before nesting: it keeps the colour it shows today.
      'a/old': 'grey',
    });
  });
});

describe('nested names', () => {
  it('trims spaces around slashes and changes nothing else about them', () => {
    expect(normaliseTagName(' work / client a ')).toBe('work/client-a');
    expect(normaliseTagName('a//b/')).toBe('a//b/');
  });

  it('gives a new typed tag no empty segments and at most three levels', () => {
    expect(newTagName('/work//a/')).toBe('work/a');
    expect(newTagName('a/b/c')).toBe('a/b/c');
    expect(() => newTagName('a/b/c/d')).toThrow();
    expect(() => newTagName('//')).toThrow();
  });
});

describe('workspaces over a subtree', () => {
  const items = [
    { tagNames: ['work/client-a'] },
    { tagNames: ['work', 'work/Old/x'] },
    { tagNames: ['workshop'] },
    { tagNames: ['work'] },
  ];

  it('includes children and lets an exclude win, naming the real child', () => {
    const r = matchWorkspace({ include: ['work'], exclude: ['work/old'] }, items);
    expect(r.matched).toEqual([items[0], items[3]]);
    expect(r.bumped).toEqual([{ item: items[1], because: ['work/Old/x'] }]);
  });

  it('an exclude of the parent wins over an include of the child', () => {
    const r = matchWorkspace({ include: ['work/client-a'], exclude: ['work'] }, items);
    expect(r.matched).toEqual([]);
    expect(r.bumped).toEqual([{ item: items[0], because: ['work/client-a'] }]);
    expect(conflictingTags({ include: ['work/client-a'], exclude: ['work'] })).toEqual([
      'work/client-a',
    ]);
  });

  it('=#work takes the parent alone', () => {
    const r = matchWorkspace({ include: ['=#work'], exclude: [] }, items);
    expect(r.matched).toEqual([items[1], items[3]]);
    expect(conflictingTags({ include: ['work'], exclude: ['=#work'] })).toEqual([]);
  });
});
