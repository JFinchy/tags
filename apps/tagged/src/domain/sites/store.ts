import type { ChromeApi, StorageChange } from '../../platform/chrome-api';
import {
  InvalidSiteRuleError,
  MAX_RULE_BYTES,
  parseSiteRule,
  ruleItemBytes,
  SITE_KEY_PREFIX,
  type SiteRule,
  serialiseSiteRule,
} from './types';

/**
 * Where site rules live (reset proposal §7.10): `storage.sync`, ONE ITEM PER RULE (`site:<id>`),
 * so a rule stays far below the 8 KB item quota and two devices editing different rules never
 * overwrite each other. Descriptions are not here (IndexedDB `siteNotes`).
 *
 * Two copies live in `storage.local`:
 *  - `localOnly`: rules whose sync write failed (quota: 8 KB per item, 512 items, 100 KB total,
 *    or the write-rate limit). The rule is NOT lost: it stays on this device, wins over the
 *    synced copy while it is at least as new, and the UI says it is not syncing. It is retried.
 *  - `mirror`: the last rule set that was read, so a `storage.sync` read failure (offline sync,
 *    a browser without sync) still leaves the PRIVATE rules in force instead of silently empty.
 *
 * Reads never throw and check every field on its own (`parseSiteRule`). Unknown keys survive.
 */

export const LOCAL_ONLY_KEY = 'tagged.sites.localOnly';
export const MIRROR_KEY = 'tagged.sites.mirror';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface LoadedRules {
  rules: SiteRule[];
  /** Ids whose newest version exists only on this device (a sync write failed). */
  localOnly: string[];
  /** False when `storage.sync` could not be read (the mirror was used instead). */
  syncOk: boolean;
  /** Stored items that were unusable (a bad id or pattern) and were ignored. */
  invalid: number;
}

function parseMap(raw: unknown): Map<string, SiteRule> {
  const out = new Map<string, SiteRule>();
  if (!isRecord(raw)) return out;
  for (const [id, value] of Object.entries(raw)) {
    const rule = parseSiteRule(value, id);
    if (rule) out.set(rule.id, rule);
  }
  return out;
}

export async function loadSiteRules(api: ChromeApi): Promise<LoadedRules> {
  let syncOk = true;
  let invalid = 0;
  const synced = new Map<string, SiteRule>();
  try {
    const all = await api.storage.sync.get();
    for (const [key, value] of Object.entries(all)) {
      if (!key.startsWith(SITE_KEY_PREFIX)) continue;
      const rule = parseSiteRule(value, key.slice(SITE_KEY_PREFIX.length));
      if (rule) synced.set(rule.id, rule);
      else invalid += 1;
    }
  } catch {
    syncOk = false;
  }
  let local: Record<string, unknown> = {};
  try {
    local = await api.storage.local.get([LOCAL_ONLY_KEY, MIRROR_KEY]);
  } catch {
    // Treated as empty: the rules we do have are still enforced.
  }
  const pending = parseMap(local[LOCAL_ONLY_KEY]);
  const base = syncOk ? synced : parseMap(local[MIRROR_KEY]);
  const merged = new Map(base);
  const localOnly: string[] = [];
  for (const [id, rule] of pending) {
    const other = merged.get(id);
    if (!other || rule.updatedAt >= other.updatedAt) {
      merged.set(id, rule);
      localOnly.push(id);
    }
  }
  const rules = [...merged.values()].sort(
    (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)
  );
  if (syncOk) {
    // Keep the mirror current (only when it differs, to spare writes).
    const next = Object.fromEntries(rules.map((r) => [r.id, serialiseSiteRule(r)]));
    if (JSON.stringify(next) !== JSON.stringify(local[MIRROR_KEY] ?? {})) {
      await api.storage.local.set({ [MIRROR_KEY]: next }).catch(() => undefined);
    }
  }
  return { rules, localOnly, syncOk, invalid };
}

