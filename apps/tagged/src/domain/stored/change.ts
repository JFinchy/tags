import type { ChromeApi, Cookie, Tab } from '../../platform/chrome-api';
import { documentAt } from '../dev/profiles';
import { hostAccess } from './access';
import {
  clearStored,
  readStored,
  type StorageChange,
  type StorageType,
  type WriteOutcome,
  writeStored,
} from './page';

/**
 * Reading and changing what one website has stored, always through a loaded page of exactly that
 * address. NOTHING here may throw or log what Chrome or the page said: it can hold a value.
 */

export interface CookieChange {
  type: 'cookie';
  from: Cookie | null;
  to: Cookie | null;
}
export type Change = StorageChange | CookieChange;

/** Which item is meant. A cookie's name can be there more than once: its path and domain tell. */
export interface Ref {
  type: StorageType | 'cookie';
  key: string;
  path?: string;
  domain?: string;
}

const originOf = (url: string | undefined): string | undefined => {
  try {
    return url ? new URL(url).origin : undefined;
  } catch {
    return undefined;
  }
};

export const mayRead = (api: ChromeApi, origin: string) =>
  api.permissions.contains({ origins: [hostAccess(origin)] });
export const mayReadCookies = (api: ChromeApi) =>
  api.permissions.contains({ permissions: ['cookies'] });

/** Open pages of the address: the loaded ones, the last looked at first, and one that sleeps. */
export async function pagesOf(
  api: ChromeApi,
  origin: string,
  isPrivate: (url: string) => boolean
): Promise<{ loaded: Tab[]; asleep?: Tab }> {
  const open = (await api.tabs.query({}))
    .filter((t) => !t.incognito && originOf(t.url) === origin && !isPrivate(t.url as string))
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  const sleeps = (t: Tab) => t.discarded === true || t.status === 'unloaded';
  const asleep = open.find(sleeps);
  return { loaded: open.filter((t) => !sleeps(t)), ...(asleep ? { asleep } : {}) };
}

type Pairs = Array<[string, string]>;

/** Runs one of the fixed functions in the document that is at `origin` now. */
async function inPage<Args extends unknown[], Result>(
  api: ChromeApi,
  tabId: number,
  origin: string,
  func: (origin: string, ...args: Args) => Result,
  ...args: Args
): Promise<Result | undefined> {
  // First a look that changes nothing: a page that hangs is left, and never written to late.
  const documentId = await documentAt(api, tabId, origin);
  if (!documentId) return undefined;
  try {
    const [frame] = await api.scripting.executeScript({
      target: { tabId, documentIds: [documentId] },
      func,
      args: [origin, ...args],
    });
    return (frame?.result as Result | null | undefined) ?? undefined;
  } catch {
    return undefined;
  }
}

/** `null` for a kind the page may not store. `undefined`: moved on, or no answer. */
export async function readPage(
  api: ChromeApi,
  tabId: number,
  origin: string
): Promise<{ local: Pairs | null; session: Pairs | null } | undefined> {
  const text = await inPage(api, tabId, origin, readStored);
  if (text === undefined) return undefined;
  const [local, session] = JSON.parse(text) as [Pairs | null, Pairs | null];
  return { local, session };
}

export const clearPage = (api: ChromeApi, tabId: number, origin: string) =>
  inPage(api, tabId, origin, clearStored);

const sameCookie = (a: Cookie, b: Pick<Cookie, 'name' | 'path' | 'domain'>) =>
  a.name === b.name && a.path === b.path && a.domain === b.domain;

/** Every cookie of the host: those a page there is sent, and those of its other paths. */
export async function readCookies(api: ChromeApi, url: string): Promise<Cookie[] | undefined> {
  const { hostname } = new URL(url);
  try {
    const sent = await api.cookies.getAll({ url });
    const own = (await api.cookies.getAll({ domain: hostname })).filter(
      (c) =>
        (c.domain === hostname || c.domain === `.${hostname}`) &&
        !sent.some((s) => sameCookie(s, c))
    );
    return [...sent, ...own];
  } catch {
    return undefined;
  }
}

/** Long gone: how Chrome is told to drop exactly one cookie, and not its namesakes. */
const PAST = 1;

async function writeCookie(
  api: ChromeApi,
  origin: string,
  { from, to }: CookieChange
): Promise<WriteOutcome> {
  const target = (to ?? from) as Cookie;
  const url = `${origin}${target.path}`;
  const find = async () => {
    const all = await readCookies(api, url);
    return all && (all.find((c) => sameCookie(c, target)) ?? null);
  };
  const now = await find();
  if (now === undefined) return 'failed';
  if (now?.value !== from?.value) return 'changed';
  try {
    await api.cookies.set({
      url,
      name: target.name,
      value: to?.value ?? '',
      path: target.path,
      secure: target.secure,
      httpOnly: target.httpOnly,
      ...(target.hostOnly || !target.domain ? {} : { domain: target.domain }),
      ...(target.sameSite === 'unspecified' ? {} : { sameSite: target.sameSite }),
      ...(to
        ? to.expirationDate === undefined
          ? {}
          : { expirationDate: to.expirationDate }
        : { expirationDate: PAST }),
    });
  } catch {
    // Chrome answers a deletion with nothing, like a refusal: what is there now tells.
  }
  const after = await find();
  if (after === undefined) return 'failed';
  return to ? (after?.value === to.value ? 'ok' : 'failed') : after ? 'failed' : 'ok';
}

const isCookie = (c: Change): c is CookieChange => c.type === 'cookie';

/**
 * Writes the changes in order and answers how far it got. Changes to storage that follow each
 * other are made together or not at all.
 */
export async function writeChanges(
  api: ChromeApi,
  tabId: number,
  origin: string,
  changes: readonly Change[]
): Promise<{ done: number; outcome: WriteOutcome }> {
  let done = 0;
  while (done < changes.length) {
    const next = changes[done] as Change;
    let outcome: WriteOutcome;
    let took = 1;
    if (isCookie(next)) {
      // Cookies are changed beside the page, so it is asked where it is right before.
      outcome = (await documentAt(api, tabId, origin))
        ? await writeCookie(api, origin, next)
        : 'moved';
    } else {
      const rest = changes.slice(done);
      const end = rest.findIndex(isCookie);
      const batch = end < 0 ? rest : rest.slice(0, end);
      took = batch.length;
      outcome = (await inPage(api, tabId, origin, writeStored, JSON.stringify(batch))) ?? 'moved';
    }
    if (outcome !== 'ok') return { done, outcome };
    done += took;
  }
  return { done, outcome: 'ok' };
}

/** What is there now for each item: its value, or the whole cookie; `null` when it is not there. */
export async function readRefs(
  api: ChromeApi,
  tab: Tab,
  origin: string,
  refs: readonly Ref[]
): Promise<Array<string | Cookie | null> | undefined> {
  const page = await readPage(api, tab.id, origin);
  if (!page) return undefined;
  const cookies = refs.some((r) => r.type === 'cookie')
    ? await readCookies(api, tab.url as string)
    : [];
  if (!cookies) return undefined;
  return refs.map((r) => {
    if (r.type === 'cookie') {
      const like = { name: r.key, path: r.path ?? '/', ...(r.domain ? { domain: r.domain } : {}) };
      return cookies.find((c) => sameCookie(c, like as Cookie)) ?? null;
    }
    return page[r.type]?.find(([key]) => key === r.key)?.[1] ?? null;
  });
}
