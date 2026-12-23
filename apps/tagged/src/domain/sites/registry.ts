import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import type { TaggedDb } from '../db';
import { cyrb53 } from '../snapshots/capture';
import { webScheme } from '../url-key';
import { isBuiltinSiteRule, withBuiltinSiteRules } from './builtins';
import { resolveSiteRules, type SiteResolution, type SiteSettings } from './resolve';
import { DEFAULT_SITE_SETTINGS } from './settings';
import {
  deleteSiteRule,
  type LoadedRules,
  loadSiteRules,
  retryLocalOnly,
  type SaveResult,
  saveSiteRule,
  subscribeSiteRules,
} from './store';
import { InvalidSiteRuleError, type SiteRule, validateSiteRuleInput } from './types';

/**
 * The live set of site rules, cached for the worker (reset proposal §7.10, §7.16 rule 5).
 *
 * `isPrivateUrl(url)` is THE guard every private-site path consults: stash, shelf, search and
 * the omnibox, the retrieval counter, snapshots, bulk close, tag suggestions. It is synchronous
 * (a pure function of the cache, memoised per URL) and FAILS CLOSED: until the rules have been
 * read once it answers `true` for every web page, so a code path that forgets `await ready()`
 * leaves a page alone instead of leaking it. The cache is replaced synchronously on a local
 * write and on a `storage.onChanged` from another device, and the memo is cleared with it, so
 * a rule that turns a site private takes effect before the next guard call.
 */

/** The part of the registry other domains need: wait for the rules, ask the guard, resolve a URL. */
export type SiteLookup = Pick<SiteRegistry, 'ready' | 'isPrivateUrl' | 'resolve'>;

export interface SiteRegistry {
  /** Resolves once the rules have been read (again, if a change made them stale). Never rejects. */
  ready(): Promise<void>;
  rules(): readonly SiteRule[];
  /** Whether a rule makes `url` private. Fails closed (true for web pages) before `ready()`. */
  isPrivateUrl(url: string | undefined): boolean;
  resolve(url: string, settings?: SiteSettings): SiteResolution;
  /** Rules that exist only on this device because their sync write failed. */
  localOnly(): readonly string[];
  /** False when `storage.sync` could not be read at the last load. */
  syncOk(): boolean;
  /** Stored rules that could not be used (an unusable pattern) and were ignored. */
  invalid(): number;
  /** `createdAt` keeps the original creation time of an imported rule (it orders equal-specificity rules). */
  create(
    input: unknown,
    options?: { createdAt?: number }
  ): Promise<{ rule: SiteRule } & SaveResult>;
  update(id: string, input: unknown): Promise<({ rule: SiteRule } & SaveResult) | undefined>;
  remove(id: string): Promise<boolean>;
  /** Called with the ids whose rule changed (created, edited, removed, from here or elsewhere). */
  onChange(listener: (ids: string[]) => void): () => void;
  /** Starts listening to `storage.onChanged`. Called once, at the top level of the worker. */
  subscribe(): () => void;
  /** Drops the cache so the next `ready()` reads again (tests, and a settings reset). */
  invalidate(): void;
  /** Description notes, kept in IndexedDB. */
  getNote(id: string): Promise<string>;
  setNote(id: string, description: string): Promise<void>;
}

export interface RegistryDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  /** Id source, replaceable in tests. */
  newId?: () => string;
}

export const SITES_LOCK = 'tagged-sites';
const RETRY_EVERY_MS = 60_000;
const MEMO_MAX = 2000;

type PrivateGuard = (url: string | undefined) => Promise<boolean>;
const guards = new WeakMap<TaggedDb, PrivateGuard>();

/** The private guard of the registry over `db`, for code handed only the database. Fails closed. */
export const privateGuardOf = (db: TaggedDb): PrivateGuard => guards.get(db) ?? (async () => true);

const marks = new WeakMap<TaggedDb, () => string>();

/**
 * Changes whenever the rules that decide what is private do. For a record that holds only a
 * fingerprint of an address: it cannot be asked `isPrivateUrl` later, so it goes when this differs.
 */
export const privateMarkOf = (db: TaggedDb): string => marks.get(db)?.() ?? '';

