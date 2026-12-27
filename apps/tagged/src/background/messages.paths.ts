/** Runtime messages for a site's saved paths and addresses (Site tab, `tags-6v8o`). */

import type { TaggedDb } from '../domain/db';
import { openBeside } from '../domain/dev/compare';
import { DevInputError, normaliseOrigin, normaliseSite } from '../domain/dev/environments';
import type { AuthProfile } from '../domain/dev/profiles';
import { listEnvironments, listProfiles } from '../domain/dev/store';
import { addressesOf, linkOf } from '../domain/sites/path-links';
import {
  isPrivatePath,
  MAX_SAVED_PATHS,
  onItsSite,
  parseSavedPath,
  type SavedPath,
} from '../domain/sites/saved-paths';
import type { ChromeApi, Tab } from '../platform/chrome-api';
import type { MessageMap } from './messages';

export interface SiteAddress {
  id: string;
  label: string;
  origin: string;
}
/** A test user's name only; never what it stores. */
export interface UserName {
  id: string;
  name: string;
}
/** `null`: no test user. Left out: what is stored stays. */
type PathInput = Omit<SavedPath, 'id' | 'createdAt' | 'profileId'> & {
  id?: string;
  profileId?: string | null;
};

export interface PathsMessages {
  'paths.list': {
    args: { host: string };
    /** `site`: the one `host` belongs to. The dialog gets no test users. */
    result: { site: string; addresses: SiteAddress[]; paths: SavedPath[]; users: UserName[] };
  };
  'paths.save': { args: { path: PathInput }; result: { path?: SavedPath; error?: string } };
  'paths.delete': { args: { id: string }; result: { deleted: boolean } };
  'paths.open': {
    /** Opens each on `base`, as its test user where that is allowed. */
    args: { ids: string[]; base: string };
    result: { opened: number; summary: string };
  };
  'paths.compare': {
    /** The same path on two addresses, side by side. */
    args: { path: string; first: string; second: string };
    result: { summary: string };
  };
}

interface PathsDeps {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
  isPrivate: (url: string) => boolean;
}
interface PlaceCtx {
  place?: 'dialog' | 'popup' | 'page';
}
type RunResult = MessageMap['dev.run']['result'];

export const MAX_OPEN = 20;
const MAX_URL = 8_000;
/** How long an opened page may take before its test user is given up on. */
const LOAD_STEPS = 40;
const LOAD_STEP_MS = 250;

const keysAre = (raw: unknown, keys: string[]): raw is Record<string, unknown> =>
  typeof raw === 'object' &&
  raw !== null &&
  !Array.isArray(raw) &&
  Object.keys(raw).every((k) => keys.includes(k)) &&
  keys.every((k) => Object.hasOwn(raw, k));
const isId = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 200;

