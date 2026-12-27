/**
 * Turns a `Choice` into what it would do right now: a plain line, the affected items and how to run
 * it. Reads only. Private-site and incognito tabs are never listed, so never acted on. Every id and
 * name is looked up in live state; nothing here trusts the one that asked.
 */
import { TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import {
  type BulkDeps,
  type CloseAction,
  isRecoverableUrl,
  planNow,
  planSort,
  readUndo,
  siteKey,
  tabUrl,
} from '../bulk';
import { movableTabs } from '../bulk/move';
import { staleness } from '../bulk/undo';
import type { PaletteCommandId } from '../commands';
import { restoreGroupCommandId } from '../commands';
import { type ArrangeDeps, planWindowGrouping } from '../groups/arrange';
import { sharedGroupIdsOrUnknown } from '../groups/shared';
import { workCollapseOptions } from '../settings';
import { openKeys } from '../snapshots/restore';
import { snoozePresets, validWakeAt } from '../snooze';
import {
  isLikelyCall,
  keptByRule,
  type ProtectionCheck,
  readProtection,
  suspendSkipReason,
} from '../suspend';
import type { TabListItem } from '../tabs/list';
import { ONLY_PREFIX, parseTerm, showTerm, tagCovers, termName } from '../tags/match';
import { fold } from '../tags/names';
import { getTag } from '../tags/tags';
import { isHttpUrl, normalisedKey, pageIdentityKeys } from '../url-key';
import { matchWorkspace } from '../workspaces/match';
import { collectPages } from '../workspaces/pages';
import { listWorkspaces } from '../workspaces/store';
import type { Choice, When } from './intent';
import { describeMatch, matchTabs } from './match';

export interface ResolveDeps extends ArrangeDeps {
  bulk: BulkDeps;
  /** The open tabs as the Tabs screen lists them. */
  openTabs: () => Promise<TabListItem[]>;
}

export interface RequestPlace {
  /** The tab the palette was opened over. */
  host?: Tab;
  /** The window the request came from. */
  windowId?: number;
  /** Where the palette runs: never closed. */
  protectedIds: ReadonlySet<number>;
}

export interface RequestItem {
  title: string;
  detail: string;
  /** Stays as it is: what an exception keeps. */
  kept?: boolean;
  /** Open in another window than the one asked from. */
  elsewhere?: boolean;
  /** The tab, when it can be left out on its own. */
  tabId?: number;
}

export type Execution =
  | { kind: 'command'; id: PaletteCommandId }
  /** `heldIds`: listed as kept, so never unloaded by this run, whatever changes meanwhile. */
  | { kind: 'suspend'; tabIds: number[]; heldIds: ReadonlySet<number> }
  | { kind: 'stash'; tabs: Tab[]; skipPinned: boolean }
  | { kind: 'snooze'; tabIds?: number[]; groupId?: number; wakeAt: number }
  | { kind: 'close'; action: CloseAction; host: Tab; only: ReadonlySet<number> }
  | { kind: 'move'; host: Tab }
  | { kind: 'workspace'; id: string }
  | { kind: 'mark'; what: MarkCommand; tabs: Tab[]; name: string };
export type MarkCommand = 'tag' | 'group-as' | 'read-later' | 'mute';

export interface Resolved {
  /** The choice made specific, so that resolving it again finds this and only this. */
  choice: Choice;
  summary: string;
  items: RequestItem[];
  /** Everything that would change; another value means another preview. */
  state: string;
  run: Execution;
}

export interface Resolution {
  found: Resolved[];
  /** Why nothing was found. */
  note: string;
}

/** The request without the tabs the person left out. Undefined when nothing is left to do. */
export function leaveOut(found: Resolved, skip: ReadonlySet<number>): Execution | undefined {
  const { run } = found;
  if (skip.size === 0) return run;
  const stays = (t: Tab) => !skip.has(t.id);
  const ids = found.items.flatMap((i) =>
    i.kept || i.tabId === undefined || skip.has(i.tabId) ? [] : [i.tabId]
  );
  if (ids.length === 0) return undefined;
  switch (run.kind) {
    case 'suspend':
      return { ...run, tabIds: run.tabIds.filter((id) => !skip.has(id)) };
    case 'stash':
    case 'mark':
      return { ...run, tabs: run.tabs.filter(stays) };
    case 'snooze':
      return { kind: 'snooze', wakeAt: run.wakeAt, tabIds: ids };
    case 'close':
      return { ...run, only: new Set(ids) };
    default:
      return undefined;
  }
}

const none = (note: string): Resolution => ({ found: [], note });
const one = (
  choice: Choice,
  summary: string,
  items: RequestItem[],
  run: Execution,
  state: unknown
): Resolution => ({
  found: [{ choice, summary, items, run, state: JSON.stringify([choice, run.kind, state]) }],
  note: '',
});

const tabsText = (n: number) => `${n} ${n === 1 ? 'tab' : 'tabs'}`;
const pagesText = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;
/** "2 tabs", or "2 tabs and 1 private page": private ones are counted, never named. */
const andPrivate = (shown: string, shownCount: number, hidden: number) => {
  const more = `${hidden} private ${hidden === 1 ? 'page' : 'pages'}`;
  if (hidden === 0) return shown;
  return shownCount === 0 ? more : `${shown} and ${more}`;
};
const groupName = (title: string | undefined) => title?.trim() || 'Untitled group';

function hostName(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

const itemOf = (t: Tab, windowId?: number): RequestItem => ({
  title: t.title || tabUrl(t),
  detail: hostName(tabUrl(t)),
  tabId: t.id,
  ...(windowId !== undefined && t.windowId !== windowId ? { elsewhere: true } : {}),
});
const stateOf = (tabs: readonly Tab[]) =>
  tabs.map((t) => [t.id, t.windowId, tabUrl(t), t.pendingUrl ?? '']);

/** A tab the box may list and act on. */
const usable = (deps: ResolveDeps, t: Tab): boolean =>
  t.incognito !== true &&
  !deps.sites.isPrivateUrl(tabUrl(t)) &&
  !(t.pendingUrl && deps.sites.isPrivateUrl(t.pendingUrl));

const groupOf = (t: Tab) =>
  t.groupId === undefined || t.groupId === TAB_GROUP_ID_NONE ? undefined : t.groupId;

/** The open tabs a tag or a site names. A bare word can name several sites: one entry each. */
async function namedTabs(
  deps: ResolveDeps,
  choice: Choice,
  tabs: readonly Tab[]
): Promise<Array<{ value: string; tabs: Tab[] }>> {
  const web = tabs.filter((t) => isHttpUrl(tabUrl(t)));
  if (choice.target === 'tag') {
    const tag = await tagMatcher(deps, choice.value);
    if (!tag) return [];
    const found = web.filter((t) => tag.matches(tabUrl(t)));
    return found.length > 0 ? [{ value: tag.name, tabs: found }] : [];
  }
  const asked = choice.value
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/^www\./, '');
  const dotted = asked.includes('.') || asked === 'localhost';
  const found = web.filter((t) => {
    const url = tabUrl(t);
    if (!dotted) return siteKey(url).split('.')[0] === asked;
    const host = hostName(url);
    return host === asked || host.endsWith(`.${asked}`);
  });
  const sites = new Map<string, Tab[]>();
  for (const t of found) {
    const key = siteKey(tabUrl(t));
    sites.set(key, [...(sites.get(key) ?? []), t]);
  }
  return [...sites].map(([site, list]) => ({
    value: dotted && sites.size === 1 ? asked : site,
    tabs: list,
  }));
}

/**
 * Whether a URL is one of the pages of `work`, or of `=#work`. A name covers what is under it, so
 * a parent that exists only through its children counts.
 */
async function tagMatcher(deps: ResolveDeps, term: string) {
  const record = await getTag(deps.db, termName(term));
  if (!record && !(await deps.db.tags.toArray()).some((t) => tagCovers(term, t.name))) {
    return undefined;
  }
  const mark = parseTerm(term).only ? ONLY_PREFIX : '';
  const name = `${mark}${record?.name ?? termName(term)}`;
  const [pages, collapse] = await Promise.all([
    collectPages(deps.api, deps.db, deps.sites),
    workCollapseOptions(deps.api),
  ]);
  const matched = matchWorkspace({ include: [name], exclude: [] }, pages).matched;
  const keys = new Set(matched.flatMap((p) => [p.key, ...pageIdentityKeys(p.url, collapse)]));
  return {
    name,
    matches: (url: string) => pageIdentityKeys(url, collapse).some((k) => keys.has(k)),
  };
}

/**
 * What one name of an exception keeps. Generous on purpose: keeping too much is the safe mistake.
 * A dotted name is that host and its subdomains; a bare word is any part of a host, or a tag.
 */
async function keepMatcher(deps: ResolveDeps, raw: string) {
  const isTag = /^=?#/.test(raw);
  const name = raw.replace(/^=?#/, '').replace(/^www\./, '');
  const dotted = !isTag && (name.includes('.') || name === 'localhost');
  const tag = dotted ? undefined : await tagMatcher(deps, raw.startsWith(ONLY_PREFIX) ? raw : name);
  return (url: string) => {
    const host = hostName(url);
    if (dotted) return host === name || host.endsWith(`.${name}`);
    const site = !isTag && host.split('.').slice(0, -1).includes(name);
    return site || tag?.matches(url) === true;
  };
}

/** The exception as a test on tabs, or the name that nothing open or saved goes by. */
async function keeper(deps: ResolveDeps, exclude: string) {
  const [tabs, pages] = await Promise.all([deps.api.tabs.query({}), deps.db.pages.toArray()]);
  const known = [
    ...tabs.filter((t) => usable(deps, t)).map(tabUrl),
    ...pages.map((p) => p.url),
  ].filter((url) => isHttpUrl(url) && !deps.sites.isPrivateUrl(url));
  const matchers: Array<(url: string) => boolean> = [];
  for (const name of exclude.split(',')) {
    const matches = await keepMatcher(deps, name);
    if (!known.some(matches)) return { missing: name };
    matchers.push(matches);
  }
  return {
    keeps: (t: Tab) =>
      [t.url, t.pendingUrl].some((url) => !!url && matchers.some((matches) => matches(url))),
  };
}

const unknownName = (name: string) =>
  none(`Nothing open or saved goes by "${name}", so nothing was done.`);

/** "Close 14 tabs in this window. Keeps 3 from github.com", and the items of both halves. */
function withKept(summary: string, exclude: string, kept: readonly RequestItem[]) {
  const names = exclude.split(',').join(' and ');
  return {
    summary: `${summary}. Keeps ${kept.length} from ${names}`,
    kept: kept.map((i) => ({ ...i, kept: true })),
  };
}

const WHEN_LABEL: Record<Exclude<When, ''>, string> = {
  'later-today': 'later today',
  'this-evening': 'this evening',
  tomorrow: 'tomorrow',
  'this-weekend': 'this weekend',
  'next-week': 'next week',
};

/** "Wed 23 Dec, 09:00": the whole date, so midnight passing cannot change what it means. */
function fullTime(at: number): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(at));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('weekday')} ${get('day')} ${get('month')}, ${get('hour')}:${get('minute')}`;
}

const SNOOZE_WHENS: Exclude<When, ''>[] = [
  'later-today',
  'this-evening',
  'tomorrow',
  'this-weekend',
  'next-week',
];

/** Suspend, stash and snooze: the same tab sets, each leaving out what its command leaves. */
async function resolveTabAction(
  deps: ResolveDeps,
  place: RequestPlace,
  choice: Choice
): Promise<Resolution> {
  const { command, target } = choice;
  const { host, windowId } = place;
  const verb = command === 'suspend' ? 'Suspend' : command === 'stash' ? 'Stash' : 'Snooze';
  if (windowId === undefined) return none('No window to act on.');
  // Read before the preview is made: a likely call is listed as kept, so it is seen beforehand.
  const protect: ProtectionCheck | undefined =
    command === 'suspend' ? await readProtection(deps.api, deps.now) : undefined;
  const shared = await sharedGroupIdsOrUnknown(deps.api);
  const inShared = (t: Tab) => {
    const g = groupOf(t);
    return g !== undefined && (shared === undefined || shared.has(g));
  };
  const fits = (t: Tab) =>
    usable(deps, t) &&
    isHttpUrl(tabUrl(t)) &&
    (command === 'suspend' ? suspendSkipReason(t, false) === undefined : !inShared(t));

  const build = (
    specific: Choice,
    tabs: Tab[],
    where: string,
    extra?: { groupId?: number; kept?: Tab[] }
  ): Resolution => {
    const held = command === 'suspend' ? tabs.filter((t) => keptByRule(deps.sites, t)) : [];
    const inCall = tabs.filter((t) => !held.includes(t) && isLikelyCall(protect?.(t)));
    const acted = tabs.filter((t) => !held.includes(t) && !inCall.includes(t));
    const why = `${held.length} ${held.length === 1 ? 'kept' : 'are kept'} loaded by a Sites rule`;
    if (acted.length === 0) {
      const reasons = [
        ...(held.length > 0 ? [why] : []),
        ...(inCall.length > 0 ? [`${inCall.length} may be in a call`] : []),
      ];
      const reason = reasons.length > 0 ? `: ${reasons.join(', ')}` : '';
      return none(`No tabs to ${verb.toLowerCase()}${where}${reason}.`);
    }
    let summary = `${verb} ${tabsText(acted.length)}${where}`;
    let items = acted.map((t) => itemOf(t, windowId));
    if (extra?.kept) {
      const more = withKept(
        summary,
        specific.exclude,
        extra.kept.map((t) => itemOf(t, windowId))
      );
      summary = more.summary;
      items = [...items, ...more.kept];
    }
    if (held.length > 0) {
      summary = `${summary}. Keeps ${held.length} loaded by a Sites rule`;
      items = [...items, ...held.map((t) => ({ ...itemOf(t, windowId), kept: true }))];
    }
    if (inCall.length > 0) {
      summary = `${summary}. Keeps ${inCall.length} that may be in a call`;
      items = [...items, ...inCall.map((t) => ({ ...itemOf(t, windowId), kept: true }))];
    }
    const state = [
      stateOf(acted),
      extra?.groupId ?? null,
      stateOf(extra?.kept ?? []),
      stateOf(held),
      stateOf(inCall),
    ];
    const ids = tabs.map((t) => t.id);
    if (command === 'suspend') {
      // The held ones go along, to be skipped and counted in what is reported.
      const heldIds = new Set(held.map((t) => t.id));
      return one(specific, summary, items, { kind: 'suspend', tabIds: ids, heldIds }, state);
    }
    if (command === 'stash') {
      const skipPinned = specific.target !== 'this-tab';
      return one(specific, summary, items, { kind: 'stash', tabs, skipPinned }, state);
    }
    const now = deps.now();
    const at = (w: Exclude<When, ''>) =>
      // The time a preview fixed stays the time, whatever the clock has done since.
      specific.at ?? snoozePresets(now).find((p) => p.id === w)?.at;
    const found = SNOOZE_WHENS.filter((w) => !specific.when || w === specific.when).flatMap((w) => {
      const wakeAt = at(w);
      if (wakeAt === undefined || wakeAt <= now || !validWakeAt(wakeAt, now)) return [];
      const run: Execution = {
        kind: 'snooze',
        wakeAt,
        ...(extra?.groupId === undefined ? { tabIds: ids } : { groupId: extra.groupId }),
      };
      return one(
        { ...specific, when: w, at: wakeAt },
        `${summary} until ${WHEN_LABEL[w]} (${fullTime(wakeAt)})`,
        items,
        run,
        state
      ).found;
    });
    return found.length > 0 ? { found, note: '' } : none('That time has passed for today.');
  };

  if (target === 'this-tab') {
    if (!host || !usable(deps, host) || !isHttpUrl(tabUrl(host))) {
      return none(`This tab cannot be ${verb.toLowerCase()}ed.`);
    }
    if (command === 'suspend') {
      return one(
        choice,
        'Suspend this tab',
        [itemOf(host)],
        { kind: 'command', id: 'suspend-tab' },
        stateOf([host])
      );
    }
    if (inShared(host)) return none('This tab is in a shared group.');
    return build(choice, [host], '');
  }
  if (target === 'this-group') {
    const id = host && usable(deps, host) ? groupOf(host) : undefined;
    if (!host || id === undefined) return none('This tab is not in a tab group.');
    const group = await deps.api.tabGroups.get(id).catch(() => undefined);
    if (!group || (group.shared === true && command !== 'suspend')) {
      return none('That group cannot be changed.');
    }
    const tabs = (await deps.api.tabs.query({ windowId: host.windowId, groupId: id })).filter(fits);
    const where = ` in the group "${groupName(group.title)}"`;
    if (command === 'stash') {
      // The palette's own command, so the group can be restored as a group.
      return tabs.length === 0
        ? none(`No tabs to stash${where}.`)
        : one(
            choice,
            `Stash ${tabsText(tabs.length)}${where}`,
            tabs.map((t) => itemOf(t)),
            { kind: 'command', id: 'stash-group' },
            [id, stateOf(tabs)]
          );
    }
    return build(choice, tabs, where, command === 'snooze' ? { groupId: id } : undefined);
  }

  const everywhere = choice.allWindows;
  const all = await deps.api.tabs.query(everywhere ? {} : { windowId });
  // Each branch below leaves pinned tabs out.
  const scope = all.filter(fits);
  const inWindows = everywhere ? ' in all windows' : ' in this window';
  if (choice.match) {
    const ids = await matched(deps, place, choice);
    const tabs = scope.filter((t) => !t.pinned && ids.has(t.id));
    if (tabs.length === 0) return none(NOTHING_MATCHES);
    return build(choice, tabs, `${describeMatch(choice.match)}${inWindows}`);
  }
  if (choice.exclude) {
    const except = await keeper(deps, choice.exclude);
    if ('missing' in except) return unknownName(except.missing as string);
    return build(
      choice,
      scope.filter((t) => !t.pinned && !except.keeps(t)),
      inWindows,
      { kept: all.filter((t) => usable(deps, t) && except.keeps(t)) }
    );
  }
  if (target === 'window' || target === 'others') {
    const tabs = scope.filter(
      (t) =>
        !t.pinned && (target === 'window' || (t.id !== host?.id && !place.protectedIds.has(t.id)))
    );
    return build(choice, tabs, inWindows);
  }
  const named = await namedTabs(
    deps,
    choice,
    scope.filter((t) => !t.pinned)
  );
  const found: Resolved[] = [];
  const wholly: Array<{ site: string; tabs: Tab[] }> = [];
  let why = '';
  for (const n of named) {
    const label = target === 'tag' ? ` tagged ${showTerm(n.value)}` : ` from ${n.value}`;
    const built = build({ ...choice, value: n.value }, n.tabs, `${label}${inWindows}`);
    found.push(...built.found);
    why ||= built.note;
    // Nothing built from tabs that were there: a Sites rule keeps every one of them.
    if (command === 'suspend' && built.found.length === 0) {
      wholly.push({ site: n.value, tabs: n.tabs });
    }
  }
  // Said on the others' previews, and left out of their state: each re-reads only its own site.
  for (const other of wholly) {
    for (const f of found) {
      f.summary += `. Keeps ${other.tabs.length} on ${other.site} loaded by a Sites rule`;
      f.items = [...f.items, ...other.tabs.map((t) => ({ ...itemOf(t, windowId), kept: true }))];
    }
  }
  return found.length > 0
    ? { found, note: '' }
    : none(
        why ||
          `No tabs to ${verb.toLowerCase()} ${target === 'tag' ? 'tagged' : 'from'} "${choice.value}"${inWindows}.`
      );
}

async function resolveClose(
  deps: ResolveDeps,
  place: RequestPlace,
  choice: Choice
): Promise<Resolution> {
  const { host, windowId } = place;
  if (windowId === undefined) return none('No window to act on.');
  const preview = async (action: CloseAction, around: Tab, among?: ReadonlySet<number>) => {
    const plan = await planNow(deps.bulk, {
      action,
      host: around,
      protectedIds: place.protectedIds,
      ...(among ? { only: among } : {}),
    });
    return plan.candidates.filter((t) => usable(deps, t) && isRecoverableUrl(tabUrl(t)));
  };
  const close = (
    specific: Choice,
    action: CloseAction,
    around: Tab,
    tabs: Tab[],
    where: string
  ): Resolution => {
    if (tabs.length === 0) return none(`No tabs to close${where}.`);
    const only = new Set(tabs.map((t) => t.id));
    return one(
      specific,
      `Close ${tabsText(tabs.length)}${where}`,
      tabs.map((t) => itemOf(t, windowId)),
      { kind: 'close', action, host: around, only },
      [around.id, stateOf(tabs)]
    );
  };
  if (choice.target === 'others' || choice.target === 'right') {
    if (!host || host.incognito === true || host.windowId !== windowId) {
      return none('No tab to close around.');
    }
    const action = choice.target === 'others' ? 'close-others' : 'close-right';
    // From the full tab "this one" is the last web tab, not the tab being looked at: name it.
    const around = place.protectedIds.has(host.id) ? 'this one' : `"${host.title || tabUrl(host)}"`;
    const where =
      choice.target === 'others' ? ` other than ${around}` : ` to the right of ${around}`;
    return close(choice, action, host, await preview(action, host), where);
  }
  if (choice.match) return closeMatched(deps, place, choice, preview, close);
  if (choice.exclude) return closeExcept(deps, place, choice, preview);
  const action = choice.allWindows ? 'close-site-all' : 'close-site';
  const inWindows = choice.allWindows ? ' in all windows' : ' in this window';
  const all = await deps.api.tabs.query(choice.allWindows ? {} : { windowId });
  const named = await namedTabs(
    deps,
    choice,
    all.filter((t) => usable(deps, t))
  );
  const found: Resolved[] = [];
  for (const n of named) {
    const around = n.tabs[0] as Tab;
    const tabs = await preview(action, around, new Set(n.tabs.map((t) => t.id)));
    const specific = { ...choice, value: n.value };
    found.push(...close(specific, action, around, tabs, ` from ${n.value}${inWindows}`).found);
  }
  return found.length > 0
    ? { found, note: '' }
    : none(`No tabs to close from "${choice.value}"${inWindows}.`);
}

const NOTHING_MATCHES =
  'Nothing open matches that, so nothing would happen. Pinned tabs and the page you are on are always left alone.';

/** The tabs the words pick out, in the window asked from unless every window was said. */
async function matched(
  deps: ResolveDeps,
  place: RequestPlace,
  choice: Choice
): Promise<ReadonlySet<number>> {
  if (!choice.match) return new Set();
  const items = await deps.openTabs();
  const ids = matchTabs(items, choice.match, place.host?.id);
  return new Set(
    items.flatMap((t) =>
      t.tabId !== undefined &&
      ids.has(t.tabId) &&
      !place.protectedIds.has(t.tabId) &&
      (choice.allWindows || t.windowId === place.windowId)
        ? [t.tabId]
        : []
    )
  );
}

async function closeMatched(
  deps: ResolveDeps,
  place: RequestPlace,
  choice: Choice,
  preview: (action: CloseAction, around: Tab, among: ReadonlySet<number>) => Promise<Tab[]>,
  close: (c: Choice, a: CloseAction, around: Tab, tabs: Tab[], where: string) => Resolution
): Promise<Resolution> {
  const { windowId } = place;
  const inWindows = choice.allWindows ? ' in all windows' : ' in this window';
  const [around] = await deps.api.tabs.query(choice.allWindows ? {} : { windowId });
  const ids = await matched(deps, place, choice);
  const tabs = around && ids.size > 0 ? await preview('close-listed', around, ids) : [];
  if (!around || !choice.match || tabs.length === 0) return none(NOTHING_MATCHES);
  return close(choice, 'close-listed', around, tabs, `${describeMatch(choice.match)}${inWindows}`);
}

const MARKS: Record<MarkCommand, string> = {
  tag: 'Tag',
  'group-as': 'Group',
  'read-later': 'Read later:',
  mute: 'Mute',
};

/** Tag, group, read later and mute: nothing closes. */
async function resolveMark(
  deps: ResolveDeps,
  place: RequestPlace,
  choice: Choice,
  what: MarkCommand
): Promise<Resolution> {
  const { windowId } = place;
  if (windowId === undefined || !choice.match) return none('No window to act on.');
  const ids = await matched(deps, place, choice);
  const shared = what === 'group-as' ? await sharedGroupIdsOrUnknown(deps.api) : new Set<number>();
  const tabs = (await deps.api.tabs.query(choice.allWindows ? {} : { windowId })).filter((t) => {
    const g = groupOf(t);
    return (
      ids.has(t.id) &&
      usable(deps, t) &&
      isHttpUrl(tabUrl(t)) &&
      (what !== 'mute' || (t.audible === true && t.muted !== true)) &&
      (what !== 'group-as' || g === undefined || (shared !== undefined && !shared.has(g)))
    );
  });
  if (tabs.length === 0) return none(NOTHING_MATCHES);
  const as = choice.value ? ` as “${choice.value}”` : '';
  const inWindows = choice.allWindows ? ' in all windows' : ' in this window';
  return one(
    choice,
    `${MARKS[what]} ${tabsText(tabs.length)}${as}${describeMatch(choice.match)}${inWindows}`,
    tabs.map((t) => itemOf(t, windowId)),
    { kind: 'mark', what, tabs, name: choice.value },
    stateOf(tabs)
  );
}

async function closeExcept(
  deps: ResolveDeps,
  place: RequestPlace,
  choice: Choice,
  preview: (action: CloseAction, around: Tab, among: ReadonlySet<number>) => Promise<Tab[]>
): Promise<Resolution> {
  const { windowId } = place;
  const inWindows = choice.allWindows ? ' in all windows' : ' in this window';
  const except = await keeper(deps, choice.exclude);
  if ('missing' in except) return unknownName(except.missing as string);
  const all = await deps.api.tabs.query(choice.allWindows ? {} : { windowId });
  const around = all[0];
  if (!around) return none('No tabs to close.');
  const among = new Set(all.filter((t) => usable(deps, t) && !except.keeps(t)).map((t) => t.id));
  const tabs = await preview('close-listed', around, among);
  if (tabs.length === 0) return none(`No tabs to close${inWindows}.`);
  const kept = all.filter((t) => usable(deps, t) && except.keeps(t));
  const { summary, kept: keptItems } = withKept(
    `Close ${tabsText(tabs.length)}${inWindows}`,
    choice.exclude,
    kept.map((t) => itemOf(t, windowId))
  );
  const only = new Set(tabs.map((t) => t.id));
  return one(
    choice,
    summary,
    [...tabs.map((t) => itemOf(t, windowId)), ...keptItems],
    { kind: 'close', action: 'close-listed', host: around, only },
    [stateOf(tabs), stateOf(kept)]
  );
}

async function resolveArrange(
  deps: ResolveDeps,
  place: RequestPlace,
  choice: Choice
): Promise<Resolution> {
  const { host, windowId } = place;
  if (choice.command === 'group') {
    if (windowId === undefined) return none('No window to group.');
    const by = choice.value as 'site' | 'tag' | 'workspace';
    const planned = await planWindowGrouping(deps, windowId, by);
    if (!('plan' in planned)) return none(`No loose tabs to group by ${by}.`);
    const byId = new Map(planned.tabs.map((t) => [t.id, t]));
    const moving = planned.plan.flatMap((g) =>
      g.tabIds.flatMap((id) => {
        const tab = byId.get(id);
        return tab ? [{ tab, group: g.title }] : [];
      })
    );
    return one(
      choice,
      `Group ${tabsText(moving.length)} by ${by} into ${planned.plan.length} ${planned.plan.length === 1 ? 'group' : 'groups'}`,
      moving.map(({ tab, group }) => ({ title: tab.title || tabUrl(tab), detail: `→ ${group}` })),
      { kind: 'command', id: `group-by-${by}` },
      moving.map(({ tab, group }) => [tab.id, tabUrl(tab), group])
    );
  }
  if (!host || host.incognito === true || windowId === undefined) {
    return none('No tab to act on.');
  }
  const inWindow = await deps.api.tabs.query({ windowId });
  const shared = await sharedGroupIdsOrUnknown(deps.api, windowId);
  if (shared === undefined) return none('Could not read the tab groups.');
  if (choice.command === 'sort') {
    // A sort moves every loose tab of the window; it cannot go around private ones.
    if (inWindow.some((t) => !usable(deps, t))) {
      return none('This window has private-site tabs. Use "Sort tabs by site" to sort it.');
    }
    if (planSort(inWindow, shared).length === 0) return none('Already sorted by site.');
    const tabs = inWindow.filter((t) => {
      const g = groupOf(t);
      return !t.pinned && (g === undefined || !shared.has(g));
    });
    return one(
      choice,
      `Sort ${tabsText(tabs.length)} in this window by site`,
      tabs.map((t) => itemOf(t)),
      { kind: 'command', id: 'sort-by-site' },
      stateOf(inWindow)
    );
  }
  const named = await namedTabs(
    deps,
    choice,
    inWindow.filter((t) => usable(deps, t))
  );
  const found: Resolved[] = [];
  for (const n of named) {
    const around = n.tabs[0] as Tab;
    const moving = movableTabs(inWindow, shared, siteKey(tabUrl(around)));
    if (moving.length === 0 || moving.length === inWindow.length) continue;
    if (moving.some((t) => !usable(deps, t))) continue;
    const site = siteKey(tabUrl(around));
    found.push(
      ...one(
        { ...choice, value: site },
        `Move ${tabsText(moving.length)} from ${site} to a new window`,
        moving.map((t) => itemOf(t)),
        { kind: 'move', host: around },
        stateOf(moving)
      ).found
    );
  }
  return found.length > 0
    ? { found, note: '' }
    : none(`No tabs from "${choice.value}" to move out of this window.`);
}

async function resolveSaved(deps: ResolveDeps, choice: Choice): Promise<Resolution> {
  const asked = fold(choice.value);
  if (choice.command === 'open-workspace') {
    const all = await listWorkspaces(deps.db);
    const byId = all.filter((w) => w.id === choice.value);
    const named = byId.length > 0 ? byId : all.filter((w) => fold(w.name) === asked);
    if (named.length === 0) return none(`No workspace called "${choice.value}".`);
    const pages = await collectPages(deps.api, deps.db, deps.sites);
    const found = named.flatMap((w) => {
      const matched = matchWorkspace(w, pages).matched;
      return one(
        { ...choice, value: w.id },
        `Open workspace @${w.name} (${pagesText(matched.length)})`,
        matched.map((p) => ({ title: p.title || p.url, detail: hostName(p.url) })),
        { kind: 'workspace', id: w.id },
        matched.map((p) => [p.key, p.tab?.id ?? null])
      ).found;
    });
    return { found, note: '' };
  }
  const groups = (await deps.db.stashedGroups.toArray())
    .filter((g) => g.shelf === undefined)
    .sort((a, b) => b.stashedAt - a.stashedAt);
  const byId = groups.filter((g) => g.id === choice.value);
  const exact = groups.filter((g) => fold(groupName(g.title)) === asked);
  const partial = groups.filter((g) => fold(groupName(g.title)).includes(asked));
  const named = [byId, exact, partial].find((l) => l.length > 0) ?? [];
  const found: Resolved[] = [];
  for (const g of named.slice(0, 3)) {
    // A restore opens every page, private ones included: those are counted, not named.
    const stored = (await deps.db.pages.bulkGet([...new Set(g.pageKeys)])).flatMap((p) =>
      p && isHttpUrl(p.url) ? [p] : []
    );
    const pages = stored.filter((p) => !deps.sites.isPrivateUrl(p.url));
    const hidden = stored.length - pages.length;
    if (stored.length === 0) continue;
    found.push(
      ...one(
        { ...choice, value: g.id },
        `Restore stashed group "${groupName(g.title)}" (${andPrivate(pagesText(pages.length), pages.length, hidden)})`,
        pages.map((p) => ({ title: p.title || p.url, detail: hostName(p.url) })),
        { kind: 'command', id: restoreGroupCommandId(g.id) },
        [pages.map((p) => p.key), hidden]
      ).found
    );
  }
  return found.length > 0 ? { found, note: '' } : none(`No stashed group like "${choice.value}".`);
}

const PAGE_COMMANDS = {
  tagged: ['open-tagged-tab', 'Open the Tagged tab'],
  shelf: ['open-shelf', 'Open Shelf'],
  performance: ['open-performance', 'Open Performance'],
  snapshots: ['open-snapshots', 'Open snapshots'],
  workspaces: ['open-workspaces', 'Open Workspaces'],
} as const satisfies Record<string, readonly [PaletteCommandId, string]>;

async function resolveChoiceNow(
  deps: ResolveDeps,
  place: RequestPlace,
  choice: Choice
): Promise<Resolution> {
  const simple = (id: PaletteCommandId, summary: string) =>
    one(choice, summary, [], { kind: 'command', id }, place.host?.id ?? null);
  switch (choice.command) {
    case 'tag':
    case 'group-as':
    case 'read-later':
    case 'mute':
      return resolveMark(deps, place, choice, choice.command);
    case 'suspend':
    case 'stash':
    case 'snooze':
      return resolveTabAction(deps, place, choice);
    case 'close':
      return resolveClose(deps, place, choice);
    case 'group':
    case 'sort':
    case 'move-site-window':
      return resolveArrange(deps, place, choice);
    case 'open-workspace':
    case 'restore-group':
      return resolveSaved(deps, choice);
    case 'tidy':
      return simple('tidy-tabs', 'Open Tidy: it previews groups and moves nothing yet');
    case 'previous-tab':
      return simple('previous-tab', 'Switch to the previous tab');
    case 'snapshot':
      return simple('snapshot-now', 'Save a snapshot of the open tabs');
    case 'open': {
      const [id, summary] = PAGE_COMMANDS[choice.value as keyof typeof PAGE_COMMANDS];
      return simple(id, summary);
    }
    case 'undo-close': {
      const record = await readUndo(deps.db);
      if (!record || (await staleness(deps.api, record, deps.now()))) {
        return none('There is no bulk close to undo.');
      }
      const open = await openKeys(deps.api);
      const wanted = record.tabs.filter((t) => !open.has(normalisedKey(t.url)));
      if (wanted.length === 0) return none('Those tabs are already open again.');
      const tabs = wanted.filter((t) => !deps.sites.isPrivateUrl(t.url));
      const what = andPrivate(tabsText(tabs.length), tabs.length, wanted.length - tabs.length);
      return one(
        choice,
        `Undo the last bulk close (${what})`,
        tabs.map((t) => ({ title: t.title || t.url, detail: hostName(t.url) })),
        { kind: 'command', id: 'undo-bulk-close' },
        [record.id, wanted.map((t) => t.url)]
      );
    }
  }
}

export async function resolveChoice(
  deps: ResolveDeps,
  place: RequestPlace,
  choice: Choice
): Promise<Resolution> {
  await deps.sites.ready();
  return resolveChoiceNow(deps, place, choice);
}
