import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { createInMemoryLockManager, type LockManager } from '../../platform/locks';

/**
 * Muting background tabs in low power mode (§7.14), without ever touching a mute the person made.
 *
 * Tagged records the id of every tab IT muted in `storage.session`. When low power ends it unmutes
 * exactly those, and only if they are still muted. A tab that was already muted when low power
 * started was muted by the person (or the page, or Chrome): it is never claimed, so it is never
 * unmuted. If the person unmutes a claimed tab themselves, the claim is dropped (`release`), so a
 * later mute of the same tab by them stays theirs.
 *
 * The claim is written BEFORE the tab is muted: a crash in between leaves a claim on an unmuted
 * tab (harmless: it is skipped at the end), never a muted tab nobody will unmute.
 *
 * Every change to the claims runs under one lock, together with the mute or unmute it stands for:
 * the listeners and the checks overlap, and two read-then-write updates would lose a claim.
 *
 * Nothing has to survive a reload or a browser restart: Chrome lifts an extension's mutes when the
 * extension is unloaded and does not restore them (pinned in `tagged-m2b-mute.spec.ts`).
 */

export const MUTED_BY_US_KEY = 'tagged.lowpower.muted';

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

export async function readClaims(api: ChromeApi): Promise<number[]> {
  try {
    const raw = (await api.storage.session.get(MUTED_BY_US_KEY))[MUTED_BY_US_KEY];
    return Array.isArray(raw) ? [...new Set(raw.filter(isId))] : [];
  } catch {
    return [];
  }
}

// One lock per browser: only the worker mutes, so it need not reach across contexts.
const locks = new WeakMap<ChromeApi, LockManager>();
function exclusive<T>(api: ChromeApi, fn: () => Promise<T>): Promise<T> {
  let lock = locks.get(api);
  if (!lock) {
    lock = createInMemoryLockManager();
    locks.set(api, lock);
  }
  return lock.request(MUTED_BY_US_KEY, fn);
}

async function writeClaims(api: ChromeApi, ids: readonly number[]): Promise<void> {
  if (ids.length === 0) await api.storage.session.remove(MUTED_BY_US_KEY);
  else await api.storage.session.set({ [MUTED_BY_US_KEY]: [...new Set(ids)] });
}

/** The tab as it is now, or `undefined` once it is gone. */
const current = (api: ChromeApi, id: number) => api.tabs.get(id).catch(() => undefined);

/**
 * Mutes each tab in `tabs` that is not muted yet, and claims it. The caller has already left out
 * the active tab, keep-loaded sites and the rest; muted and active are read again here, as they
 * are by the time our turn comes. `wanted` is asked then too: `false` means low power has ended.
 * Returns how many it muted.
 */
export function muteTabs(
  api: ChromeApi,
  tabs: readonly Tab[],
  wanted: () => boolean = () => true
): Promise<number> {
  if (tabs.every((t) => t.muted === true)) return Promise.resolve(0);
  return exclusive(api, async () => {
    if (!wanted()) return 0;
    const fresh: number[] = [];
    for (const { id } of tabs) {
      const now = await current(api, id);
      if (now && now.muted !== true && !now.active) fresh.push(id);
    }
    if (fresh.length === 0) return 0;
    await writeClaims(api, [...(await readClaims(api)), ...fresh]);
    let muted = 0;
    for (const id of fresh) {
      try {
        await api.tabs.update(id, { muted: true });
        muted += 1;
      } catch {
        // Closed meanwhile: the stale claim is pruned later.
      }
    }
    return muted;
  });
}

/**
 * Gives one tab its sound back if Tagged holds the claim on it. `false` when it does not, or when
 * the browser refuses for now (the claim is kept, so the end of low power tries again).
 */
async function unmute(api: ChromeApi, id: number): Promise<boolean> {
  const tab = await current(api, id);
  if (tab?.muted !== true) return false;
  try {
    await api.tabs.update(id, { muted: false });
    return true;
  } catch {
    return false;
  }
}

/** Unmutes every claimed tab that still exists and is still muted, and clears those claims. */
export function unmuteClaimed(api: ChromeApi): Promise<number> {
  return exclusive(api, async () => {
    const claims = await readClaims(api);
    if (claims.length === 0) return 0;
    let unmuted = 0;
    const kept: number[] = [];
    for (const id of claims) {
      if (await unmute(api, id)) unmuted += 1;
      // Chrome can refuse while a tab is being dragged: still ours, so still claimed.
      else if ((await current(api, id))?.muted === true) kept.push(id);
    }
    await writeClaims(api, kept);
    return unmuted;
  });
}

/** The person switched to these tabs: the ones Tagged muted are audible again. */
export function unmuteShown(api: ChromeApi, tabIds: readonly number[]): Promise<void> {
  return exclusive(api, async () => {
    const claims = await readClaims(api);
    for (const id of tabIds) {
      if (!claims.includes(id)) continue;
      await unmute(api, id);
      if ((await current(api, id))?.muted !== true) {
        await writeClaims(
          api,
          (await readClaims(api)).filter((c) => c !== id)
        );
      }
    }
  });
}

/** Drops the claim on one tab (it closed, or the person unmuted it). */
export function releaseClaim(api: ChromeApi, tabId: number): Promise<boolean> {
  return exclusive(api, async () => {
    const claims = await readClaims(api);
    if (!claims.includes(tabId)) return false;
    await writeClaims(
      api,
      claims.filter((id) => id !== tabId)
    );
    return true;
  });
}

/** A discard swapped a tab id: the claim follows the tab. */
export function moveClaim(api: ChromeApi, oldId: number, newId: number): Promise<void> {
  return exclusive(api, async () => {
    const claims = await readClaims(api);
    if (!claims.includes(oldId)) return;
    await writeClaims(
      api,
      claims.map((id) => (id === oldId ? newId : id))
    );
  });
}

/** Forgets claims on tabs that no longer exist. */
export function pruneClaims(api: ChromeApi): Promise<void> {
  return exclusive(api, async () => {
    const claims = await readClaims(api);
    if (claims.length === 0) return;
    const live = new Set((await api.tabs.query({})).map((t) => t.id));
    const kept = claims.filter((id) => live.has(id));
    if (kept.length !== claims.length) await writeClaims(api, kept);
  });
}
