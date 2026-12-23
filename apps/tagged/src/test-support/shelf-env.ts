import { createMruTracker } from '../domain/mru';
import { DAY_MS, HOUR_MS, type ShelfSettings, updateShelfSettings } from '../domain/settings';
import {
  LAST_SWEEP_KEY,
  runShelfSweep,
  type ShelfDeps,
  type ShelfSweepResult,
} from '../domain/shelf';
import type { Tab } from '../platform/chrome-api';
import { makeEnv, OTHER_BOOKMARKS } from './env';

/** A fake browser with a clock the test controls, and Shelf wired to it. */
export function makeShelfEnv(start = 1_000 * DAY_MS) {
  const env = makeEnv();
  const clock = { t: start };
  const now = () => clock.t;
  const mru = createMruTracker(env.api, { now, sites: env.sites });
  const deps: ShelfDeps = {
    api: env.api,
    db: env.db,
    mru,
    locks: env.locks,
    now,
    sites: env.sites,
  };
  /**
   * Pretends the alarm has been firing every interval up to now, so a test's big clock jump does
   * not look like a laptop waking from sleep. (Not before a sweep that has never run.)
   */
  async function keepAlive() {
    const raw = (await env.api.storage.local.get(LAST_SWEEP_KEY))[LAST_SWEEP_KEY];
    if (raw && typeof raw === 'object') {
      await env.api.storage.local.set({
        [LAST_SWEEP_KEY]: { ...(raw as object), at: clock.t - 60_000 },
      });
    }
  }
  const sweep = async (): Promise<ShelfSweepResult> => {
    await keepAlive();
    return runShelfSweep(deps);
  };
  /** A sweep with no keep-alive: the gap since the last sweep is whatever the clock says. */
  const sweepRaw = (): Promise<ShelfSweepResult> => runShelfSweep(deps);

  /** An unfocused, ungrouped tab last used `idleMs` ago. */
  function idleTab(url: string, idleMs: number, props: { title?: string } = {}): Tab {
    const tab = env.api.fake.addTab({ url, active: false, title: props.title ?? url });
    env.api.fake.setLastAccessed(tab.id, clock.t - idleMs);
    return tab;
  }

  return {
    ...env,
    clock,
    deps,
    mru,
    sweep,
    sweepRaw,
    keepAlive,
    idleTab,
    enable: (patch: Partial<ShelfSettings> = {}) =>
      updateShelfSettings(env.api, { enabled: true, ...patch }),
    /** Lets a sweep notice the tabs that exist now (first-seen = now). It must shelve nothing. */
    async seen() {
      const r = await sweep();
      if (r.status !== 'ok' || r.shelved !== 0)
        throw new Error(`seen() sweep did ${JSON.stringify(r)}`);
    },
    /** The first sweep of a browser session closes nothing; get it out of the way. */
    async pastGrace() {
      const r = await sweep();
      if (r.status !== 'grace') throw new Error(`expected the grace sweep, got ${r.status}`);
    },
    /** Simulates a browser restart: session storage is wiped (new session id, no first-seen). */
    async browserRestart() {
      const all = await env.api.storage.session.get();
      await env.api.storage.session.remove(Object.keys(all));
    },
    async shelfFolder() {
      const tagged = (await env.api.bookmarks.getChildren(OTHER_BOOKMARKS)).find(
        (n) => n.title === 'Tagged'
      );
      const shelf = tagged
        ? (await env.api.bookmarks.getChildren(tagged.id)).find((n) => n.title === 'Shelf')
        : undefined;
      return shelf
        ? { id: shelf.id, children: await env.api.bookmarks.getChildren(shelf.id) }
        : undefined;
    },
  };
}
export type ShelfEnv = ReturnType<typeof makeShelfEnv>;
export { DAY_MS, HOUR_MS };
