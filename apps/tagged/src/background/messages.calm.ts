/** Runtime messages for paused extensions (§7.14) and clearing a dev environment's site data. */

import { CALM_LOCK } from '../domain/calm';
import { releaseAllSites } from '../domain/calm/access';
import {
  MANAGEMENT,
  PICKED_KEY,
  pausable,
  readPaused,
  readPicked,
  resumeExtensions,
} from '../domain/calm/extensions';
import { ALL_SITES } from '../domain/calm/pages';
import type { TaggedDb } from '../domain/db';
import { pageOrigin } from '../domain/dev/environments';
import { clearSiteData } from '../domain/dev/site-data';
import { updatePerformanceSettings } from '../domain/settings';
import type { ChromeApi } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';
import { recordHistorySafe } from './history-wire';

export interface CalmExtension {
  id: string;
  name: string;
  enabled: boolean;
  picked: boolean;
  /** Tagged turned it off and has not yet turned it back on. */
  paused: boolean;
}

export interface CalmMessages {
  'calm.extensions': {
    args: Record<string, never>;
    /** `paused` is reported even without access: those are still off. */
    result: { granted: boolean; extensions: CalmExtension[]; paused: number };
  };
  'calm.pick': { args: { ids: string[] }; result: { picked: string[] } };
  /** Turns every paused extension back on now; `paused` is how many are still off. */
  'calm.resume': { args: Record<string, never>; result: { paused: number } };
  /** Turns off everything that uses all-sites access, then removes it. */
  'access.removeAllSites': { args: Record<string, never>; result: { removed: boolean } };
  'dev.clearSiteData': {
    /** `origin` is the one the person confirmed; `confirm` is the confirmation. */
    args: { id: string; origin: string; confirm: true };
    result: { status: 'cleared' | 'denied' | 'changed' };
  };
  'sites.clearData': {
    /** Any website's exact address (scheme, host and port), as the person was shown it. */
    args: { origin: string; confirm: true };
    result: { status: 'cleared' | 'denied' };
  };
}

interface CalmHandlerDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  isPrivate: (url: string) => boolean;
  meaning?: { set(patch: { indexAll: boolean }): Promise<unknown> };
}

const MAX_PICKED = 200;
const EXTENSION_ID = /^[A-Za-z0-9._-]{1,64}$/;

const keysAre = (raw: unknown, keys: string[]): raw is Record<string, unknown> =>
  typeof raw === 'object' &&
  raw !== null &&
  !Array.isArray(raw) &&
  Object.keys(raw).length === keys.length &&
  keys.every((k) => Object.hasOwn(raw, k));

export function createCalmHandlers<Ctx>(guard: {
  /** Refuses callers other than the Tagged tab itself. */
  requirePage: (ctx: Ctx | undefined) => void;
  bad: () => Error;
}) {
  return {
    async 'calm.extensions'(raw: unknown, deps: CalmHandlerDeps, ctx?: Ctx) {
      guard.requirePage(ctx);
      if (!keysAre(raw, [])) throw guard.bad();
      const paused = await readPaused(deps.api);
      if (!(await deps.api.permissions.contains(MANAGEMENT))) {
        return { granted: false, extensions: [], paused: paused.length };
      }
      const picked = await readPicked(deps.api);
      const self = (await deps.api.management.getSelf()).id;
      const extensions = (await deps.api.management.getAll())
        .filter((e) => pausable(e, self))
        .map((e) => ({
          id: e.id,
          name: e.name,
          enabled: e.enabled,
          picked: picked.includes(e.id),
          paused: paused.includes(e.id),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return { granted: true, extensions, paused: paused.length };
    },

    async 'calm.pick'(raw: unknown, deps: CalmHandlerDeps, ctx?: Ctx) {
      guard.requirePage(ctx);
      if (!keysAre(raw, ['ids'])) throw guard.bad();
      const ids = raw.ids;
      if (
        !Array.isArray(ids) ||
        ids.length > MAX_PICKED ||
        !ids.every((id) => typeof id === 'string' && EXTENSION_ID.test(id))
      ) {
        throw guard.bad();
      }
      const self = (await deps.api.management.getSelf()).id;
      const allowed = new Set(
        (await deps.api.management.getAll()).filter((e) => pausable(e, self)).map((e) => e.id)
      );
      const picked = [...new Set(ids as string[])].filter((id) => allowed.has(id));
      await deps.locks.request(CALM_LOCK, async () => {
        await deps.api.storage.local.set({ [PICKED_KEY]: picked });
        // Unpicked while paused: back on now, not at the next check.
        await resumeExtensions(deps.api, new Set(picked));
      });
      return { picked };
    },

    async 'calm.resume'(raw: unknown, deps: CalmHandlerDeps, ctx?: Ctx) {
      guard.requirePage(ctx);
      if (!keysAre(raw, [])) throw guard.bad();
      // Already in this spell's list, so they are not paused again until low power next starts.
      await deps.locks.request(CALM_LOCK, () => resumeExtensions(deps.api));
      return { paused: (await readPaused(deps.api)).length };
    },

    async 'access.removeAllSites'(raw: unknown, deps: CalmHandlerDeps, ctx?: Ctx) {
      guard.requirePage(ctx);
      if (!keysAre(raw, [])) throw guard.bad();
      await deps.locks.request('tagged-settings', () =>
        updatePerformanceSettings(deps.api, { lowPower: { lightenPages: false } })
      );
      await deps.meaning?.set({ indexAll: false });
      // Indexing may have given it back already.
      await releaseAllSites(deps);
      return { removed: !(await deps.api.permissions.contains(ALL_SITES)) };
    },

    async 'dev.clearSiteData'(raw: unknown, deps: CalmHandlerDeps, ctx?: Ctx) {
      guard.requirePage(ctx);
      if (!keysAre(raw, ['id', 'origin', 'confirm'])) throw guard.bad();
      const { id, origin, confirm } = raw;
      if (typeof id !== 'string' || typeof origin !== 'string' || confirm !== true) {
        throw guard.bad();
      }
      // Only a dev environment's origin, and only the one the person was shown.
      const environment = await deps.db.devEnvironments.get(id);
      if (!environment || environment.origin !== origin) return { status: 'changed' as const };
      const status = await clearSiteData(deps.api, environment.origin);
      if (status === 'cleared') {
        await recordHistorySafe(deps.db, {
          kind: 'site.storage',
          label: `Cleared site data for ${environment.label}`,
          place: 'page',
          at: Date.now(),
          parts: [{ id: 'st-0', payload: { origin: environment.origin, types: ['siteData'] } }],
        });
      }
      return { status };
    },

    async 'sites.clearData'(raw: unknown, deps: CalmHandlerDeps, ctx?: Ctx) {
      guard.requirePage(ctx);
      if (!keysAre(raw, ['origin', 'confirm'])) throw guard.bad();
      const { origin, confirm } = raw;
      // Exactly an origin: anything longer or wider is refused, never trimmed.
      if (typeof origin !== 'string' || confirm !== true) throw guard.bad();
      if (origin.includes('*') || pageOrigin(origin) !== origin) throw guard.bad();
      const status = await clearSiteData(deps.api, origin);
      if (status === 'cleared') {
        const secret = deps.isPrivate(`${origin}/`);
        await recordHistorySafe(deps.db, {
          kind: 'site.storage',
          label: secret ? 'Cleared a private site’s data' : `Cleared the data of ${origin}`,
          place: 'page',
          at: Date.now(),
          parts: [{ id: 'st-0', payload: { ...(secret ? {} : { origin }), types: ['siteData'] } }],
        });
      }
      return { status };
    },
  };
}
