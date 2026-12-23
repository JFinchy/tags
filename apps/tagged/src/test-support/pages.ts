import type { Env } from './env';

/**
 * Runs injected profile functions for real against a per-origin fake `localStorage`, so tests see
 * what a page would get. A throwing function resolves `result: null`, as Chromium does.
 */
export function fakePages(e: Env) {
  const stores = new Map<string, Map<string, string>>();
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
  };
  e.api.fake.setInjectionHandler(async ({ target, func, args }) => {
    controls.calls += 1;
    controls.before(controls.calls);
    const tab = await e.api.tabs.get(target.tabId);
    // A navigation in flight: the document is already the new one.
    const url = tab.pendingUrl || tab.url || '';
    const documentId = `${target.tabId}:${url}`;
    if (target.documentIds && !target.documentIds.includes(documentId)) {
      throw new Error('No document with that id');
    }
    const origin = new URL(url).origin;
    const store = stores.get(origin) ?? new Map<string, string>();
    stores.set(origin, store);
    const page = {
      location: { origin },
      localStorage: {
        setItem: (key: string, value: string) => {
          if (controls.failKeys.has(key)) throw new Error(`quota: ${value}`);
          store.set(key, value);
        },
      },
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
