import { describe, expect, it } from 'vitest';
import type { PageMeta, Tag } from '../db';
import { normalisedKey } from '../url-key';
import {
  ArchiveIndex,
  type ArchiveInput,
  type OpenTab,
  parse,
  type RankedResult,
  type RankInput,
  rank,
  resolveArchive,
} from './index';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

let tagSeq = 0;
const tagStore = new Map<string, Tag>();
function tag(name: string): Tag {
  let t = tagStore.get(name);
  if (!t) {
    tagSeq += 1;
    t = { id: `id-${tagSeq}`, name, key: name.toLowerCase(), color: 'blue', createdAt: 0 };
    tagStore.set(name, t);
  }
  return t;
}
function page(url: string, o: Partial<PageMeta> & { tags?: string[] } = {}): PageMeta {
  const { tags = [], ...rest } = o;
  return {
    key: normalisedKey(url),
    url,
    title: url,
    tagIds: tags.map((n) => tag(n).id),
    bookmarkId: 'bm',
    createdAt: NOW - 10 * DAY,
    updatedAt: NOW - DAY,
    retrievals: 0,
    ...rest,
  };
}
const tabOf = (id: number, url: string, o: Partial<OpenTab> = {}): OpenTab => ({
  id,
  windowId: 1,
  index: id,
  url,
  title: url,
  ...o,
});
const archive = (pages: PageMeta[], shelved?: Set<string>) =>
  new ArchiveIndex(resolveArchive(pages, [...tagStore.values()], shelved));

function run(
  q: string,
  o: Partial<RankInput> & { chips?: string[]; pages?: PageMeta[] } = {}
): RankedResult[] {
  const { chips, pages, ...rest } = o;
  return rank({
    query: parse(q, { committedChips: chips }),
    openTabs: [],
    mruOrder: [],
    archive: archive(pages ?? []),
    now: NOW,
    ...rest,
  });
}
const keys = (r: RankedResult[]) => r.map((x) => x.key);

describe('group order: open tabs, then archive, then workspaces', () => {
  it('puts tabs first (MRU), then archive, then workspaces', () => {
    const r = run('', {
      openTabs: [tabOf(1, 'https://a.com/'), tabOf(2, 'https://b.com/')],
      mruOrder: [2, 1],
      pages: [page('https://c.com/')],
      workspaces: [{ id: 'w', name: 'Work', tags: [] }],
    });
    expect(keys(r)).toEqual(['tab:2', 'tab:1', 'page:https://c.com', 'ws:w']);
  });

  it('tabs the tracker has not seen follow, newest lastAccessed first, then by id', () => {
    const r = run('', {
      openTabs: [
        tabOf(1, 'https://a.com/', { lastAccessed: 5 }),
        tabOf(2, 'https://b.com/', { lastAccessed: 9 }),
        tabOf(3, 'https://c.com/'),
        tabOf(4, 'https://d.com/'),
        tabOf(5, 'https://e.com/', { lastAccessed: 1 }),
      ],
      mruOrder: [5],
    });
    expect(keys(r)).toEqual(['tab:5', 'tab:2', 'tab:1', 'tab:3', 'tab:4']);
  });

  it('@ lists workspaces only, matched by name, prefix matches first', () => {
    const ws = [
      { id: '1', name: 'Frontend work', tags: [] },
      { id: '2', name: 'Work', tags: [] },
      { id: '3', name: 'Home', tags: [] },
    ];
    expect(keys(run('@wor', { workspaces: ws, openTabs: [tabOf(1, 'https://a.com/')] }))).toEqual([
      'ws:2',
      'ws:1',
    ]);
  });

  it('commands and dev modes return nothing here (M1c)', () => {
    expect(run('>stash', { openTabs: [tabOf(1, 'https://a.com/')] })).toEqual([]);
    expect(run('!staging')).toEqual([]);
  });

  it('limitPerGroup caps each group separately', () => {
    const r = run('', {
      limitPerGroup: 1,
      openTabs: [tabOf(1, 'https://a.com/'), tabOf(2, 'https://b.com/')],
      pages: [page('https://c.com/'), page('https://d.com/')],
    });
    expect(r).toHaveLength(2);
  });
});

