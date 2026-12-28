/** Snooze until something happens (`tags-bqyu`): what can be waited for, and how it is said. */
import type { SnoozeUntil, TaggedDb } from '../domain/db';
import { lookupRef } from '../domain/github/ref';
import type { GithubService } from '../domain/github/service';
import { readGithubView } from '../domain/github/view';
import type { SiteLookup } from '../domain/sites/registry';
import type { SnoozeResult } from '../domain/snooze';
import { spaceNames, tabsOnSite, untilText } from '../domain/snooze/until';
import { siteOf } from '../domain/tags/site';
import { isHttpUrl, normalisedKey } from '../domain/url-key';
import { workOptions } from '../domain/work/options';
import { listWorkspaces } from '../domain/workspaces/store';
import { readActiveWorkspace } from '../domain/workspaces/switch';
import type { ChromeApi } from '../platform/chrome-api';

/** As the page names it. The worker looks up the rest. */
export type UntilArg =
  | { kind: 'pr'; key: string }
  | { kind: 'workspace'; id: string }
  | { kind: 'site'; site: string };
export interface WaitChoice {
  label: string;
  detail: string;
  until: UntilArg;
}
export interface UntilMessages {
  'snooze.waits': {
    args: { tabIds: number[] };
    /** `github`: connected, so that a pull request could be offered. */
    result: { choices: WaitChoice[]; github: boolean };
  };
}
export interface UntilDeps {
  api: ChromeApi;
  db: TaggedDb;
  sites: Pick<SiteLookup, 'ready'>;
  isPrivate: (url: string) => boolean;
  github?: GithubService;
}

const MAX_PRS = 3;
const MAX_SPACES = 3;
const text = (v: unknown, max = 300): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max;

/** What a message asked to wait for. Nothing: not something Tagged can wait for. */
export async function parseUntil(db: TaggedDb, raw: unknown): Promise<SnoozeUntil | undefined> {
  const { kind, key, id, site } = (raw ?? {}) as Record<string, unknown>;
  if (kind === 'workspace' && text(id)) return { kind, id };
  if (kind === 'site' && text(site) && siteOf(`https://${site}/`) === site) return { kind, site };
  if (kind !== 'pr' || !text(key)) return undefined;
  const item = await db.githubItems.get(key);
  return item && { kind, key, url: item.url, number: item.number };
}

/** "Snoozed “X” until you switch to Lisbon trip". */
export async function saidUntil(
  db: TaggedDb,
  until: SnoozeUntil,
  r: Extract<SnoozeResult, { status: 'snoozed' }>
): Promise<string> {
  const what = untilText(until, await spaceNames(db));
  const title = r.tabs === 1 ? (await db.snoozes.get(r.id))?.items[0]?.title : undefined;
  return `Snoozed ${title ? `“${title}”` : `${r.tabs} tabs`} until ${what ?? 'its limit'}`;
}

export function createUntilHandlers<D extends UntilDeps>(bad: () => Error) {
  return {
    async 'snooze.waits'(raw: unknown, deps: D): Promise<UntilMessages['snooze.waits']['result']> {
      const { tabIds } = (raw ?? {}) as { tabIds?: unknown };
      if (!Array.isArray(tabIds) || tabIds.length > 200 || !tabIds.every(Number.isInteger)) {
        throw bad();
      }
      const { api, db, isPrivate } = deps;
      await deps.sites.ready();
      const tabs = (await api.tabs.query({})).flatMap((t) => {
        const url = t.url || t.pendingUrl;
        return !t.incognito && isHttpUrl(url) && !isPrivate(url) ? [{ ...t, url }] : [];
      });
      const chosen = new Set(tabIds as number[]);
      const targets = tabs.filter((t) => chosen.has(t.id));
      const others = tabs.filter((t) => !chosen.has(t.id));
      const choices: WaitChoice[] = [];

      const work = await workOptions(api);
      const view =
        work && work.providers?.github !== false ? await readGithubView(deps) : undefined;
      if (view && work) {
        const keys = new Set(
          [...targets, ...others].flatMap((t) => lookupRef(t.url, work, isPrivate)?.key ?? [])
        );
        const open = [...keys].flatMap((k) => {
          const item = view.items.get(k);
          return item?.kind === 'pr' && (item.state === 'open' || item.state === 'draft')
            ? [item]
            : [];
        });
        for (const { key, number } of open.slice(0, MAX_PRS)) {
          choices.push({
            label: `Pull request ${number} is merged or closed`,
            detail: 'Checked every 30 minutes',
            until: { kind: 'pr', key },
          });
        }
      }

      const active = await readActiveWorkspace(api);
      const away = (await listWorkspaces(db)).filter((w) => w.id !== active?.id);
      for (const { id, name } of away.slice(0, MAX_SPACES)) {
        choices.push({
          label: `I switch to ${name}`,
          detail: 'Comes back with that workspace',
          until: { kind: 'workspace', id },
        });
      }

      const site = targets[0] && siteOf(targets[0].url);
      if (site) {
        const mine = new Set(targets.map((t) => normalisedKey(t.url)));
        const more =
          tabsOnSite(others, site).length > 0 ||
          (await db.pages
            .filter((p) => siteOf(p.url) === site && !mine.has(p.key) && !isPrivate(p.url))
            .first()) !== undefined;
        if (more) {
          choices.push({
            label: `I open ${site} again`,
            detail: 'Comes back beside it',
            until: { kind: 'site', site },
          });
        }
      }
      return { choices, github: view !== undefined };
    },
  };
}