export function createSiteRegistry(deps: RegistryDeps): SiteRegistry {
  const { api, db } = deps;
  let loaded = false;
  let syncOk = true;
  let invalidLoaded = 0;
  const invalidLive = new Set<string>();
  let rules = new Map<string, SiteRule>();
  let pending = new Set<string>();
  let loading: Promise<void> | undefined;
  let stale = true;
  let lastRetry = 0;
  const memo = new Map<string, boolean>();
  const listeners = new Set<(ids: string[]) => void>();
  const newId = deps.newId ?? (() => globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16));

  const notify = (ids: string[]) => {
    memo.clear();
    for (const l of [...listeners]) {
      try {
        l(ids);
      } catch (e) {
        console.error('[tagged] site change listener failed', e);
      }
    }
  };

  const apply = (result: LoadedRules) => {
    const before = new Map(rules);
    // Built-ins (the auto-tags pack) join the stored rules under their own ids; a stored edit
    // with the same id wins, so `withBuiltinSiteRules` only fills the gaps.
    rules = new Map(withBuiltinSiteRules(result.rules).map((r) => [r.id, r]));
    pending = new Set(result.localOnly);
    syncOk = result.syncOk;
    invalidLoaded = result.invalid;
    invalidLive.clear();
    loaded = true;
    stale = false;
    const changed = new Set<string>();
    for (const [id, r] of rules)
      if (JSON.stringify(before.get(id)) !== JSON.stringify(r)) changed.add(id);
    for (const id of before.keys()) if (!rules.has(id)) changed.add(id);
    memo.clear();
    if (changed.size > 0) notify([...changed]);
  };

  const load = async () => {
    try {
      apply(await loadSiteRules(api));
      if (pending.size > 0 && deps.now() - lastRetry >= RETRY_EVERY_MS) {
        lastRetry = deps.now();
        await deps.locks.request(SITES_LOCK, () => retryLocalOnly(api)).catch(() => undefined);
        apply(await loadSiteRules(api));
      }
    } catch (e) {
      // Reads do not throw; if something did, keep what we have. Not loaded stays failing closed.
      console.error('[tagged] could not read site rules', e);
      if (!loaded) {
        loaded = true; // an unreadable store and no cache: no rules, flagged by syncOk
        syncOk = false;
      }
    }
  };

  const registry: SiteRegistry = {
    async ready() {
      if (loaded && !stale) return;
      loading ??= load().finally(() => {
        loading = undefined;
      });
      await loading;
    },
    rules: () => [...rules.values()],
    isPrivateUrl(url) {
      if (url === undefined) return false;
      const hit = memo.get(url);
      if (hit !== undefined) return hit;
      const web = webScheme(url);
      if (web === false) return false;
      if (!loaded || web === 'unreadable') return true; // fail closed
      const value = resolveSiteRules(url, [...rules.values()], DEFAULT_SITE_SETTINGS).fields
        .private;
      if (memo.size >= MEMO_MAX) memo.clear();
      // Very long addresses are not kept: the memo would hold megabytes.
      if (url.length <= 8192) memo.set(url, value);
      return value;
    },
    resolve: (url, s = DEFAULT_SITE_SETTINGS) => resolveSiteRules(url, [...rules.values()], s),
    localOnly: () => [...pending],
    syncOk: () => syncOk,
    invalid: () => invalidLoaded + invalidLive.size,
    async create(input, options) {
      const fields = validateSiteRuleInput(input);
      const at = deps.now();
      const rule: SiteRule = {
        ...fields,
        id: newId(),
        createdAt: options?.createdAt || at,
        updatedAt: at,
      };
      const saved = await deps.locks.request(SITES_LOCK, () => saveSiteRule(api, rule));
      rules.set(rule.id, rule);
      if (!saved.synced) pending.add(rule.id);
      loaded = true;
      notify([rule.id]);
      return { rule, ...saved };
    },
    async update(id, input) {
      await registry.ready();
      const existing = rules.get(id);
      if (!existing) return undefined;
      const fields = validateSiteRuleInput(input);
      // Replace the editable fields wholesale (an omitted field is cleared), keep identity and extras.
      const rule: SiteRule = {
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: Math.max(deps.now(), existing.updatedAt + 1),
        ...(existing.extra ? { extra: existing.extra } : {}),
        ...fields,
      };
      const saved = await deps.locks.request(SITES_LOCK, () => saveSiteRule(api, rule));
      rules.set(rule.id, rule);
      if (saved.synced) pending.delete(rule.id);
      else pending.add(rule.id);
      notify([rule.id]);
      return { rule, ...saved };
    },
    async remove(id) {
      await registry.ready();
      // The built-in pack is visible and editable but not deletable (§7.10 pick; see builtins.ts).
      if (isBuiltinSiteRule(id)) return false;
      if (!rules.has(id)) return false;
      await deps.locks.request(SITES_LOCK, () => deleteSiteRule(api, id));
      rules.delete(id);
      pending.delete(id);
      await db.siteNotes.delete(id).catch(() => undefined);
      notify([id]);
      return true;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribe() {
      return subscribeSiteRules(api, (changes) => {
        // Applied at once from the event, not on the next read: no window where a rule that
        // just made a site private is missing from the cache.
        for (const { id, rule, invalid } of changes) {
          if (invalid) invalidLive.add(id);
          else invalidLive.delete(id);
          if (rule) rules.set(id, rule);
          else rules.delete(id);
          pending.delete(id);
        }
        // A wipe from elsewhere (reset, an older build) may have dropped a built-in: put it back
        // before anyone resolves a URL from this cache.
        rules = new Map(withBuiltinSiteRules([...rules.values()]).map((r) => [r.id, r]));
        stale = true; // the next ready() re-reads to settle local-only copies
        notify(changes.map((c) => c.id));
      });
    },
    invalidate() {
      stale = true;
      memo.clear();
    },
    async getNote(id) {
      return (await db.siteNotes.get(id))?.description ?? '';
    },
    async setNote(id, description) {
      if (description.trim() === '') await db.siteNotes.delete(id);
      else await db.siteNotes.put({ id, description, updatedAt: deps.now() });
    },
  };
  marks.set(db, () =>
    cyrb53(
      JSON.stringify(
        [...rules.values()]
          .flatMap((r) => (r.private === undefined ? [] : [`${r.private} ${r.pattern}`]))
          .sort()
      )
    )
  );
  guards.set(db, async (url) => {
    await registry.ready();
    return registry.isPrivateUrl(url);
  });
  return registry;
}

export { InvalidSiteRuleError };
