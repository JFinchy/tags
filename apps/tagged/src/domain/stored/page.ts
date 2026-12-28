/**
 * What runs inside a website's page for Stored data (`tags-4mpm`, `tags-92i9`). Each is a fixed
 * function that Chrome copies into the page: it uses only its arguments and `window`, and checks
 * the address in the same task as the work, so that a navigation cannot come between them.
 *
 * Text travels as JSON: Chrome replaces half of a surrogate pair on the way otherwise, and some
 * sites store compressed text full of those. Undo must put back exactly what was there.
 */

export type StorageType = 'local' | 'session';

/** One key's value before and after. `null`: not there. */
export interface StorageChange {
  type: StorageType;
  key: string;
  from: string | null;
  to: string | null;
}

/** JSON of `[local, session]`, each a list of pairs, or `null` when the page may not store. */
export function readStored(expectedOrigin: string): string | undefined {
  if (window.location.origin !== expectedOrigin) return undefined;
  const all = (name: 'localStorage' | 'sessionStorage') => {
    try {
      const store = window[name];
      const pairs: Array<[string, string]> = [];
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (key !== null) pairs.push([key, store.getItem(key) ?? '']);
      }
      return pairs;
    } catch {
      return null;
    }
  };
  return JSON.stringify([all('localStorage'), all('sessionStorage')]);
}

export type WriteOutcome = 'ok' | 'moved' | 'changed' | 'failed';

/** All of the changes or none. A value that is not what it was expected to be stops it. */
export function writeStored(expectedOrigin: string, json: string): WriteOutcome {
  if (window.location.origin !== expectedOrigin) return 'moved';
  const changes = JSON.parse(json) as StorageChange[];
  const put = (type: StorageType, key: string, value: string | null) => {
    const store = type === 'local' ? window.localStorage : window.sessionStorage;
    if (value === null) store.removeItem(key);
    else store.setItem(key, value);
  };
  const done: StorageChange[] = [];
  try {
    for (const c of changes) {
      const store = c.type === 'local' ? window.localStorage : window.sessionStorage;
      if (store.getItem(c.key) !== c.from) return 'changed';
    }
    for (const c of changes) {
      put(c.type, c.key, c.to);
      done.push(c);
    }
    return 'ok';
  } catch {
    // Full, or refused. What was taken away makes room for itself again.
    for (const c of done.reverse()) {
      try {
        put(c.type, c.key, c.from);
      } catch {
        // Nothing more can be done from here.
      }
    }
    return 'failed';
  }
}

/** Empties both. Answers how many items there were. Never touches cookies. */
export function clearStored(expectedOrigin: string): number | undefined {
  if (window.location.origin !== expectedOrigin) return undefined;
  let n = 0;
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      const store = window[name];
      const had = store.length;
      store.clear();
      n += had;
    } catch {
      // The page may not store.
    }
  }
  return n;
}
