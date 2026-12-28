/**
 * Runtime messages for what one website has stored (`tags-4mpm`, `tags-92i9`). The full page only.
 * Values are in the answer to `stored.list` and nowhere else: not in a problem, a log or History.
 */

import type { TaggedDb } from '../domain/db';
import { clearSiteData } from '../domain/dev/site-data';
import { beginHistoryStep, finishHistoryStep } from '../domain/history/store';
import {
  type Change,
  clearPage,
  mayRead,
  mayReadCookies,
  pagesOf,
  type Ref,
  readCookies,
  readPage,
  readRefs,
  writeChanges,
} from '../domain/stored/change';
import { dropKept, forgetKept, keep, STORED_LOCK } from '../domain/stored/kept';
import type { ChromeApi, Cookie, Tab } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';

export interface StoredItem extends Ref {
  value: string;
  /** Cookies only. */
  httpOnly?: boolean;
}

type Listed =
  | {
      status: 'ok';
      /** The page that was read. `sessionStorage` is its own. */
      tabId: number;
      title: string;
      /** How many loaded pages of this address there are. */
      pages: number;
      items: StoredItem[];
      /** `false`: Chrome was not asked for cookies, or said no. */
      cookies: boolean;
    }
  /** `silent`: the page changed or did not answer. */
  | { status: 'private' | 'none' | 'access' | 'silent' }
  | { status: 'asleep'; tabId: number };

export interface StoredMessages {
  'stored.list': { args: { origin: string }; result: Listed };
  /** Only `to`: adds. Only `from`: deletes. Both: changes, and moves when they differ. */
  'stored.change': {
    args: {
      origin: string;
      tabId: number;
      from?: Ref;
      to?: { type: Ref['type']; key: string; value: string };
    };
    result: { done: boolean; problem?: string; step?: string };
  };
  /** Everything the address has stored but its cookies. It cannot be undone. */
  'stored.clear': {
    args: { origin: string; confirm: true };
    result: { cleared?: number; problem?: string };
  };
}

interface StoredDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  isPrivate: (url: string) => boolean;
}
interface PlaceCtx {
  place?: 'dialog' | 'popup' | 'page';
}

