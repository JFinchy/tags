import type { StoredItem } from '../../../../background/messages.stored';

export type { StoredItem };
export type Kind = StoredItem['type'];

export const KINDS: Record<Kind, string> = {
  local: 'localStorage',
  session: 'sessionStorage',
  cookie: 'Cookie',
};

/** Starts like JSON and is not. */
export function isBroken(value: string): boolean {
  if (!/^\s*[[{]/.test(value)) return false;
  try {
    JSON.parse(value);
    return false;
  } catch {
    return true;
  }
}

export const refOf = ({ type, key, path, domain }: StoredItem) => ({
  type,
  key,
  ...(path === undefined ? {} : { path }),
  ...(domain === undefined ? {} : { domain }),
});
/** One item, also beside its namesakes. */
export const idOf = (item: StoredItem): string => JSON.stringify(refOf(item));

/** Told apart from the site's other cookies of that name, and what a page cannot read. */
export const aboutCookie = ({ type, path, domain, httpOnly }: StoredItem): string =>
  type === 'cookie'
    ? [
        httpOnly && 'HttpOnly',
        path !== '/' && `only for ${path}`,
        domain?.startsWith('.') && `for all of ${domain.slice(1)}`,
      ]
        .filter(Boolean)
        .join(', ')
    : '';