async function readLocalOnly(api: ChromeApi): Promise<Record<string, unknown>> {
  const got: Record<string, unknown> = await api.storage.local
    .get(LOCAL_ONLY_KEY)
    .catch(() => ({}));
  const stored = got[LOCAL_ONLY_KEY];
  return isRecord(stored) ? { ...stored } : {};
}

async function writeLocalOnly(api: ChromeApi, map: Record<string, unknown>): Promise<void> {
  if (Object.keys(map).length === 0) await api.storage.local.remove(LOCAL_ONLY_KEY);
  else await api.storage.local.set({ [LOCAL_ONLY_KEY]: map });
}

export interface SaveResult {
  /** True when the rule is in `storage.sync`; false when it stayed on this device. */
  synced: boolean;
  /** Why the sync write failed (quota, rate limit), for the UI. */
  error?: string;
}

/**
 * Writes a rule. A rule over the size limit is refused (an error, nothing written). A sync
 * failure is NOT an error: the rule is kept locally and the result says `synced: false`.
 * Rejects only if even the local write fails.
 */
export async function saveSiteRule(api: ChromeApi, rule: SiteRule): Promise<SaveResult> {
  if (ruleItemBytes(rule) > MAX_RULE_BYTES) {
    throw new InvalidSiteRuleError('This rule is too large to sync (under 7 KB is allowed).');
  }
  const key = `${SITE_KEY_PREFIX}${rule.id}`;
  try {
    await api.storage.sync.set({ [key]: serialiseSiteRule(rule) });
  } catch (e) {
    const local = await readLocalOnly(api);
    local[rule.id] = serialiseSiteRule(rule);
    await writeLocalOnly(api, local);
    return { synced: false, error: message(e) };
  }
  const local = await readLocalOnly(api);
  if (rule.id in local) {
    delete local[rule.id];
    await writeLocalOnly(api, local).catch(() => undefined);
  }
  return { synced: true };
}

/** Deletes a rule everywhere. Rejects (and keeps the rule) when `storage.sync` refuses. */
export async function deleteSiteRule(api: ChromeApi, id: string): Promise<void> {
  await api.storage.sync.remove(`${SITE_KEY_PREFIX}${id}`);
  const local = await readLocalOnly(api);
  if (id in local) {
    delete local[id];
    await writeLocalOnly(api, local);
  }
}

/** Tries to push the rules that only exist locally. Returns how many are still local-only. */
export async function retryLocalOnly(api: ChromeApi): Promise<number> {
  const local = await readLocalOnly(api);
  for (const [id, raw] of Object.entries(local)) {
    try {
      await api.storage.sync.set({ [`${SITE_KEY_PREFIX}${id}`]: raw });
      delete local[id];
    } catch {
      // Still over quota or rate limited: stays local.
    }
  }
  await writeLocalOnly(api, local).catch(() => undefined);
  return Object.keys(local).length;
}

/** `invalid`: a value was written but cannot be used (so `rule` is undefined for a reason). */
export type SiteChange = { id: string; rule: SiteRule | undefined; invalid: boolean };

/**
 * Calls `listener` for every site rule that changed in `storage.sync` (another device, or
 * another extension context), with the new rule (`undefined` = removed or no longer valid).
 */
export function subscribeSiteRules(
  api: ChromeApi,
  listener: (changes: SiteChange[]) => void
): () => void {
  return api.storage.onChanged((changes: Record<string, StorageChange>, area) => {
    if (area !== 'sync') return;
    const out: SiteChange[] = [];
    for (const [key, change] of Object.entries(changes)) {
      if (!key.startsWith(SITE_KEY_PREFIX)) continue;
      const id = key.slice(SITE_KEY_PREFIX.length);
      const rule = parseSiteRule(change.newValue, id);
      out.push({ id, rule, invalid: rule === undefined && change.newValue !== undefined });
    }
    if (out.length > 0) listener(out);
  });
}
