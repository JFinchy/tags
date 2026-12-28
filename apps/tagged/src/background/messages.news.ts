/**
 * The one line for news above the tab list (`tags-c1qp`): of everything that waits for the person,
 * only the most important. Each item was a banner of its own in the old interface, and is answered
 * by the same operation as there.
 */
import { LATER_KEY } from '../domain/context/news-later';
import { bringBack, morningOffer, startFresh } from '../domain/day/morning';
import { remindNow } from '../domain/day/remind';
import type { TaggedDb } from '../domain/db';
import { readGithubSettings } from '../domain/github/settings';
import { listOldPages } from '../domain/old/old';
import { readRunning } from '../domain/project/run';
import { UI_MOVED_KEY } from '../domain/settings/ui-next';
import { cyrb53 } from '../domain/snapshots/capture';
import { BACK_BADGE_KEY, BACK_WHY_KEY } from '../domain/snooze/snooze';
import { happenedText, spaceNames } from '../domain/snooze/until';
import { readPresentingState } from '../domain/visibility/filter';
import { isMonday } from '../domain/week/week';
import { pendingRenames } from '../domain/workspaces/links';
import type { ChromeApi } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';
import type { Place } from './access';
import type { FullSpot } from './full-spots';
import { stepLeftBy } from './history-wire';
import type { MessageMap, MessageOp } from './messages';

/** The written order of importance: what could be lost first, what can wait longest last. */
export const NEWS_ORDER = [
  'crash',
  'remind',
  'morning',
  'paused',
  'moved',
  'back',
  'renamed',
  'notice',
  'merged',
  'group-tags',
  'folder-tags',
  'setup',
  'learned',
  'nested',
  'run',
  'week',
  'old',
] as const;
export type NewsKind = (typeof NEWS_ORDER)[number];

export interface NewsItem {
  id: string;
  kind: NewsKind;
  text: string;
  /** Said first, in bold. */
  lead?: string;
  /** The button that does it. Absent: there is only something to know. */
  yes?: string;
  /** What the quiet button says, when it is more than “Not now”. */
  no?: string;
  /** The button only goes somewhere. */
  go?: FullSpot | 'tags' | 'week' | 'day';
  /** This place may not do it: the button opens the full page, where the line is as well. */
  full?: true;
  /** The steps that are going (`tags-bazv`). `step` is the next one, if any is left. */
  steps?: { id: string; name: string; done: number; total: number; step?: string; next?: string };
}

type None = Record<string, never>;
export interface NewsMessages {
  'news.get': { args: None; result: { item: NewsItem | null } };
  'news.do': { args: { id: string }; result: { summary: string; step?: string } };
  /** "Not now", which is remembered. */
  'news.later': { args: { id: string }; result: { done: true; summary?: string; step?: string } };
}

interface Found extends Omit<NewsItem, 'kind' | 'full'> {
  run?: () => Promise<string>;
  /** The quiet button is an answer of its own, with something to say, and is not remembered. */
  refuse?: () => Promise<string>;
  /** What "Not now" clears besides being remembered. */
  drop?: () => Promise<unknown>;
  /** The dialog over a website may do it too. */
  inDialog?: boolean;
  /** "Not now" holds this long. Default: for good, as long as it is about the same thing. */
  quietFor?: number;
}

interface NewsDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: { ready(): Promise<void>; isPrivateUrl(url: string): boolean };
  isPrivate: (url: string) => boolean;
}
type Call = <K extends MessageOp>(
  op: K,
  args: MessageMap[K]['args']
) => Promise<MessageMap[K]['result']>;

const MAX_LATER = 200;
const DAY = 86_400_000;
const GONE = 'That is no longer there. Nothing was changed.';

const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const hash = (parts: readonly (string | number)[]) => cyrb53(parts.map(String).sort().join('\n'));

