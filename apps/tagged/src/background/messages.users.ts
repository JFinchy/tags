/** Runtime messages for test users in the Site tab (`tags-sr2t`). Values only in `users.readNow`. */

import type { TaggedDb } from '../domain/db';
import {
  type AuthProfile,
  type ProfileCookie,
  portOf,
  profileMatches,
} from '../domain/dev/profiles';
import { readStoredNow } from '../domain/dev/read-now';
import { listProfiles } from '../domain/dev/store';
import type { ChromeApi, Tab } from '../platform/chrome-api';
import type { MessageMap, ProfileView } from './messages';

type RunResult = MessageMap['dev.run']['result'];

export interface UsersMessages {
  /** Names and settings, no values. */
  'users.list': { args: Record<string, never>; result: { users: ProfileView[] } };
  /** Becomes this test user on the page of that address last looked at, and loads it again. */
  'users.use': { args: { id: string }; result: { summary: string; used: boolean } };
  /** What an open page of `origin` has stored, to make a test user of. The full page only. */
  'users.readNow': {
    args: { origin: string };
    result: {
      localStorage: Record<string, string>;
      cookies: ProfileCookie[];
      /** Names of what a test user cannot hold. */
      left: string[];
      problem?: string;
    };
  };
}

interface UsersDeps {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
  isPrivate: (url: string) => boolean;
}
interface PlaceCtx {
  place?: 'dialog' | 'popup' | 'page';
}

const only = (raw: unknown, key: string): string | undefined => {
  if (typeof raw !== 'object' || raw === null || Object.keys(raw).join() !== key) return undefined;
  const v = (raw as Record<string, unknown>)[key];
  return typeof v === 'string' && v !== '' && v.length <= 500 ? v : undefined;
};

const covers = (p: AuthProfile, url: string): boolean => {
  try {
    const page = new URL(url);
    return profileMatches(p.pattern, url) && (p.port === undefined || portOf(page) === p.port);
  } catch {
    return false;
  }
};

export function createUsersHandlers<Ctx extends PlaceCtx, Deps extends UsersDeps>(guard: {
  requirePage: (ctx: Ctx | undefined) => void;
  bad: () => Error;
  missing: () => Error;
  notPrivately: (deps: Deps, ctx: Ctx | undefined) => Promise<void>;
  view: (profile: AuthProfile) => ProfileView;
  runProfile: (deps: Deps, profile: AuthProfile, tab: Tab) => Promise<RunResult>;
  /** The page the person was last on. */
  front: (deps: Deps, ctx: Ctx | undefined) => Promise<Tab | undefined>;
}) {
  /** Loaded pages that fit: the one in front first, then the one last looked at. */
  const pageFor = async (deps: Deps, ctx: Ctx | undefined, fits: (url: string) => boolean) => {
    const ok = (t: Tab | undefined): t is Tab =>
      t !== undefined &&
      !t.incognito &&
      !t.discarded &&
      t.status !== 'unloaded' &&
      fits(t.url ?? '');
    const front = await guard.front(deps, ctx);
    if (ok(front)) return front;
    return (await deps.api.tabs.query({}))
      .filter(ok)
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
  };

  return {
    async 'users.list'(raw: unknown, deps: Deps, ctx?: Ctx) {
      guard.requirePage(ctx);
      if (typeof raw !== 'object' || raw === null || Object.keys(raw).length) throw guard.bad();
      return { users: (await listProfiles(deps.db)).map(guard.view) };
    },

    async 'users.use'(raw: unknown, deps: Deps, ctx?: Ctx) {
      guard.requirePage(ctx);
      const id = only(raw, 'id');
      if (!id) throw guard.bad();
      await guard.notPrivately(deps, ctx);
      const profile = await deps.db.authProfiles.get(id);
      if (!profile) throw guard.missing();
      const tab = await pageFor(deps, ctx, (url) => covers(profile, url));
      if (!tab) {
        return {
          used: false,
          summary: `Open a page where ${profile.name} works first, then try again.`,
        };
      }
      const r = await guard.runProfile(deps, profile, tab);
      if (r.outcome !== 'applied' && r.outcome !== 'partial')
        return { used: false, summary: r.summary };
      // The page read its storage before the values were there.
      await deps.api.tabs.reload(tab.id);
      const host = new URL(tab.url as string).host;
      return {
        used: true,
        summary: r.outcome === 'partial' ? r.summary : `You are now “${profile.name}” on ${host}.`,
      };
    },

    async 'users.readNow'(raw: unknown, deps: Deps, ctx?: Ctx) {
      guard.requirePage(ctx);
      const origin = only(raw, 'origin');
      if (!origin || !/^https?:\/\/[^/*]+$/.test(origin)) throw guard.bad();
      await guard.notPrivately(deps, ctx);
      const none = { localStorage: {}, cookies: [], left: [] };
      const at = (url: string) => {
        try {
          return new URL(url).origin === origin;
        } catch {
          return false;
        }
      };
      const tab = await pageFor(deps, ctx, at);
      if (!tab) return { ...none, problem: `Open a page of ${new URL(origin).host} first.` };
      const access = {
        origins: [`${new URL(origin).protocol}//${new URL(origin).hostname}/*`],
        permissions: ['cookies'],
      };
      if (!(await deps.api.permissions.contains(access))) {
        return { ...none, problem: 'Access was not allowed. Nothing was read.' };
      }
      const now = await readStoredNow(deps.api, tab, deps.now());
      return now ?? { ...none, problem: 'That page changed or did not answer. Nothing was read.' };
    },
  };
}