describe('open and archived: shown once, as the open tab', () => {
  it('marks the tab archived and attaches the page and its tags', () => {
    const p = page('https://a.com/x', { tags: ['Auth'] });
    const r = run('', { openTabs: [tabOf(1, 'https://a.com/x')], pages: [p] });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: 'tab', archived: true, tagNames: ['Auth'] });
  });

  it('a tab that is not archived is not marked', () => {
    const r = run('', { openTabs: [tabOf(1, 'https://a.com/x')], pages: [page('https://z.com/')] });
    expect(r[0]).toMatchObject({ kind: 'tab', archived: false });
  });

  it('two tabs on one archived page: both show, the page does not repeat', () => {
    const r = run('', {
      openTabs: [tabOf(1, 'https://a.com/x'), tabOf(2, 'https://a.com/x')],
      pages: [page('https://a.com/x')],
    });
    expect(keys(r)).toEqual(['tab:1', 'tab:2']);
  });

  it('the open tab inherits the page tags for filtering', () => {
    const tabs = [tabOf(1, 'https://a.com/x'), tabOf(2, 'https://b.com/y')];
    const pages = [page('https://a.com/x', { tags: ['react'] })];
    expect(keys(run('#react ', { openTabs: tabs, pages }))).toEqual(['tab:1']);
    expect(keys(run('is:untagged ', { openTabs: tabs, pages }))).toEqual(['tab:2']);
  });
});

