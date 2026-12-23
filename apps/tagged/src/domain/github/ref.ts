import { type RecogniseOptions, recogniseWorkObject } from '@tag-manager/url';
import type { ItemRef } from './types';

const REPO = /^[\w.-]+\/[\w.-]+$/;

export const itemKey = (repo: string, number: number) => `${repo.toLowerCase()}#${number}`;

export const itemUrl = (repo: string, number: number, kind: 'pr' | 'issue' = 'pr') =>
  `https://github.com/${repo}/${kind === 'pr' ? 'pull' : 'issues'}/${number}`;

/** Under its old name or, once renamed or transferred, its new one. */
export const privateItem = (
  item: { url: string; number: number; movedTo?: string },
  isPrivate: (url: string) => boolean
) =>
  isPrivate(item.url) ||
  (item.movedTo !== undefined &&
    (isPrivate(itemUrl(item.movedTo, item.number)) ||
      isPrivate(itemUrl(item.movedTo, item.number, 'issue'))));

export const validRepo = (repo: unknown): repo is string =>
  typeof repo === 'string' && repo.length <= 200 && REPO.test(repo);

/**
 * What `url` may be looked up as: a pull request or issue on github.com, and never one on a
 * private site. api.github.com serves no other host, so lookalikes and Enterprise are not sent.
 */
export function lookupRef(
  url: string,
  work: RecogniseOptions,
  isPrivate: (url: string) => boolean
): ItemRef | undefined {
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return undefined;
    host = u.hostname.replace(/^www\./, '');
  } catch {
    return undefined;
  }
  if (host !== 'github.com' || isPrivate(url)) return undefined;
  const object = recogniseWorkObject(url, undefined, work);
  if (object?.provider !== 'github' || (object.kind !== 'pr' && object.kind !== 'issue')) {
    return undefined;
  }
  const { repo, number, kind } = object;
  if (!validRepo(repo) || !number) return undefined;
  const canonical = itemUrl(repo, number, kind);
  if (isPrivate(canonical)) return undefined;
  return { key: itemKey(repo, number), url: canonical, repo, number };
}
