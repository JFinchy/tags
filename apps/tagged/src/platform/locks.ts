/**
 * Cross-context mutual exclusion. The worker and extension pages (the full tab, the popover) can
 * all run stash code against the same IndexedDB, so an in-process promise chain is not enough:
 * the real implementation uses Web Locks (`navigator.locks`), which spans every context of the
 * extension. Domain code takes a `LockManager`, and tests share an in-memory one across handles.
 */
export interface LockManager {
  /** Runs `fn` while holding the named lock. A rejection of `fn` releases the lock and propagates. */
  request<T>(name: string, fn: () => Promise<T>): Promise<T>;
}

export const STASH_LOCK = 'tagged-stash';

/** Promise-chain lock: serialises within one JS context. Test double and `navigator.locks` fallback. */
export function createInMemoryLockManager(): LockManager {
  const tails = new Map<string, Promise<unknown>>();
  return {
    request(name, fn) {
      const previous = tails.get(name) ?? Promise.resolve();
      const run = previous.then(fn, fn);
      // The next job waits for this one to settle either way: a rejection must not break the chain.
      tails.set(
        name,
        run.then(
          () => undefined,
          () => undefined
        )
      );
      return run;
    },
  };
}

export function createLockManager(): LockManager {
  const locks = globalThis.navigator?.locks;
  if (!locks) return createInMemoryLockManager();
  return {
    request: <T>(name: string, fn: () => Promise<T>) => locks.request(name, fn) as Promise<T>,
  };
}