describe('filters apply to every group', () => {
  const tabs = [tabOf(1, 'https://a.com/one', { title: 'One' })];
  const pages = [
    page('https://a.com/one', { tags: ['x'], title: 'One' }),
    page('https://b.com/two', { tags: ['x', 'y'], title: 'Two' }),
    page('https://c.com/three', { tags: ['y'], title: 'Three' }),
    page('https://d.com/four', { title: 'Four' }),
  ];
  const ws = [
    { id: 'wx', name: 'X stuff', tags: ['x'] },
    { id: 'wy', name: 'Y stuff', tags: ['y'] },
  ];

  it('include tags need every tag; the tag filter is applied before scoring', () => {
    expect(keys(run('#x #y ', { pages }))).toEqual(['page:https://b.com/two']);
  });

  it('exclude wins, even over an include of the same tag', () => {
    expect(keys(run('#x -#x ', { pages, openTabs: tabs, workspaces: ws }))).toEqual([]);
    expect(keys(run('#x -#y ', { pages, openTabs: tabs, workspaces: ws }))).toEqual([
      'tab:1',
      'ws:wx',
    ]);
  });

  it('an excluded tag removes tabs, archive and workspaces alike', () => {
    expect(keys(run('-#x ', { pages, openTabs: tabs, workspaces: ws }))).toEqual([
      'page:https://c.com/three',
      'page:https://d.com/four',
      'ws:wy',
    ]);
  });

  it('a term present only in the URL still matches; a negated one excludes', () => {
    const p = [
      page('https://zebra.example/a', { title: 'Stripes' }),
      page('https://b.com/', { title: 'Plain' }),
    ];
    expect(keys(run('zebra ', { pages: p }))).toEqual(['page:https://zebra.example/a']);
    expect(keys(run('-zebra ', { pages: p }))).toEqual(['page:https://b.com']);
    expect(
      keys(
        run('-zebra ', {
          pages: p,
          openTabs: [tabOf(1, 'https://zebra.example/q', { title: 'Q' })],
        })
      )
    ).toEqual(['page:https://b.com']);
  });

  it('a negated term does not look at tags or notes', () => {
    const p = [page('https://a.com/', { title: 'A', tags: ['draft'], note: 'draft notes' })];
    expect(keys(run('-draft ', { pages: p }))).toEqual(['page:https://a.com']);
  });

  it('live exclusion while typing applies', () => {
    const p = [
      page('https://a.com/', { title: 'Apple' }),
      page('https://b.com/', { title: 'Berry' }),
    ];
    expect(keys(run('-ap', { pages: p }))).toEqual(['page:https://b.com']);
  });

  it('terms search title, url, tags and note', () => {
    const p = [
      page('https://a.com/', { title: 'Alpha' }),
      page('https://b.com/needle', { title: 'Beta' }),
      page('https://c.com/', { title: 'Gamma', tags: ['needle'] }),
      page('https://d.com/', { title: 'Delta', note: 'a needle here' }),
      page('https://e.com/', { title: 'Epsilon' }),
    ];
    expect(new Set(keys(run('needle ', { pages: p })))).toEqual(
      new Set(['page:https://b.com/needle', 'page:https://c.com', 'page:https://d.com'])
    );
  });

  it('every term must match', () => {
    const p = [
      page('https://a.com/', { title: 'red apple' }),
      page('https://b.com/', { title: 'red car' }),
    ];
    expect(keys(run('red apple ', { pages: p }))).toEqual(['page:https://a.com']);
  });

  it('a partial #tag filters to tags starting with it', () => {
    expect(keys(run('#', { pages })).length).toBe(4);
    expect(keys(run('#y', { pages })).sort()).toEqual([
      'page:https://b.com/two',
      'page:https://c.com/three',
    ]);
    expect(keys(run('#zzz', { pages }))).toEqual([]);
  });

  it('is:pinned, is:open, is:suspended, is:shelved', () => {
    const t = [
      tabOf(1, 'https://a.com/', { pinned: true }),
      tabOf(2, 'https://b.com/', { suspended: true }),
      tabOf(3, 'https://c.com/'),
    ];
    const p = [page('https://z.com/'), page('https://s.com/')];
    expect(keys(run('is:pinned ', { openTabs: t, pages: p }))).toEqual(['tab:1']);
    expect(keys(run('is:suspended ', { openTabs: t, pages: p }))).toEqual(['tab:2']);
    expect(keys(run('is:open ', { openTabs: t, pages: p }))).toEqual(['tab:1', 'tab:2', 'tab:3']);
    expect(
      keys(
        run('is:shelved ', {
          openTabs: t,
          archive: archive(p, new Set([normalisedKey('https://s.com/')])),
        })
      )
    ).toEqual(['page:https://s.com']);
  });

  it('is:snoozed keeps only saved pages that are asleep; -is:snoozed the others; never an open tab', () => {
    const p = [page('https://z.com/'), page('https://s.com/')];
    const idx = new ArchiveIndex(
      resolveArchive(
        p,
        [...tagStore.values()],
        new Set(),
        new Set([normalisedKey('https://s.com/')])
      )
    );
    const t = [tabOf(1, 'https://a.com/')];
    expect(keys(run('is:snoozed ', { openTabs: t, archive: idx }))).toEqual(['page:https://s.com']);
    expect(keys(run('-is:snoozed ', { openTabs: t, archive: idx }))).toEqual([
      'tab:1',
      'page:https://z.com',
    ]);
  });

  it('-is: negates a scope; reserved scopes (pr, flagged) filter nothing', () => {
    const t = [tabOf(1, 'https://a.com/', { pinned: true }), tabOf(2, 'https://b.com/')];
    expect(keys(run('-is:pinned ', { openTabs: t }))).toEqual(['tab:2']);
    expect(keys(run('-is:open ', { openTabs: t, pages: [page('https://z.com/')] }))).toEqual([
      'page:https://z.com',
    ]);
    expect(keys(run('-is:untagged is:open ', { openTabs: t }))).toEqual([]);
    expect(keys(run('-is:pr -is:flagged ', { openTabs: t }))).toEqual(['tab:1', 'tab:2']);
  });

  it('is:dup keeps only tabs flagged as duplicates; -is:dup the others', () => {
    const t = [tabOf(1, 'https://a.com/', { duplicate: true }), tabOf(2, 'https://b.com/')];
    expect(keys(run('is:dup ', { openTabs: t }))).toEqual(['tab:1']);
    expect(keys(run('-is:dup ', { openTabs: t }))).toEqual(['tab:2']);
  });

  it('is:flagged keeps only tabs flagged for memory or budget; -is:flagged the others', () => {
    const t = [tabOf(1, 'https://a.com/', { flagged: true }), tabOf(2, 'https://b.com/')];
    expect(keys(run('is:flagged ', { openTabs: t }))).toEqual(['tab:1']);
    expect(keys(run('-is:flagged ', { openTabs: t }))).toEqual(['tab:2']);
  });

  it('reserved scopes and kv filters are accepted and filter nothing yet', () => {
    expect(keys(run('is:pr repo:tags key:ENG-1 ', { pages })).length).toBe(4);
  });

  it.each([
    ['positive', 'is:pinned '],
    ['negative', '-is:pinned '],
    ['reserved positive', 'is:pr '],
    ['reserved negative', '-is:pr '],
    ['flagged', 'is:flagged '],
    ['duplicate', 'is:dup '],
    ['kv', 'repo:tags '],
  ])('a %s scope or kv filter hides workspaces (they are not pages)', (_name, query) => {
    expect(keys(run('', { workspaces: ws }))).toEqual(['ws:wx', 'ws:wy']);
    expect(keys(run(query, { workspaces: ws }))).toEqual([]);
  });

  it('committed chips filter like typed tokens', () => {
    expect(keys(run('', { pages, chips: ['#x', '-#y'] }))).toEqual(['page:https://a.com/one']);
  });
});

