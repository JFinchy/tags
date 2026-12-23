import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * M4-4: whether a tag matches a name is decided in `match.ts`. These patterns are the ways a new
 * direct comparison would be written. A hit that is right (identity, not coverage) is listed below
 * with its reason; anything else must use match.ts.
 */
const DIRECT: RegExp[] = [
  // tagKey(a) === tagKey(b): use sameTag or tagCovers.
  /\btagKey\([^()]*\)\s*[!=]==/,
  /[!=]==\s*tagKey\(/,
  // A tag list or a set of tag keys asked for one name.
  /\b(tagNames|tagKeys|dropTags|defaultTags|include|exclude)\??\.(includes|indexOf)\(/,
  /\b(tagNames|tagKeys|dropTags|addTags)\b[^;\n]*\.map\((fold|tagKey)\)\)?\.has\(/,
  // A tag name or key compared as a prefix.
  /\b(tag|tagName|tagKey|tag\.name|tag\.key|t\.name|t\.key)\.startsWith\(/,
];

const ALLOWED: Record<string, string> = {};

const SRC = join(__dirname, '..', '..');

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [path] : [];
  });

const hits = (code: string) => code.split('\n').filter((line) => DIRECT.some((r) => r.test(line)));

describe('tag comparisons live in match.ts', () => {
  it.each([
    'if (tagKey(a) === tagKey(b)) return;',
    'return x.key !== tagKey(name);',
    'if (page.tagNames.includes(name)) return;',
    'return q.exclude.indexOf(t) >= 0;',
    'if (tag.name.startsWith(prefix)) return;',
  ])('the patterns catch %s', (line) => {
    expect(hits(line)).toHaveLength(1);
  });

  it('no file outside match.ts compares tag names directly', () => {
    const found = sources(SRC)
      .filter((p) => !p.endsWith('domain/tags/match.ts'))
      .flatMap((p) => hits(readFileSync(p, 'utf8')).map((l) => `${relative(SRC, p)}: ${l.trim()}`))
      .filter((hit) => !(hit in ALLOWED));
    expect(found).toEqual([]);
  });
});
