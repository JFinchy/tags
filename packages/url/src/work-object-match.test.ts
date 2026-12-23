import { describe, expect, it } from 'vitest';
import { findDuplicateTab, type UrlMatchStrategy } from './index.js';
import { normalizeUrlForMatch } from './url-matching.js';
import { workObjectMatchKey } from './work-objects.js';

/**
 * "One PR = one page" (§7.17) slotted into the same matcher No Twins runs: a strategy may carry
 * `workObjectKey` (the injected `workObjectMatchKey`), and `normalizeUrlForMatch` then returns
 * that provider-aware key for work-object URLs instead of the URL itself. Everything else — hash
 * routes, significant queries, every existing strategy (§7.16 rule 7) — behaves exactly as
 * before, because the field defaults to absent and non-work URLs never take the work key.
 */

const STRICT: UrlMatchStrategy = { ignorePath: false, ignoreQueryString: false, ignoreHash: false };
const COLLAPSE: UrlMatchStrategy = { ...STRICT, workObjectKey: workObjectMatchKey };
const COLLAPSE_IGNORE_QUERY: UrlMatchStrategy = {
  ignorePath: false,
  ignoreQueryString: true,
  ignoreHash: true,
  workObjectKey: workObjectMatchKey,
};

const PR = 'https://github.com/ledger/ledger/pull/482';

const same = (a: string, b: string, s: UrlMatchStrategy): boolean =>
  normalizeUrlForMatch(a, s) === normalizeUrlForMatch(b, s);

describe('normalizeUrlForMatch with workObjectKey', () => {
  it('a PR and its sub-pages are the same page', () => {
    expect(same(PR, `${PR}/files`, COLLAPSE)).toBe(true);
    expect(same(PR, `${PR}/commits`, COLLAPSE)).toBe(true);
    expect(same(PR, `${PR}/checks`, COLLAPSE)).toBe(true);
  });

  it('different PRs stay different pages', () => {
    expect(same(`${PR}/files`, 'https://github.com/ledger/ledger/pull/483', COLLAPSE)).toBe(false);
    expect(same(PR, 'https://github.com/ledger/ledger/pull/481', COLLAPSE)).toBe(false);
    expect(same(PR, 'https://github.com/other/repo/pull/482', COLLAPSE)).toBe(false);
  });

  it('a query or hash on a PR page does not split it (the work key is the identity)', () => {
    expect(same(PR, `${PR}?diff=split`, COLLAPSE)).toBe(true);
    expect(same(PR, `${PR}#comment-1`, COLLAPSE)).toBe(true);
  });

  it('non-work URLs are unchanged: the collapse output equals the plain output', () => {
    const urls = [
      'https://example.com/page',
      'https://example.com/page?a=1#top',
      'https://github.com/ledger/ledger/actions/runs/1',
      'https://github.com/ledger/ledger/commit/abcdef1',
      'https://github.com/ledger/ledger',
      'http://localhost:3000/invoices/482?tab=lines',
      'not a url',
    ];
    for (const url of urls) {
      expect(normalizeUrlForMatch(url, COLLAPSE)).toBe(normalizeUrlForMatch(url, STRICT));
    }
  });

  it('§7.16 rule 7: different hash routes on a hash-routed app stay different', () => {
    expect(same('https://app.test/#/users/1', 'https://app.test/#/users/2', COLLAPSE)).toBe(false);
    expect(same('https://app.test/#/users/1', 'https://app.test/#/users/1', COLLAPSE)).toBe(true);
    // …with or without the flag.
    expect(same('https://app.test/#/users/1', 'https://app.test/#/users/2', STRICT)).toBe(false);
  });

  it('§7.16 rule 7: a query a Sites rule marks significant still splits the page', () => {
    expect(same('https://app.test/list?doc=1', 'https://app.test/list?doc=2', COLLAPSE)).toBe(
      false
    );
    expect(
      same('https://app.test/list?doc=1', 'https://app.test/list?doc=2', COLLAPSE_IGNORE_QUERY)
    ).toBe(true); // ignoring the query is what that strategy asks for, work object or not
  });

  it('with the field ABSENT nothing collapses (No Twins and the existing table are untouched)', () => {
    expect(same(PR, `${PR}/files`, STRICT)).toBe(false);
    expect(normalizeUrlForMatch(PR, STRICT)).toBe(PR);
  });

  it('a strategy that ignores the hash still collapses PR sub-pages when the flag is on', () => {
    const ignoreHash: UrlMatchStrategy = {
      ...STRICT,
      ignoreHash: true,
      workObjectKey: workObjectMatchKey,
    };
    expect(same(PR, `${PR}/files`, ignoreHash)).toBe(true);
  });
});

describe('findDuplicateTab with workObjectKey', () => {
  const tab = { id: 1, url: PR };

  it('finds an already-open PR sub-page as the duplicate', () => {
    const existing = findDuplicateTab(tab, [{ id: 2, url: `${PR}/files` }], COLLAPSE);
    expect(existing?.id).toBe(2);
  });

  it('does not match a different PR', () => {
    const existing = findDuplicateTab(
      tab,
      [{ id: 2, url: 'https://github.com/ledger/ledger/pull/483' }],
      COLLAPSE
    );
    expect(existing).toBeUndefined();
  });

  it('does not match a non-work page', () => {
    const existing = findDuplicateTab(tab, [{ id: 2, url: 'https://example.com/page' }], COLLAPSE);
    expect(existing).toBeUndefined();
  });

  it('finds an exact duplicate of a non-work page as before', () => {
    const plain = { id: 1, url: 'https://example.com/page?a=1' };
    const existing = findDuplicateTab(
      plain,
      [{ id: 2, url: 'https://example.com/page?a=1' }],
      COLLAPSE
    );
    expect(existing?.id).toBe(2);
  });

  it('GitLab sub-pages collide under the same flag', () => {
    const mr = 'https://gitlab.com/group/project/-/merge_requests/482';
    const existing = findDuplicateTab(
      { id: 1, url: `${mr}/diffs` },
      [{ id: 2, url: mr }],
      COLLAPSE
    );
    expect(existing?.id).toBe(2);
  });
});
