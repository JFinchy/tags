/** What a page has stored now, as the values of a test user (`tags-sr2t`). Never logged. */
import type { ChromeApi, Cookie, Tab } from '../../platform/chrome-api';
import type { ProfileCookie } from './profiles';
import { MAX_COOKIE_BYTES, MAX_COOKIES, MAX_KEYS, MAX_PARAMS, MAX_STORAGE_BYTES } from './store';

const DAY = 86_400;
const size = (text: string) => new TextEncoder().encode(text).length;

/** Fixed injected function, as `applyLocalStorage`: it uses only its argument and `window`. */
export function readLocalStorage(expectedOrigin: string): Array<[string, string]> | undefined {
  if (window.location.origin !== expectedOrigin) return undefined;
  const all: Array<[string, string]> = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key !== null) all.push([key, window.localStorage.getItem(key) ?? '']);
  }
  return all;
}

/** Every setting the browser tells about; how long it lasts is counted from now. */
export function cookieOf(c: Cookie, nowMs: number): ProfileCookie {
  const days = c.expirationDate && Math.ceil((c.expirationDate - nowMs / 1000) / DAY);
  return {
    name: c.name,
    value: c.value,
    secure: c.secure,
    httpOnly: c.httpOnly,
    path: c.path,
    ...(c.sameSite === 'unspecified' ? {} : { sameSite: c.sameSite }),
    ...(days ? { expiresInDays: Math.min(400, Math.max(1, days)) } : {}),
  };
}

export async function readStoredNow(api: ChromeApi, tab: Tab, nowMs: number) {
  const url = tab.url as string;
  let stored: Array<[string, string]> | undefined;
  let cookies: Cookie[];
  try {
    const [frame] = await api.scripting.executeScript({
      target: { tabId: tab.id },
      func: readLocalStorage,
      args: [new URL(url).origin],
    });
    stored = frame?.result as typeof stored;
    if (!stored) return undefined;
    cookies = await api.cookies.getAll({ url });
  } catch {
    return undefined;
  }
  const left: string[] = [];
  const kept: Array<[string, string]> = [];
  for (const [key, value] of stored) {
    const fits = key !== '' && key.length <= MAX_KEYS && size(value) <= MAX_STORAGE_BYTES;
    if (fits && kept.length < MAX_PARAMS) kept.push([key, value]);
    else left.push(key.slice(0, 100));
  }
  const set: ProfileCookie[] = [];
  for (const c of cookies) {
    const fits =
      c.name !== '' &&
      c.name.length <= MAX_KEYS &&
      size(c.name) + size(c.value) <= MAX_COOKIE_BYTES &&
      /^\/[^*;?#\s]*$/.test(c.path) &&
      // The same name twice: the browser sends the one for the longest path first.
      !set.some((x) => x.name === c.name);
    if (fits && set.length < MAX_COOKIES) set.push(cookieOf(c, nowMs));
    else left.push(c.name.slice(0, 100));
  }
  return { localStorage: Object.fromEntries(kept), cookies: set, left };
}
