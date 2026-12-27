/**
 * Test users that apply by themselves (`tags-sr2t`). Off unless the person ticked it for that test
 * user, and only: on the exact address and port, where access was already given (never asked for
 * here), outside private sites and private windows, once per page load.
 */
import type { ChromeApi, Tab } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import type { TaggedDb } from '../db';
import { type AuthProfile, applyProfile, documentAt, portOf, profileMatches } from './profiles';

export const AUTO_USERS_KEY = 'tagged.autoUsers';
const LOCK = 'auto-users';

interface Seen {
  /** The document last written to: Chrome says "complete" again when a page only moves within itself. */
  doc: string;
  /** Test users this tab was reloaded for. Once each, so that two can never reload it in a loop. */
  reloaded: string[];
  /** Where the person chose a test user in this tab: none applies by itself there, in any tab. */
  chosen?: string[];
}

/** No port in a profile means any port when the person chooses it, but here only the usual one. */
const exactPort = (p: AuthProfile, url: URL) =>
  portOf(url) === (p.port ?? (url.protocol === 'https:' ? 443 : 80));

/** The one that applies to `url`: the most exact address, then the oldest. Never two. */
export function autoUserFor(
  profiles: readonly AuthProfile[],
  url: string
): AuthProfile | undefined {
  const page = new URL(url);
  return profiles
    .filter((p) => {
      try {
        return p.auto === true && profileMatches(p.pattern, url) && exactPort(p, page);
      } catch {
        return false;
      }
    })
    .sort(
      (a, b) =>
        b.pattern.replace(/\*/g, '').length - a.pattern.replace(/\*/g, '').length ||
        a.pattern.split('*').length - b.pattern.split('*').length ||
        a.createdAt - b.createdAt ||
        (a.id < b.id ? -1 : 1)
    )[0];
}

export interface AutoUserDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: { ready(): Promise<void>; isPrivateUrl(url: string): boolean };
}

const readSeen = async (api: ChromeApi): Promise<Record<string, Seen>> =>
  ((await api.storage.session.get(AUTO_USERS_KEY))[AUTO_USERS_KEY] as Record<string, Seen>) ?? {};

export async function applyAutoUser(deps: AutoUserDeps, tabId: number): Promise<void> {
  const { api } = deps;
  const tab: Tab | undefined = await api.tabs.get(tabId).catch(() => undefined);
  const url = tab?.url ?? '';
  if (!tab || tab.incognito || tab.status !== 'complete' || !/^https?:/.test(url)) return;
  const profile = autoUserFor(await deps.db.authProfiles.toArray(), url);
  if (!profile) return;
  await deps.sites.ready();
  if (deps.sites.isPrivateUrl(url)) return;
  const doc = await documentAt(api, tabId, new URL(url).origin);
  if (doc === undefined) return;
  const seen = await readSeen(api);
  const before = seen[tabId];
  if (before?.doc === doc) return;
  // Chosen in any tab: they all share the storage and cookies of the address.
  const { origin } = new URL(url);
  if (Object.values(seen).some((s) => s.chosen?.includes(origin))) return;
  const r = await applyProfile(api, profile, tab, deps.now());
  if (r.status !== 'applied' && r.status !== 'partial') return;
  const first = !before?.reloaded.includes(profile.id);
  const reloaded = [...(before?.reloaded ?? []), ...(first ? [profile.id] : [])];
  await api.storage.session.set({
    [AUTO_USERS_KEY]: { ...seen, [tabId]: { ...before, doc, reloaded } },
  });
  // The page read its storage before the values were there.
  if (first) await api.tabs.reload(tabId);
}

/**
 * The person chose this test user: it is applied, and none applies by itself at that address until
 * the tab closes. One lock for both, or one that applies by itself could land in between.
 */
export function applyChosen(
  { api, locks, now, sites }: Omit<AutoUserDeps, 'db'>,
  profile: AuthProfile,
  tab: Tab
): ReturnType<typeof applyProfile> {
  return locks.request(LOCK, async () => {
    const applied = await applyProfile(api, profile, tab, now());
    // None applies by itself on a private site, so nothing about one is kept.
    if (
      (applied.status === 'applied' || applied.status === 'partial') &&
      !sites.isPrivateUrl(applied.origin)
    ) {
      const seen = await readSeen(api);
      const was = seen[tab.id] ?? { doc: '', reloaded: [] };
      const chosen = [...new Set([...(was.chosen ?? []), applied.origin])];
      await api.storage.session.set({
        [AUTO_USERS_KEY]: { ...seen, [tab.id]: { ...was, chosen } },
      });
    }
    return applied;
  });
}

export function purgePrivateAutoUsers(
  { api, locks }: Pick<AutoUserDeps, 'api' | 'locks'>,
  isPrivate: (url: string) => boolean
): Promise<void> {
  return locks.request(LOCK, async () => {
    const seen = await readSeen(api);
    const list = Object.entries(seen);
    if (!list.some(([, s]) => s.chosen?.some(isPrivate))) return;
    const kept = list.map(([id, s]) => [
      id,
      { ...s, ...(s.chosen ? { chosen: s.chosen.filter((at) => !isPrivate(at)) } : {}) },
    ]);
    await api.storage.session.set({ [AUTO_USERS_KEY]: Object.fromEntries(kept) });
  });
}

/** Subscribes at the top level of the worker. */
export function registerAutoUsers(deps: AutoUserDeps): () => void {
  const quietly = (work: () => Promise<void>) =>
    // Chrome's messages can hold an address: nothing is logged.
    void deps.locks.request(LOCK, work).catch(() => undefined);
  const offs = [
    deps.api.tabs.onUpdated((id, change) => {
      if (change.status === 'complete') quietly(() => applyAutoUser(deps, id));
    }),
    deps.api.tabs.onRemoved((id) =>
      quietly(async () => {
        const { [id]: gone, ...rest } = await readSeen(deps.api);
        if (gone) await deps.api.storage.session.set({ [AUTO_USERS_KEY]: rest });
      })
    ),
  ];
  return () => {
    for (const off of offs) off();
  };
}