describe('archive ordering', () => {
  it('is recency alone with no terms; ties break deterministically on updatedAt then key', () => {
    const p = [
      page('https://b.com/', { updatedAt: NOW - DAY }),
      page('https://a.com/', { updatedAt: NOW - DAY }),
      page('https://old.com/', { updatedAt: NOW - 40 * DAY }),
      page('https://new.com/', { updatedAt: NOW - 1000 }),
    ];
    const order = keys(run('', { pages: p }));
    expect(order).toEqual([
      'page:https://new.com',
      'page:https://a.com',
      'page:https://b.com',
      'page:https://old.com',
    ]);
    expect(keys(run('', { pages: [...p].reverse() }))).toEqual(order);
  });

  it('a stronger keyword match beats a slightly newer weak one', () => {
    const p = [
      page('https://a.com/1', { title: 'react hooks guide react', updatedAt: NOW - 5 * DAY }),
      page('https://b.com/2', { title: 'unrelated', note: 'react', updatedAt: NOW - 1000 }),
    ];
    expect(keys(run('react ', { pages: p }))[0]).toBe('page:https://a.com/1');
  });

  it('title weighs more than the URL', () => {
    const p = [
      page('https://a.com/react', { title: 'something' }),
      page('https://b.com/x', { title: 'React' }),
    ];
    expect(keys(run('react ', { pages: p }))[0]).toBe('page:https://b.com/x');
  });

  it('prefix matches while typing, and substring-only matches still pass the filter', () => {
    const p = [page('https://a.com/', { title: 'Typescript handbook' })];
    expect(keys(run('typesc', { pages: p }))).toEqual(['page:https://a.com']);
    expect(keys(run('cript', { pages: p }))).toEqual(['page:https://a.com']);
  });

  it('retrievals give a small boost', () => {
    const p = [
      page('https://a.com/', { title: 'doc', retrievals: 0 }),
      page('https://b.com/', { title: 'doc', retrievals: 20 }),
    ];
    expect(keys(run('', { pages: p }))[0]).toBe('page:https://b.com');
  });

  it('is case-insensitive and unicode-aware', () => {
    const p = [page('https://a.com/', { title: 'Ünïcode ÉCOLE 日本語' })];
    expect(keys(run('école ', { pages: p }))).toHaveLength(1);
    expect(keys(run('日本語 ', { pages: p }))).toHaveLength(1);
    expect(keys(run('ÜNÏ', { pages: p }))).toHaveLength(1);
  });
});

