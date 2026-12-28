import type { Env } from './env';

const storageOf = (store: Map<string, string>, failKeys: ReadonlySet<string>) => ({
  setItem: (key: string, value: string) => {
    if (failKeys.has(key)) throw new Error(`quota: ${value}`);
    store.set(key, value);
  },
  getItem: (key: string) => store.get(key) ?? null,
  removeItem: (key: string) => void store.delete(key),
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
});

/**
 * Runs injected profile functions for real against a per-origin fake `localStorage`, so tests see
 * what a page would get. A throwing function resolves `result: null`, as Chromium does.
 */
export function fakePages(e: Env) {
  const stores = new Map<string, Map<string, string>>();
  /** `sessionStorage`, by tab and origin. */
  const sessions = new Map<string, Map<string, string>>();
  const controls = {
    /** Keys whose `setItem` throws (quota, SecurityError). */
    failKeys: new Set<string>(),
    /** Called before each injection, with its 1-based number: to navigate or to break it. */
    before: (_call: number): void => undefined,
    /** Injections (1-based) that resolve with no result. */
    empty: new Set<number>(),
    calls: 0,
    storage: (origin: string): Record<string, string> =>
      Object.fromEntries(stores.get(origin) ?? []),
    session: (tabId: number, origin: string): Record<string, string> =>
      Object.fromEntries(sessions.get(`${tabId} ${origin}`) ?? []),
    fillSession: (tabId: number, origin: string, values: Record<string, string>) =>
      void sessions.set(`${tabId} ${origin}`, new Map(Object.entries(values))),
    /** One key, also one an object literal cannot hold, such as `__proto__`. */
    put: (origin: string, key: string, value: string) =>
      void stores.set(origin, new Map([...(stores.get(origin) ?? []), [key, value]])),
    fill: (origin: string, values: Record<string, string>) =>
      void stores.set(origin, new Map(Object.entries(values))),
  };
  // Loading a page again gives it a new document.
  const loads = new Map<number, number>();
  e.api.tabs.onUpdated((id, change) => {
    if (change.status === 'loading') loads.set(id, (loads.get(id) ?? 0) + 1);
  });
  e.api.fake.setInjectionHandler(async ({ target, func, args }) => {
    controls.calls += 1;
    controls.before(controls.calls);
    const tab = await e.api.tabs.get(target.tabId);
    // A navigation in flight: the document is already the new one.
    const url = tab.pendingUrl || tab.url || '';
    const again = loads.get(target.tabId);
    const documentId = `${target.tabId}:${url}${again ? `:${again}` : ''}`;
    if (target.documentIds && !target.documentIds.includes(documentId)) {
      throw new Error('No document with that id');
    }
    const origin = new URL(url).origin;
    const store = stores.get(origin) ?? new Map<string, string>();
    stores.set(origin, store);
    const sessionKey = `${target.tabId} ${origin}`;
    const session = sessions.get(sessionKey) ?? new Map<string, string>();
    sessions.set(sessionKey, session);
    const page = {
      location: { origin },
      localStorage: storageOf(store, controls.failKeys),
      sessionStorage: storageOf(session, controls.failKeys),
    };
    const global = globalThis as { window?: unknown };
    const previous = global.window;
    global.window = page;
    try {
      const result = controls.empty.has(controls.calls)
        ? undefined
        : (func as (...a: unknown[]) => unknown)(...((args ?? []) as unknown[]));
      return [{ documentId, result }];
    } catch {
      return [{ documentId, result: null }];
    } finally {
      global.window = previous;
    }
  });
  return controls;
}