type Later = Record<string, { at: number; until?: number }>;
async function readLater(db: TaggedDb): Promise<Later> {
  const value = (await db.meta.get(LATER_KEY))?.value;
  return typeof value === 'object' && value !== null ? (value as Later) : {};
}
const isLater = (later: Later, id: string, now: number) => {
  const l = Object.hasOwn(later, id) ? later[id] : undefined;
  return l !== undefined && (l.until === undefined || now < l.until);
};

/** "Pull request 482 was merged. “X” is back, as you asked." Not when others came back as well. */
async function askedFor({ api, db, isPrivate }: NewsDeps, n: number): Promise<string | undefined> {
  const why = (await db.meta.get(BACK_WHY_KEY))?.value;
  // Everything back since the last look has to be this one snooze.
  if (!Array.isArray(why) || why.length !== 1 || (await readPresentingState(api)).on) return;
  const row = await db.snoozes.get(String(why[0]));
  if (!row || row.reopened !== n || row.items.some((i) => isPrivate(i.url))) return;
  const what = happenedText(row, await spaceNames(db));
  const it =
    row.items.length === 1 ? `“${row.items[0]?.title}” is` : count(n, 'tab is', 'tabs are');
  return what && `${what}. ${it} back, as you asked.`;
}

const SOURCES: Record<
  NewsKind,
  (deps: NewsDeps, call: Call) => Promise<Found | Found[] | undefined>
