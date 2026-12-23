import type { ChromeApi, Tab } from '../../platform/chrome-api';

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

async function writeClaims(api: ChromeApi, ids: readonly number[]): Promise<void> {
  if (ids.length === 0) await api.storage.session.remove(MUTED_BY_US_KEY);
  else await api.storage.session.set({ [MUTED_BY_US_KEY]: [...new Set(ids)] });
}

/**
 * Mutes each tab in `tabs` that is not muted yet, and claims it. The caller has already left out
 * the active tab, keep-loaded sites and the rest. Returns how many it muted.
 */
export async function muteTabs(api: ChromeApi, tabs: readonly Tab[]): Promise<number> {
  const fresh = tabs.filter((t) => t.muted !== true);
  if (fresh.length === 0) return 0;
  const claims = await readClaims(api);
  await writeClaims(api, [...claims, ...fresh.map((t) => t.id)]);
  let muted = 0;
  for (const tab of fresh) {
    try {
      await api.tabs.update(tab.id, { muted: true });
      muted += 1;
    } catch {
      // Closed meanwhile: the stale claim is pruned below.
    }
  }
  return muted;
}

/** Unmutes every claimed tab that still exists and is still muted, and clears the claims. */
export async function unmuteClaimed(api: ChromeApi): Promise<number> {
  const claims = await readClaims(api);
  if (claims.length === 0) return 0;
  let unmuted = 0;
  for (const id of claims) {
    try {
      const tab = await api.tabs.get(id);
      if (tab.muted === true) {
        await api.tabs.update(id, { muted: false });
        unmuted += 1;
      }
    } catch {
      // Gone: nothing to unmute.
    }
  }
  await writeClaims(api, []);
  return unmuted;
}

/** Drops the claim on one tab (it closed, or the person unmuted it, or we unmuted it for them). */
export async function releaseClaim(api: ChromeApi, tabId: number): Promise<boolean> {
  const claims = await readClaims(api);
  if (!claims.includes(tabId)) return false;
  await writeClaims(
    api,
    claims.filter((id) => id !== tabId)
  );
  return true;
}

/** A discard swapped a tab id: the claim follows the tab. */
export async function moveClaim(api: ChromeApi, oldId: number, newId: number): Promise<void> {
  const claims = await readClaims(api);
  if (!claims.includes(oldId)) return;
  await writeClaims(
    api,
    claims.map((id) => (id === oldId ? newId : id))
  );
}

/** Forgets claims on tabs that no longer exist. */
export async function pruneClaims(api: ChromeApi, liveIds: ReadonlySet<number>): Promise<void> {
  const claims = await readClaims(api);
  const kept = claims.filter((id) => liveIds.has(id));
  if (kept.length !== claims.length) await writeClaims(api, kept);
}