describe('scoring and caps (pinned by relative order, not by constants)', () => {
  it('limitPerGroup caps tabs, archive and workspaces each', () => {
    const tabs = ['a', 'b', 'c'].map((n, i) => tabOf(i + 1, `https://t${n}.com/`));
    const pages = ['a', 'b', 'c'].map((n) =>
      page(`https://p${n}.com/`, { updatedAt: NOW - (n.charCodeAt(0) - 96) * DAY })
    );
    const ws = ['A', 'B', 'C'].map((n) => ({ id: n, name: `W${n}`, tags: [] }));
    const r = run('', {
      openTabs: tabs,
      mruOrder: [1, 2, 3],
      pages,
      workspaces: ws,
      limitPerGroup: 2,
    });
    expect(keys(r)).toEqual([
      'tab:1',
      'tab:2',
      'page:https://pa.com',
      'page:https://pb.com',
      'ws:A',
      'ws:B',
    ]);
    expect(run('', { openTabs: tabs, pages, workspaces: ws })).toHaveLength(9);
  });

  it('keyword relevance outweighs recency: a strong old match beats a weak brand-new one', () => {
    const p = [
      page('https://old.com/1', { title: 'react react react', updatedAt: NOW - 200 * DAY }),
      page('https://new.com/2', { title: 'misc', note: 'a react note', updatedAt: NOW }),
    ];
    expect(keys(run('react ', { pages: p }))[0]).toBe('page:https://old.com/1');
  });

  it('with equal keyword relevance the newer page wins', () => {
    const p = [
      page('https://old.com/1', { title: 'react guide', updatedAt: NOW - 100 * DAY }),
      page('https://new.com/2', { title: 'react guide', updatedAt: NOW - 1 * DAY }),
    ];
    expect(keys(run('react ', { pages: p }))[0]).toBe('page:https://new.com/2');
  });

  it('with a query, recency still counts: 1 day old beats 20 days old with 20 retrievals', () => {
    const fresh = page('https://a.com/fresh', {
      title: 'react guide',
      updatedAt: NOW - DAY,
      retrievals: 0,
    });
    const stale = page('https://a.com/stale', {
      title: 'react guide',
      updatedAt: NOW - 20 * DAY,
      retrievals: 20,
    });
    expect(keys(run('react ', { pages: [stale, fresh] }))[0]).toBe('page:https://a.com/fresh');
  });

  it('recency decays over weeks, not days: 30 days old still beats 45 days old with 20 retrievals', () => {
    const month = page('https://a.com/30d', { updatedAt: NOW - 30 * DAY, retrievals: 0 });
    const older = page('https://a.com/45d', { updatedAt: NOW - 45 * DAY, retrievals: 20 });
    expect(keys(run('', { pages: [older, month] }))[0]).toBe('page:https://a.com/30d');
  });

  it('prefix matching: a title word that starts with the typed text outranks a mere substring', () => {
    const p = [
      page('https://sub.com/1', { title: 'nottypescript', updatedAt: NOW }),
      page('https://pre.com/2', { title: 'typescript', updatedAt: NOW - 30 * DAY }),
    ];
    expect(keys(run('typesc', { pages: p }))).toEqual([
      'page:https://pre.com/2',
      'page:https://sub.com/1',
    ]);
  });

  it('recency decays with age, gradually: a few days of age can be offset by a retrieval bonus, not by many', () => {
    // 3 days old (no retrievals) beats 5 days old with 20 retrievals; 5 days old with 20
    // retrievals beats 40 days old with none.
    const three = page('https://a.com/3d', { updatedAt: NOW - 3 * DAY, retrievals: 0 });
    const five = page('https://a.com/5d', { updatedAt: NOW - 5 * DAY, retrievals: 20 });
    const forty = page('https://a.com/40d', { updatedAt: NOW - 40 * DAY, retrievals: 0 });
    expect(keys(run('', { pages: [forty, five, three] }))).toEqual([
      'page:https://a.com/3d',
      'page:https://a.com/5d',
      'page:https://a.com/40d',
    ]);
  });
});

describe('a page whose tag was deleted', () => {
  it('still ranks, untagged, and does not crash or show a phantom tag', () => {
    const p = page('https://a.com/', { title: 'Orphan' });
    p.tagIds = ['deleted-tag-id', tag('kept').id];
    const r = run('', { pages: [p] });
    expect(r[0]).toMatchObject({ kind: 'archive', tagNames: ['kept'] });
    const lone = page('https://b.com/', { title: 'Lone' });
    lone.tagIds = ['deleted-tag-id'];
    expect(keys(run('is:untagged ', { pages: [lone] }))).toEqual(['page:https://b.com']);
    expect(keys(run('#deleted-tag-id ', { pages: [lone] }))).toEqual([]);
  });
});

describe('resolveArchive: ghost records', () => {
  const bare = (url: string, o: Partial<PageMeta> & { tags?: string[] } = {}) => ({
    ...page(url, o),
    bookmarkId: undefined,
  });
  it('skips a record with no bookmark, no surviving tag and no note', () => {
    const ghost = bare('https://a.com/g');
    const orphaned = { ...bare('https://a.com/o'), tagIds: ['deleted'] };
    expect(resolveArchive([ghost, orphaned], [])).toEqual([]);
  });
  it('keeps a tagged-but-never-stashed page, a noted page and a bookmarked page', () => {
    const tagged = bare('https://a.com/t', { tags: ['x'] });
    const noted = bare('https://a.com/n', { note: 'remember' });
    const stashed = page('https://a.com/s');
    const out = resolveArchive([tagged, noted, stashed], [...tagStore.values()]);
    expect(out.map((i) => i.page.url)).toEqual([
      'https://a.com/t',
      'https://a.com/n',
      'https://a.com/s',
    ]);
    expect(keys(run('#x ', { archive: new ArchiveIndex(out) }))).toEqual(['page:https://a.com/t']);
  });
});