const WORD = { local: 'localStorage value', session: 'sessionStorage value', cookie: 'cookie' };
const MOVED = 'That page moved on or did not answer. Nothing was changed.';
const FAILED = 'That did not work. Nothing was changed.';
const WHY = {
  moved: MOVED,
  changed: 'The site changed that itself just now. Nothing was changed. Look again first.',
  failed: 'It was not accepted: it may be too large, or not allowed. Nothing was changed.',
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const onlyKeys = (o: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(o).every((k) => keys.includes(k));
const isType = (v: unknown): v is Ref['type'] => v === 'local' || v === 'session' || v === 'cookie';
const isText = (v: unknown): v is string => typeof v === 'string';

/** Exactly an origin: anything longer or wider is refused, never trimmed. */
const isOrigin = (v: unknown): v is string => {
  if (!isText(v) || !/^https?:\/\/[^/*]+$/.test(v)) return false;
  try {
    return new URL(v).origin === v;
  } catch {
    return false;
  }
};
const isRef = (v: unknown): v is Ref =>
  isObject(v) &&
  onlyKeys(v, ['type', 'key', 'path', 'domain']) &&
  isType(v.type) &&
  isText(v.key) &&
  [v.path, v.domain].every((x) => x === undefined || (isText(x) && v.type === 'cookie'));
const isItem = (v: unknown): v is { type: Ref['type']; key: string; value: string } =>
  isObject(v) &&
  onlyKeys(v, ['type', 'key', 'value']) &&
  isType(v.type) &&
  isText(v.key) &&
  isText(v.value);

const refOf = (c: Cookie): Ref => ({
  type: 'cookie',
  key: c.name,
  path: c.path,
  ...(c.domain ? { domain: c.domain } : {}),
});

/** What to write, in the order in which stopping halfway loses nothing. */
function planOf(
  origin: string,
  from: { ref: Ref; now: string | Cookie | null } | undefined,
  to: { ref: Ref; now: string | Cookie | null; value: string } | undefined
): Change[] {
  const change = (ref: Ref, now: string | Cookie | null, value: string | null): Change => {
    if (ref.type !== 'cookie')
      return { type: ref.type, key: ref.key, from: now as string, to: value };
    const before = now as Cookie | null;
    // A cookie keeps every setting it had; a new one lasts until Chrome closes.
    const like =
      before ??
      (from?.ref.type === 'cookie' ? (from.now as Cookie) : undefined) ??
      ({
        path: '/',
        domain: new URL(origin).hostname,
        hostOnly: true,
        secure: origin.startsWith('https:'),
        httpOnly: false,
        sameSite: 'lax',
      } as const);
    return {
      type: 'cookie',
      from: before,
      to: value === null ? null : { ...like, name: ref.key, value },
    };
  };
  const put = to && change(to.ref, to.now, to.value);
  const same = from && to && JSON.stringify(from.ref) === JSON.stringify(to.ref);
  const drop = from && !same ? change(from.ref, from.now, null) : undefined;
  if (!put || !drop) return [put ?? drop].filter((c) => c !== undefined);
  // Within the page's storage both happen at once, and what goes makes room for what comes.
  return put.type !== 'cookie' && drop.type !== 'cookie' ? [drop, put] : [put, drop];
}

export function createStoredHandlers<Ctx extends PlaceCtx, Deps extends StoredDeps>(guard: {
  bad: () => Error;
  notPrivately: (deps: Deps, ctx: Ctx | undefined) => Promise<void>;
}) {
  const start = async (deps: Deps, ctx: Ctx | undefined) => {
    // `access.ts` says so too: this is the second lock on the same door.
    if (ctx?.place !== 'page') throw guard.bad();
    await guard.notPrivately(deps, ctx);
  };

  async function list(deps: Deps, origin: string): Promise<Listed> {
    const { api } = deps;
    if (deps.isPrivate(`${origin}/`)) return { status: 'private' };
    const { loaded, asleep } = await pagesOf(api, origin, deps.isPrivate);
    const tab = loaded[0];
    if (!tab) return asleep ? { status: 'asleep', tabId: asleep.id } : { status: 'none' };
    if (!(await mayRead(api, origin))) return { status: 'access' };
    const page = await readPage(api, tab.id, origin);
    if (!page) return { status: 'silent' };
    const cookies = (await mayReadCookies(api))
      ? await readCookies(api, tab.url as string)
      : undefined;
    const pairs = (type: 'local' | 'session') =>
      (page[type] ?? [])
        .map(([key, value]): StoredItem => ({ type, key, value }))
        .sort((a, b) => (a.key < b.key ? -1 : 1));
    return {
      status: 'ok',
      tabId: tab.id,
      title: tab.title ?? '',
      pages: loaded.length,
      cookies: cookies !== undefined,
      items: [
        ...pairs('local'),
        ...pairs('session'),
        ...(cookies ?? [])
          .map((c): StoredItem => ({ ...refOf(c), value: c.value, httpOnly: c.httpOnly }))
          .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
      ],
    };
  }

  /** A page to work through, or why there is none. */
  async function pageFor(
    deps: Deps,
    origin: string,
    tabId: number | undefined,
    needs: { cookies: boolean; session: boolean }
  ): Promise<Tab | string> {
    const { host } = new URL(origin);
    if (deps.isPrivate(`${origin}/`)) return `${host} is private, so Tagged leaves it alone.`;
    const { loaded } = await pagesOf(deps.api, origin, deps.isPrivate);
    const own = loaded.find((t) => t.id === tabId);
    if (needs.session && !own) {
      return 'That tab is closed or shows another page, and its sessionStorage went with it.';
    }
    const tab = own ?? loaded[0];
    if (!tab) return `Open a page of ${host} first. Nothing was changed.`;
    if (
      !(await mayRead(deps.api, origin)) ||
      (needs.cookies && !(await mayReadCookies(deps.api)))
    ) {
      return 'Tagged has no access to this site any more. Nothing was changed.';
    }
    return tab;
  }

  type ChangeArgs = StoredMessages['stored.change']['args'];
  async function change(
    deps: Deps,
    { origin, tabId, from, to }: ChangeArgs
  ): Promise<StoredMessages['stored.change']['result']> {
    const no = (problem: string) => ({ done: false, problem });
    const { api, db } = deps;
    const has = (type: Ref['type']) => from?.type === type || to?.type === type;
    const tab = await pageFor(deps, origin, tabId, {
      cookies: has('cookie'),
      session: has('session'),
    });
    if (typeof tab === 'string') return no(tab);
    const target: Ref | undefined = to && {
      type: to.type,
      key: to.key,
      ...(to.type !== 'cookie'
        ? {}
        : from?.type === 'cookie'
          ? { path: from.path ?? '/', ...(from.domain ? { domain: from.domain } : {}) }
          : { path: '/', domain: new URL(origin).hostname }),
    };
    const own: Ref | undefined = from && {
      type: from.type,
      key: from.key,
      ...(from.type === 'cookie'
        ? { path: from.path ?? '/', ...(from.domain ? { domain: from.domain } : {}) }
        : {}),
    };
    const now = await readRefs(
      api,
      tab,
      origin,
      [own, target].filter((r) => r !== undefined)
    );
    if (!now) return no(MOVED);
    if (own && now[0] === null) return no('It is not there any more. Nothing was changed.');
    const plan = planOf(
      origin,
      own && { ref: own, now: now[0] as string | Cookie },
      target && to && { ref: target, now: now[own ? 1 : 0] ?? null, value: to.value }
    );
    if (plan.every((c) => JSON.stringify(c.from) === JSON.stringify(c.to))) return { done: true };

    const id = crypto.randomUUID();
    const at = deps.now();
    if (!(await keep(api, db, id, { origin, tabId: tab.id, at, changes: plan }))) {
      return no('That is too large to keep for Undo. Nothing was changed.');
    }
    const word = `a ${WORD[(from ?? target)?.type ?? 'local']}`;
    const { host } = new URL(origin);
    const parts = plan.map((_, i) => `${id}/${i}`);
    let done = 0;
    try {
      const row = await beginHistoryStep(db, {
        id,
        kind: 'stored.change',
        // The key can say something about a person too: it is only said on the screen itself.
        label: from
          ? to
            ? `Changed ${word} of ${host}`
            : `Deleted ${word} of ${host}`
          : `Added ${word} to ${host}`,
        place: 'page',
        at,
        parts: parts.map((part) => ({ id: part, payload: { url: `${origin}/` } })),
      });
      if (!row) return no(FAILED);
      const result = await writeChanges(api, tab.id, origin, plan);
      done = result.done;
      if (result.outcome === 'ok') return { done: true, step: id };
      if (done === 0) return no(WHY[result.outcome]);
      return {
        done: true,
        step: id,
        problem: 'The new one is stored, but the old one could not be deleted.',
      };
    } finally {
      // Not written: it stays “did not finish”, and Undo looks at what is really there.
      await finishHistoryStep(db, id, parts.slice(0, done), undefined, deps.locks).catch(
        () => undefined
      );
      if (done === 0) await forgetKept(api, [id]).catch(() => undefined);
    }
  }

  async function clear(
    deps: Deps,
    origin: string
  ): Promise<StoredMessages['stored.clear']['result']> {
    const { api, db } = deps;
    const tab = await pageFor(deps, origin, undefined, { cookies: false, session: false });
    if (typeof tab === 'string') return { problem: tab };
    if (!(await api.permissions.contains({ permissions: ['browsingData'] }))) {
      return { problem: 'Access was not allowed. Nothing was cleared.' };
    }
    const id = crypto.randomUUID();
    await beginHistoryStep(db, {
      id,
      kind: 'site.storage',
      label: `Cleared the data of ${origin}`,
      place: 'page',
      at: deps.now(),
      parts: [{ id: 'st-0', payload: { origin, types: ['siteData'] } }],
    });
    let cleared = 0;
    let any = false;
    try {
      // Each tab has a `sessionStorage` of its own, which Chrome’s own clearing leaves.
      const { loaded } = await pagesOf(api, origin, deps.isPrivate);
      for (const page of loaded) {
        const n = await clearPage(api, page.id, origin);
        any ||= n !== undefined;
        cleared += n ?? 0;
      }
      if (!any) return { problem: MOVED.replace('changed', 'cleared') };
      // The old values must not stay behind for Undo when the person wants them gone.
      await dropKept(api, db, (at) => at === origin);
      return (await clearSiteData(api, origin).catch(() => 'denied')) === 'cleared'
        ? { cleared }
        : { cleared, problem: 'Its databases and files could not be cleared.' };
    } finally {
      await finishHistoryStep(db, id, any ? ['st-0'] : [], undefined, deps.locks).catch(
        () => undefined
      );
    }
  }

  return {
    async 'stored.list'(raw: unknown, deps: Deps, ctx?: Ctx): Promise<Listed> {
      await start(deps, ctx);
      if (!isObject(raw) || !onlyKeys(raw, ['origin']) || !isOrigin(raw.origin)) throw guard.bad();
      // What went wrong is not passed on or logged: it can hold a value.
      return list(deps, raw.origin).catch(() => ({ status: 'silent' as const }));
    },

    async 'stored.change'(raw: unknown, deps: Deps, ctx?: Ctx) {
      await start(deps, ctx);
      if (!isObject(raw) || !onlyKeys(raw, ['origin', 'tabId', 'from', 'to'])) throw guard.bad();
      const { origin, tabId, from, to } = raw;
      if (!isOrigin(origin) || typeof tabId !== 'number') throw guard.bad();
      if (from !== undefined && !isRef(from)) throw guard.bad();
      if (to !== undefined && !isItem(to)) throw guard.bad();
      if (!from && !to) throw guard.bad();
      const args = { origin, tabId, ...(from ? { from } : {}), ...(to ? { to } : {}) };
      return deps.locks.request(STORED_LOCK, () =>
        change(deps, args).catch(() => ({ done: false, problem: 'That did not work.' }))
      );
    },

    async 'stored.clear'(raw: unknown, deps: Deps, ctx?: Ctx) {
      await start(deps, ctx);
      if (!isObject(raw) || !onlyKeys(raw, ['origin', 'confirm'])) throw guard.bad();
      const { origin, confirm } = raw;
      if (!isOrigin(origin) || confirm !== true) throw guard.bad();
      return deps.locks.request(STORED_LOCK, () =>
        clear(deps, origin).catch(() => ({ problem: 'That did not work.' }))
      );
    },
  };
}