> = {
  async crash(_deps, call) {
    const { crash } = await call('offers.get', {});
    if (!crash || crash.tabs === 0) return undefined;
    return {
      id: `crash:${crash.snapshotId}`,
      text: `Chrome closed unexpectedly. You had ${count(crash.tabs, 'more tab', 'more tabs')} open.`,
      yes: crash.tabs === 1 ? 'Bring it back' : 'Bring them back',
      run: async () => (await call('crash.answer', { restore: true })).summary,
      drop: () => call('crash.answer', { restore: false }),
    };
  },

  async remind(deps) {
    const due = await remindNow(deps);
    return (
      due && {
        id: `remind:${due.day}`,
        text: due.text,
        yes: 'End of day',
        go: 'day',
        inDialog: true,
      }
    );
  },

  async morning(deps) {
    const offer = await morningOffer(deps);
    if (!offer) return undefined;
    const { left, tabs, text } = offer;
    return {
      id: `morning:${left.at}`,
      lead: 'Good morning.',
      text,
      ...(tabs.length > 0
        ? { yes: `Bring back ${count(tabs.length, 'tab')}`, run: () => bringBack(deps, 'dialog') }
        : {}),
      no: 'Start fresh',
      refuse: () => startFresh(deps, 'dialog'),
      inDialog: true,
    };
  },

  async paused(_deps, call) {
    const { granted, extensions, paused } = await call('calm.extensions', {});
    if (paused === 0) return undefined;
    const names = extensions.filter((e) => e.paused).map((e) => e.name);
    const id = `paused:${hash(names)}:${paused}`;
    if (!granted) {
      return {
        id,
        quietFor: DAY,
        text: 'Extensions that low power paused are still off, and Tagged no longer has access to turn them on. Do it at chrome://extensions.',
      };
    }
    return {
      id,
      quietFor: DAY,
      text: `Low power paused ${names.length ? names.join(', ') : count(paused, 'extension')}.`,
      yes: 'Turn back on now',
      run: async () =>
        (await call('calm.resume', {})).paused > 0
          ? 'Some could not be turned on. Use chrome://extensions.'
          : 'Turned back on.',
    };
  },

  async moved({ api }) {
    if ((await api.storage.local.get(UI_MOVED_KEY))[UI_MOVED_KEY] !== true) return undefined;
    return {
      id: 'moved',
      text: 'Tagged has a new interface. Shelf, Reading and Snoozed are now filters in Tabs: Saved, To read and Snoozed. Snapshots are Earlier sessions, under Saved. To go back, open Settings and choose Use the old interface.',
      drop: () => api.storage.local.set({ [UI_MOVED_KEY]: false }),
    };
  },

  async back(deps) {
    const { db } = deps;
    const n = (await db.meta.get(BACK_BADGE_KEY))?.value;
    if (typeof n !== 'number' || n <= 0) return undefined;
    return {
      id: `back:${n}`,
      quietFor: 0,
      text: (await askedFor(deps, n)) ?? `${count(n, 'tab is', 'tabs are')} back from snooze.`,
      drop: () => db.meta.bulkDelete([BACK_BADGE_KEY, BACK_WHY_KEY]),
    };
  },

  async renamed(deps, call) {
    return (await pendingRenames(deps)).map((r) => ({
      id: `renamed:${r.groupId}:${hash([r.name, r.title])}`,
      text: `You renamed the tab group ${r.name} to ${r.title}. Rename the workspace too?`,
      yes: 'Rename it',
      inDialog: true,
      run: async () => {
        const done = await call('workspaces.renameResolve', {
          groupId: r.groupId,
          action: 'rename',
        });
        return 'error' in done && done.error
          ? String(done.error)
          : `Renamed the workspace to ${r.title}.`;
      },
    }));
  },

  async notice(_deps, call) {
    const { notice } = await call('data.notice', {});
    if (!notice) return undefined;
    return {
      id: `notice:${notice.id}`,
      text: notice.text,
      drop: () => call('data.notice.dismiss', { id: notice.id }),
    };
  },

  async merged(deps, call) {
    if (!(await readGithubSettings(deps.api)).offerShelve) return undefined;
    const { tabs } = await call('github.finished', { seen: [] });
    const ready = tabs.filter((t) => t.ticked);
    if (ready.length === 0) return undefined;
    const names = [...new Set(ready.map((t) => t.name))];
    const one = names.length === 1 ? names[0]?.split('#').pop() : undefined;
    return {
      id: `merged:${hash(ready.map((t) => `${t.tabId} ${t.url}`))}`,
      text: one
        ? `Pull request ${one} was ${/^(was )?closed/.test(ready[0]?.state ?? '') ? 'closed' : 'merged'}. You have ${count(ready.length, 'tab')} about it.`
        : `${names.length} pull requests are finished. You have ${count(ready.length, 'tab')} about them.`,
      yes: ready.length === 1 ? 'Save and close it' : 'Save and close them',
      run: async () => {
        const chosen = ready.map(({ tabId, url }) => ({ tabId, url }));
        const { summary } = await call('github.shelve', { tabs: chosen });
        return summary.replace(/^Shelved/, 'Saved and closed');
      },
    };
  },

  async 'group-tags'(deps, call) {
    const { tags } = await call('offers.get', {});
    const [first] = tags;
    const tag = first?.tags[0];
    if (!first || !tag) return undefined;
    const open = new Map((await deps.api.tabs.query({})).map((t) => [t.id, t.pendingUrl || t.url]));
    const all = tags.filter((o) => o.workspace === first.workspace && o.tags.includes(tag));
    // An offer about a tab that closed or went elsewhere is about nothing.
    const live = all.filter((o) => open.get(o.tabId) === o.url);
    const drop = async () => {
      for (const o of all) await call('offers.tag', { tabId: o.tabId });
    };
    if (live.length === 0) {
      await drop();
      return SOURCES['group-tags'](deps, call);
    }
    return {
      id: `group-tags:${hash(live.map((o) => o.tabId))}:${tag}`,
      text: `${count(live.length, 'tab')} in the group ${first.workspace} ${live.length === 1 ? 'has' : 'have'} no #${tag} tag yet.`,
      yes: live.length === 1 ? 'Tag it' : 'Tag them',
      run: async () => {
        const pages = live.map(({ url, title }) => ({ url, title }));
        await call('tabs.toggleTag', { pages, tag, remove: false });
        await drop();
        return `Added #${tag} to ${count(live.length, 'tab')}.`;
      },
      drop,
    };
  },

  async 'folder-tags'(_deps, call) {
    const { state } = await call('folderTags.status', {});
    if (state?.status !== 'running' && state?.status !== 'stopped') return undefined;
    return {
      id: `folder-tags:${state.id}`,
      text: `Tagging bookmarks by folder: ${state.done} of ${state.total}${state.status === 'stopped' ? ', stopped' : ''}.`,
      yes: 'Show',
      go: 'setup',
    };
  },

  async setup(_deps, call) {
    if ((await call('setup.state', {})).status !== 'active') return undefined;
    return {
      id: 'setup',
      text: 'Setting up Tagged is not finished.',
      yes: 'Go on with setup',
      go: 'setup',
      drop: () => call('setup.save', { status: 'done' }),
    };
  },

  async learned(deps, call) {
    const { rules } = await call('offers.get', {});
    const own = rules.filter((r) => !deps.isPrivate(`https://${r.host}/`));
    return own.map((r) => ({
      id: `learned:${hash([r.id, r.value, r.replacement ?? ''])}`,
      text:
        r.kind === 'group'
          ? `You often move ${r.host} pages to the group ${r.value}.`
          : `You often take #${r.value} off ${r.host} pages${r.replacement ? ` and add #${r.replacement}` : ''}.`,
      yes: r.kind === 'group' ? 'Always suggest that' : 'Stop suggesting it',
      run: async () => {
        const { done } = await call('learned.answer', { id: r.id, yes: true });
        return done ? 'Remembered. You can change it in Settings, Learned habits.' : GONE;
      },
    }));
  },

  async nested(_deps, call) {
    if (!(await call('offers.get', {})).nestedNote) return undefined;
    return {
      id: 'nested',
      text: 'Tags with a “/” in them now sit under a parent: ci/cd under ci. No tag was renamed.',
      yes: 'Show tags',
      go: 'tags',
      drop: () => call('tags.dismissNote', {}),
    };
  },

  async run({ db, isPrivate }, call) {
    const running = await readRunning(db, isPrivate);
    if (!running) return undefined;
    const { run, workspace, steps, done, next } = running;
    const { id, name } = workspace;
    return {
      // One id for each step, so that a second press does not tick the one after it.
      id: `run:${run.at}:${next?.id ?? 'done'}`,
      text: `${name}: ${done} of ${steps.length}. ${next ? `Next: ${next.text}` : 'Every step is done.'}`,
      steps: {
        id,
        name,
        done,
        total: steps.length,
        ...(next ? { step: next.id, next: next.text } : {}),
      },
      ...(next
        ? {
            yes: 'Done',
            inDialog: true,
            run: async () => (await call('project.tick', { id, step: next.id, on: true })).summary,
          }
        : {}),
    };
  },

  /** Once a month at most: "Not now" holds until the next one. */
  async old(deps) {
    const { total } = await listOldPages(deps);
    if (total === 0) return undefined;
    const day = new Date(deps.now());
    return {
      id: `old:${day.getFullYear()}-${day.getMonth() + 1}`,
      text: `${count(total, 'saved page has', 'saved pages have')} not been opened for half a year.`,
      yes: total === 1 ? 'Look at it' : 'Look at them',
      go: 'old-pages',
      inDialog: true,
    };
  },

  async week({ now }, call) {
    if (!isMonday(now())) return undefined;
    const { onMondays, start, saved, found, closed } = await call('week.get', {});
    const parts = [
      ...(saved ? [`${count(saved, 'page')} saved`] : []),
      ...(found ? [`${found} found again`] : []),
    ];
    if (!parts.length && closed) parts.push(`${count(closed, 'tab')} closed for you`);
    if (!onMondays || !parts.length) return undefined;
    return {
      id: `week:${start}`,
      text: `Your week: ${parts.join(', ')}.`,
      yes: 'Look back',
      go: 'week',
      inDialog: true,
    };
  },
};