describe('ArchiveIndex.sync', () => {
  it('picks up changed titles and removed pages without a rebuild', () => {
    const a = page('https://a.com/', { title: 'before' });
    const b = page('https://b.com/', { title: 'other' });
    const index = new ArchiveIndex(resolveArchive([a, b], []));
    const ranked = (q: string) =>
      keys(rank({ query: parse(q), openTabs: [], mruOrder: [], archive: index, now: NOW }));
    expect(ranked('before ')).toEqual(['page:https://a.com']);
    index.sync(resolveArchive([{ ...a, title: 'after', updatedAt: a.updatedAt + 1 }], []));
    expect(index.size).toBe(1);
    expect(ranked('before ')).toEqual([]);
    expect(ranked('after ')).toEqual(['page:https://a.com']);
  });

  it('vacuums only when a sync discarded something', () => {
    const a = page('https://a.com/', { title: 'a' });
    const b = page('https://b.com/', { title: 'b' });
    const index = new ArchiveIndex(resolveArchive([a, b], []));
    index.sync(resolveArchive([a, b], []));
    expect(index.stats).toEqual({ added: 2, discarded: 0, vacuums: 0 });
    index.sync(resolveArchive([a], []));
    expect(index.stats).toMatchObject({ discarded: 1, vacuums: 1 });
    index.sync(resolveArchive([a], []));
    expect(index.stats.vacuums).toBe(1);
  });

  it('sees a renamed tag (same page, new tag names)', () => {
    const t: Tag = { id: 'T', name: 'old', key: 'old', color: 'red', createdAt: 0 };
    const p = { ...page('https://a.com/'), tagIds: ['T'] };
    const index = new ArchiveIndex(resolveArchive([p], [t]));
    const q = (s: string) =>
      keys(rank({ query: parse(s), openTabs: [], mruOrder: [], archive: index, now: NOW }));
    expect(q('#old ')).toHaveLength(1);
    index.sync(resolveArchive([p], [{ ...t, name: 'new', key: 'new' }]));
    expect(q('#old ')).toEqual([]);
    expect(q('#new ')).toHaveLength(1);
  });
});

describe('scale', () => {
  // The §7.6 search budget is 150 ms. CI machines are slower and noisier, so the assertion is 3x.
  const BUDGET_MS = 150;
  const CI_MARGIN = 3;

  it(`ranks 10k archive items under ${BUDGET_MS * CI_MARGIN} ms (budget ${BUDGET_MS} ms x ${CI_MARGIN})`, () => {
    const words = [
      'react',
      'hooks',
      'auth',
      'tokens',
      'deploy',
      'pipeline',
      'billing',
      'invoice',
      'graph',
      'query',
    ];
    const items: ArchiveInput[] = Array.from({ length: 10_000 }, (_, i) => {
      const w = (n: number) => words[(i * 7 + n) % words.length];
      return {
        page: {
          key: `https://site${i % 200}.example/p/${i}`,
          url: `https://site${i % 200}.example/p/${i}`,
          title: `${w(0)} ${w(1)} ${w(2)} ${i}`,
          tagIds: [`t${i % 20}`],
          createdAt: i,
          updatedAt: NOW - (i % 400) * DAY,
          retrievals: i % 5,
        },
        tagNames: [`tag${i % 20}`, `group${i % 7}`],
      };
    });
    const t0 = performance.now();
    const index = new ArchiveIndex(items);
    const build = performance.now() - t0;
    const queries = [
      '',
      'react',
      'react hooks',
      '#tag3 deploy',
      '-react auth',
      'is:untagged pipe',
      'zzzz',
    ];
    const timings = queries.map((q) => {
      const parsed = parse(q);
      rank({ query: parsed, openTabs: [], mruOrder: [], archive: index, now: NOW }); // warm
      const s = performance.now();
      const r = rank({
        query: parsed,
        openTabs: [],
        mruOrder: [],
        archive: index,
        now: NOW,
        limitPerGroup: 50,
      });
      return { q, ms: performance.now() - s, n: r.length };
    });
    console.info(
      `rank 10k: index build ${build.toFixed(0)} ms; ${timings.map((t) => `${JSON.stringify(t.q)} ${t.ms.toFixed(1)} ms`).join(', ')}`
    );
    for (const t of timings)
      expect(t.ms, `query ${JSON.stringify(t.q)}`).toBeLessThan(BUDGET_MS * CI_MARGIN);
    expect(timings.find((t) => t.q === 'react')?.n).toBeGreaterThan(0);
    expect(build).toBeLessThan(5000);
  });
});
