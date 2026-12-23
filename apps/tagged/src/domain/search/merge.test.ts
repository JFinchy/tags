import { describe, expect, it } from 'vitest';
import type { RankedResult } from '../palette';
import { mergeMeaning } from './merge';

const page = (name: string, title = name, tagNames: string[] = []): RankedResult => ({
  kind: 'archive',
  key: `page:${name}`,
  page: {
    key: name,
    url: `https://x.example/${name}`,
    title,
    tagIds: [],
    createdAt: 1,
    updatedAt: 1,
    retrievals: 0,
  },
  tagNames,
  shelved: false,
  score: 0,
});
const tab = (name: string): RankedResult => ({
  kind: 'tab',
  key: `tab:${name}`,
  tab: { id: 1, windowId: 1, url: `https://x.example/${name}`, title: name },
  archived: true,
  page: (page(name) as Extract<RankedResult, { kind: 'archive' }>).page,
  tagNames: [],
});
const keys = (rows: RankedResult[]) => rows.map((r) => r.key.replace(/^\w+:/, ''));

describe('hybrid ranking', () => {
  const terms = ['vacuum'];

  it('is the keyword list untouched with nothing from meaning', () => {
    const keyword = [tab('t'), page('a'), page('b')];
    expect(mergeMeaning(keyword, [], terms, 0)).toEqual(keyword);
    expect(mergeMeaning(keyword, [page('z')], [], 0)).toEqual(keyword);
  });

  it('keeps exact title, URL and tag matches above any fuzzy meaning match', () => {
    const keyword = [
      page('title', 'Vacuum guide'),
      page('vacuum-url', 'Other'),
      page('tag', 'Other', ['vacuum']),
    ];
    const merged = mergeMeaning(keyword, [page('fuzzy'), page('tag')], terms, -1);
    expect(keys(merged)).toEqual(['title', 'vacuum-url', 'tag', 'fuzzy']);
  });

  it('counts all the words, in any order, in title, URL or tags as a keyword match', () => {
    const keyword = [
      page('loose', 'Vacuum cleaners'),
      page('title', 'Postgres vacuum guide'),
      page('split', 'Postgres notes', ['vacuum']),
      page('postgres-url', 'Vacuum'),
    ];
    const merged = mergeMeaning(keyword, [page('fuzzy')], ['vacuum', 'postgres'], -1);
    expect(keys(merged)).toEqual(['title', 'split', 'postgres-url', 'loose', 'fuzzy']);
  });

  it('fuses looser keyword matches with meaning by reciprocal rank', () => {
    const keyword = [page('loose1', 'x'), page('loose2', 'y')];
    const merged = mergeMeaning(keyword, [page('only'), page('loose2')], terms, -1);
    // loose2 is in both lists, so it leads; then the two first places tie, keyword first.
    expect(keys(merged)).toEqual(['loose2', 'loose1', 'only']);
  });

  it('never moves the selected row or anything above it', () => {
    const keyword = [page('a', 'x'), page('b', 'y'), page('c', 'z')];
    const meaning = [page('c'), page('new'), page('a')];
    for (let selected = 0; selected < keyword.length; selected += 1) {
      const merged = mergeMeaning(keyword, meaning, terms, selected);
      expect(merged.slice(0, selected + 1)).toEqual(keyword.slice(0, selected + 1));
      expect(merged).toHaveLength(4);
    }
  });

  it('lists a tab found by meaning with the saved pages, after the keyword tabs', () => {
    const merged = mergeMeaning([tab('open')], [tab('open'), tab('other')], terms, 0);
    expect(keys(merged)).toEqual(['open', 'other']);
    expect(merged[1]).toMatchObject({ viaMeaning: true });
  });

  it('shows meaning results when keywords find nothing', () => {
    expect(keys(mergeMeaning([], [page('a'), page('b')], terms, 0))).toEqual(['a', 'b']);
  });

  it('leaves the list alone while a workspace is selected', () => {
    const keyword: RankedResult[] = [
      { kind: 'workspace', key: 'ws:1', workspace: { id: '1', name: 'w', tags: [] } },
    ];
    expect(mergeMeaning(keyword, [page('a')], terms, 0)).toEqual(keyword);
  });

  it('keeps keyword workspaces, last, when meaning results join', () => {
    const ws: RankedResult = {
      kind: 'workspace',
      key: 'ws:1',
      workspace: { id: '1', name: 'w', tags: [] },
    };
    const merged = mergeMeaning([page('vacuum'), ws], [page('other')], terms, 0);
    expect(keys(merged)).toEqual(['vacuum', 'other', '1']);
  });
});