export function createNewsHandlers<D extends NewsDeps, C extends { place?: Place }>(wire: {
  bad: () => Error;
  /** Another operation, as Tagged's own page would ask for it. */
  call: (deps: D, ctx: C) => Call;
}) {
  const kindOf = (id: unknown): NewsKind => {
    const kind = NEWS_ORDER.find(
      (k) => typeof id === 'string' && (id === k || id.startsWith(`${k}:`))
    );
    if (!kind || (id as string).length > 300) throw wire.bad();
    return kind;
  };
  const only = (raw: unknown, keys: string[]): Record<string, unknown> => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw wire.bad();
    if (Object.keys(raw).sort().join() !== keys.join()) throw wire.bad();
    return raw as Record<string, unknown>;
  };
  const placed = (ctx: C | undefined): C => {
    if (!ctx?.place) throw wire.bad();
    return ctx;
  };
  /** What is waiting under this id right now. */
  const find = async (deps: D, ctx: C, id: string) => {
    const found = await SOURCES[kindOf(id)](deps, wire.call(deps, ctx));
    return [found ?? []].flat().find((f) => f.id === id);
  };

  return {
    async 'news.get'(raw: unknown, deps: D, ctx?: C): Promise<{ item: NewsItem | null }> {
      only(raw, []);
      const here = placed(ctx);
      await deps.sites.ready();
      const [later, presenting] = await Promise.all([
        readLater(deps.db),
        readPresentingState(deps.api),
      ]);
      const now = deps.now();
      for (const kind of NEWS_ORDER) {
        // The others name pages, groups or sites, which somebody may be watching.
        if (presenting.on && kind !== 'crash' && kind !== 'back') continue;
        let found: Found | undefined;
        try {
          const waiting = await SOURCES[kind](deps, wire.call(deps, here));
          found = [waiting ?? []].flat().find((f) => !isLater(later, f.id, now));
        } catch (e) {
          // One source that fails must not hide the rest.
          console.error(`[tagged] news: ${kind}`, e);
        }
        if (!found) continue;
        const { id, text, lead, yes, no, go, inDialog, steps } = found;
        const full = here.place === 'dialog' && yes !== undefined && !inDialog;
        return {
          item: {
            id,
            kind,
            text,
            ...(lead ? { lead } : {}),
            ...(yes ? { yes } : {}),
            ...(no ? { no } : {}),
            ...(go ? { go } : {}),
            ...(full ? { full: true } : {}),
            ...(steps ? { steps } : {}),
          },
        };
      }
      return { item: null };
    },

    async 'news.do'(raw: unknown, deps: D, ctx?: C): Promise<{ summary: string; step?: string }> {
      const id = only(raw, ['id']).id as string;
      kindOf(id);
      const here = placed(ctx);
      await deps.sites.ready();
      const found = await find(deps, here, id);
      if (!found?.run) return { summary: GONE };
      const { run } = found;
      // The table lets the dialog ask; what it may do is only what it can do elsewhere too.
      if (here.place === 'dialog' && !found.inDialog) throw wire.bad();
      const { value: summary, step } = await stepLeftBy(deps, run);
      return { summary, ...(step ? { step } : {}) };
    },

    async 'news.later'(
      raw: unknown,
      deps: D,
      ctx?: C
    ): Promise<NewsMessages['news.later']['result']> {
      const id = only(raw, ['id']).id as string;
      kindOf(id);
      await deps.sites.ready();
      const found = await find(deps, placed(ctx), id);
      if (!found) return { done: true };
      if (found.refuse) {
        const { value: summary, step } = await stepLeftBy(deps, found.refuse);
        return { done: true, summary, ...(step ? { step } : {}) };
      }
      const at = deps.now();
      if (found.quietFor !== 0) {
        await deps.db.transaction('rw', deps.db.meta, async () => {
          const later = {
            ...(await readLater(deps.db)),
            [id]: { at, ...(found.quietFor ? { until: at + found.quietFor } : {}) },
          };
          const newest = Object.entries(later)
            .sort(([, a], [, b]) => b.at - a.at)
            .slice(0, MAX_LATER);
          await deps.db.meta.put({ key: LATER_KEY, value: Object.fromEntries(newest) });
        });
      }
      await found.drop?.();
      return { done: true };
    },
  };
}