export function createPathsHandlers<Ctx extends PlaceCtx, Deps extends PathsDeps>(guard: {
  requirePage: (ctx: Ctx | undefined) => void;
  bad: () => Error;
  /** Refuses callers in a private window. */
  notPrivately: (deps: Deps, ctx: Ctx | undefined) => Promise<void>;
  runProfile: (deps: Deps, profile: AuthProfile, tab: Tab) => Promise<RunResult>;
  tagPage: (
    deps: Deps,
    ctx: Ctx | undefined,
    url: string,
    title: string,
    tags: string[]
  ) => Promise<unknown>;
  sleep?: (ms: number) => Promise<unknown>;
}) {
  const { bad } = guard;
  /** Rows just deleted: the dialog's Undo sends one back without its test user, which it never had. */
  const deletedRows = new Map<string, SavedPath>();
  const sleep = guard.sleep ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  const origin = (v: unknown): string => {
    if (typeof v !== 'string' || v.length > 500) throw bad();
    try {
      return normaliseOrigin(v);
    } catch {
      throw bad();
    }
  };

  /** Loaded, or undefined when it never got there or went somewhere else. */
  const loaded = async (deps: Deps, id: number): Promise<Tab | undefined> => {
    for (let i = 0; i < LOAD_STEPS; i += 1) {
      const tab = await deps.api.tabs.get(id).catch(() => undefined);
      if (!tab) return undefined;
      if (tab.status === 'complete' && (!tab.pendingUrl || tab.pendingUrl === tab.url)) return tab;
      await sleep(LOAD_STEP_MS);
    }
    return undefined;
  };

  /** What to say when the test user could not be used; '' when it was. */
  const becomeUser = async (deps: Deps, profile: AuthProfile, id: number): Promise<string> => {
    const tab = await loaded(deps, id);
    if (!tab) return `${profile.name} was not applied: the page did not finish loading.`;
    const r = await guard.runProfile(deps, profile, tab);
    if (r.outcome !== 'applied' && r.outcome !== 'partial') return r.summary;
    // The page read its storage before the values were there.
    await deps.api.tabs.reload(id);
    return r.outcome === 'partial' ? r.summary : '';
  };

  return {
    async 'paths.list'(raw: unknown, deps: Deps, ctx?: Ctx) {
      guard.requirePage(ctx);
      if (!keysAre(raw, ['host']) || typeof raw.host !== 'string') throw bad();
      let host: string;
      try {
        host = normaliseSite(raw.host);
      } catch {
        throw bad();
      }
      const all = await listEnvironments(deps.db);
      const { site, addresses } = addressesOf(host, all);
      const dialog = ctx?.place === 'dialog';
      if (dialog && deps.isPrivate(`https://${site}/`)) {
        return { site: host, addresses: [], paths: [], users: [] };
      }
      const rows = await deps.db.savedPaths.where('site').equals(site).toArray();
      const paths = rows.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
      return {
        site,
        addresses: addresses
          .filter((a) => !(dialog && deps.isPrivate(`${a.origin}/`)))
          .map(({ id, label, origin: at }) => ({ id, label, origin: at })),
        paths: dialog
          ? paths
              .filter((p) => !isPrivatePath(p, all, deps.isPrivate))
              .map(({ profileId: _, ...p }) => p)
          : paths,
        users: dialog ? [] : (await listProfiles(deps.db)).map(({ id, name }) => ({ id, name })),
      };
    },

    async 'paths.save'(raw: unknown, deps: Deps, ctx?: Ctx) {
      guard.requirePage(ctx);
      if (!keysAre(raw, ['path']) || typeof raw.path !== 'object' || raw.path === null) throw bad();
      await guard.notPrivately(deps, ctx);
      const given = raw.path as Record<string, unknown>;
      const { profileId } = given;
      if (profileId !== undefined && profileId !== null && !isId(profileId)) throw bad();
      if (given.id !== undefined && !isId(given.id)) throw bad();
      const parsed = parseSavedPath({
        ...given,
        id: given.id ?? crypto.randomUUID(),
        profileId: profileId ?? undefined,
      });
      if (!parsed) return { error: 'Give it a name and a path, such as /dashboard.' };
      const { addresses } = addressesOf(parsed.site, await listEnvironments(deps.db));
      if (
        !onItsSite(
          parsed,
          addresses.map((a) => ({ site: parsed.site, origin: a.origin }))
        )
      ) {
        return { error: 'That link is on another site. Add its address here first.' };
      }
      return deps.db.transaction('rw', deps.db.savedPaths, async () => {
        const before = await deps.db.savedPaths.get(parsed.id);
        const was = before ?? deletedRows.get(parsed.id);
        if (!before && (await deps.db.savedPaths.count()) >= MAX_SAVED_PATHS) {
          return { error: `There are ${MAX_SAVED_PATHS} saved paths already. Delete some first.` };
        }
        const user = profileId === undefined ? was?.profileId : profileId;
        const path: SavedPath = {
          ...parsed,
          ...(user ? { profileId: user } : {}),
          createdAt: was?.createdAt ?? deps.now(),
        };
        await deps.db.savedPaths.put(path);
        if (ctx?.place !== 'dialog') return { path };
        const { profileId: _, ...shown } = path;
        return { path: shown };
      });
    },

    async 'paths.delete'(raw: unknown, deps: Deps, ctx?: Ctx) {
      guard.requirePage(ctx);
      if (!keysAre(raw, ['id']) || !isId(raw.id)) throw bad();
      const row = await deps.db.savedPaths.get(raw.id);
      await deps.db.savedPaths.delete(raw.id);
      if (row) {
        deletedRows.clear();
        deletedRows.set(row.id, row);
      }
      return { deleted: row !== undefined };
    },

    async 'paths.open'(raw: unknown, deps: Deps, ctx?: Ctx) {
      guard.requirePage(ctx);
      if (!keysAre(raw, ['ids', 'base']) || !Array.isArray(raw.ids)) throw bad();
      const { ids } = raw;
      if (ids.length === 0 || ids.length > MAX_OPEN || !ids.every(isId)) throw bad();
      const base = origin(raw.base);
      await guard.notPrivately(deps, ctx);
      const rows = (await deps.db.savedPaths.bulkGet([...new Set(ids)])).filter((p) => !!p);
      const notes: string[] = [];
      const as: Array<[AuthProfile, number]> = [];
      for (const [i, p] of rows.entries()) {
        const url = linkOf(p, base);
        const tab = await deps.api.tabs.create({ url, active: i === 0 });
        if (p.tags.length > 0 && !deps.isPrivate(url)) {
          await guard.tagPage(deps, ctx, url, p.name, p.tags).catch(() => {
            notes.push(`${p.name} was not tagged.`);
          });
        }
        if (p.profileId === undefined) continue;
        if (ctx?.place === 'dialog') {
          notes.push('Test users are used from the full page or the toolbar popup only.');
          continue;
        }
        const profile = await deps.db.authProfiles.get(p.profileId);
        if (profile) as.push([profile, tab.id]);
        else notes.push(`The test user of ${p.name} is gone.`);
      }
      // One after the other: two test users on one address would mix.
      const used = new Set<string>();
      for (const [profile, id] of as) {
        const problem = await becomeUser(deps, profile, id);
        if (problem) notes.push(problem);
        else used.add(profile.name);
      }
      const n = rows.length;
      const users = used.size ? ` as ${[...used].join(', then ')}` : '';
      return {
        opened: n,
        summary: [`Opened ${n} ${n === 1 ? 'page' : 'pages'}${users}.`, ...new Set(notes)].join(
          ' '
        ),
      };
    },

    async 'paths.compare'(raw: unknown, deps: Deps, ctx?: Ctx) {
      guard.requirePage(ctx);
      if (!keysAre(raw, ['path', 'first', 'second'])) throw bad();
      const { path } = raw;
      if (typeof path !== 'string' || !/^\/(?!\/)/.test(path) || path.length > MAX_URL) throw bad();
      const [a, b] = [origin(raw.first), origin(raw.second)];
      if (a === b) throw bad();
      await guard.notPrivately(deps, ctx);
      const url = new URL(path, a);
      if (url.origin !== a) throw bad();
      const open = await deps.api.tabs.query({});
      const there = open.find((t) => t.url === url.href && !t.pendingUrl && !t.incognito);
      const tab = there ?? (await deps.api.tabs.create({ url: url.href, active: true }));
      try {
        const { mode } = await openBeside(deps.api, tab, new URL(path, b).href);
        const how = { split: 'side by side', tiled: 'in two windows', window: 'in a new window' }[
          mode
        ];
        return { summary: `${new URL(a).host} and ${new URL(b).host}, ${how}, on the same page.` };
      } catch (e) {
        if (e instanceof DevInputError) return { summary: e.message };
        throw e;
      }
    },
  };
}
