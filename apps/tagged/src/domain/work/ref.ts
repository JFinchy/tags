import {
  extractTicketKeys,
  type RecogniseOptions,
  recogniseWorkObject,
  type WorkProvider,
} from '@tag-manager/url';

/**
 * A thread (§7.17 "Ticket threads"): a GitHub pull request or issue number in one repo, or a
 * ticket key. `@#482`, `@tags#482`, `@ENG-142`, and the same after `>open`.
 */
export type ThreadRef =
  | { type: 'ticket'; key: string }
  | { type: 'gh'; repo: string; number: number };

/** A ref as typed: a GitHub one may leave out the owner, or the whole repo. */
export type TypedRef =
  | { type: 'ticket'; key: string }
  | { type: 'gh'; repo?: string; number: number };

const TICKET = /^([A-Za-z][A-Za-z0-9]{0,15})-(\d{1,9})$/;
const GITHUB = /^(?:([\w.-]+(?:\/[\w.-]+)?))?#(\d{1,9})$/;

export function parseRef(text: string): TypedRef | undefined {
  const value = text.trim();
  const gh = GITHUB.exec(value);
  if (gh) return { type: 'gh', ...(gh[1] ? { repo: gh[1] } : {}), number: Number(gh[2]) };
  const ticket = TICKET.exec(value);
  if (ticket) return { type: 'ticket', key: `${ticket[1]?.toUpperCase()}-${ticket[2]}` };
  return undefined;
}

const shortName = (repo: string) => repo.split('/').pop() as string;

/** Whether `full` (`owner/repo`) is what was typed (`repo` or `owner/repo`). */
export function repoIs(full: string, typed: string): boolean {
  const want = typed.toLowerCase();
  const have = full.toLowerCase();
  return want.includes('/') ? have === want : shortName(have) === want;
}

/**
 * The full repo for a typed ref. `repos` is every GitHub repo in view, the current or last
 * GitHub tab's first: a ref without a repo means that one (as `!pr` does).
 */
export function resolveRef(typed: TypedRef, repos: readonly string[]): ThreadRef | undefined {
  if (typed.type === 'ticket') return typed;
  const { repo: wanted, number } = typed;
  const repo = wanted === undefined ? repos[0] : repos.find((r) => repoIs(r, wanted));
  const full = repo ?? (wanted?.includes('/') ? wanted : undefined);
  return full === undefined ? undefined : { type: 'gh', repo: full, number };
}

/** The group's title: `ENG-142`, `tags#482`. */
export const refName = (ref: ThreadRef): string =>
  ref.type === 'ticket' ? ref.key : `${shortName(ref.repo)}#${ref.number}`;

export const refId = (ref: ThreadRef): string =>
  ref.type === 'ticket' ? ref.key : `${ref.repo}#${ref.number}`;

export interface ThreadPage {
  url: string;
  title: string;
  tagNames: readonly string[];
  /** Ticket keys the connected GitHub account says this pull request names. */
  tickets?: readonly string[] | undefined;
}

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether `page` belongs to the thread: by its URL, its title or its tags, never its content. */
export function mentions(page: ThreadPage, ref: ThreadRef, options: RecogniseOptions): boolean {
  const text = [page.url, page.title, ...page.tagNames].join('\n');
  const on = (provider: WorkProvider) => options.providers?.[provider] !== false;
  if (ref.type === 'ticket') {
    // The URL answers to its own provider's switch; titles and tags to "Ticket keys in titles".
    if (recogniseWorkObject(page.url, '', options)?.ticketKey === ref.key) return true;
    if (!on('custom')) return false;
    if (on('github') && page.tickets?.includes(ref.key)) return true;
    const provider = recogniseWorkObject(page.url, '')?.provider;
    const words = provider && !on(provider) ? [page.title, ...page.tagNames].join('\n') : text;
    const prefix = ref.key.slice(0, ref.key.indexOf('-'));
    return extractTicketKeys(words, [prefix]).includes(ref.key);
  }
  if (!on('github')) return false;
  const object = recogniseWorkObject(page.url, page.title, options);
  const { repo, number } = ref;
  const sameRepo = object?.provider === 'github' && repoIs(object.repo ?? '', repo);
  if (sameRepo && object.number === number) return true;
  // A Netlify preview names its PR and its site, not its repo: only a site named like the repo.
  if (object?.provider === 'netlify') {
    return object.key.toLowerCase() === `netlify:${shortName(repo).toLowerCase()}#${number}`;
  }
  const names = `(?:${literal(repo)}|${literal(shortName(repo))})`;
  if (new RegExp(`(?<![\\w./-])${names}#${number}(?!\\d)`, 'i').test(text)) return true;
  // Inside the same repo a bare `#12` in a title is that repo's (`Fix the crash (#12)`).
  // GitHub's own `Pull Request #482` suffix is that page's number, already compared above.
  const title = page.title.replace(/\s·\s(?:Pull Request|Issue)\s#\d+\s·\s.*$/, '');
  return sameRepo && new RegExp(`(?<![\\w&])#${number}(?!\\d)`).test(title);
}
