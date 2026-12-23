/**
 * On-device help: the connection settings, tag suggestions and summaries. Every page handed to a
 * model passes `publicPage` and the private and incognito guards here. Nothing in this file acts
 * on a model's answer: it returns it to the person.
 */
import type { ChromeApi } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import { sha256Hex } from '../search/download';
import { MODEL_ID } from '../search/model';
import type { MeaningService } from '../search/service';
import { bumpRevision, readGeneration } from '../search/store';
import { nearest } from '../search/text';
import type { SiteLookup } from '../sites/registry';
import { normaliseTagName, tagKey } from '../tags/names';
import { isHttpUrl, normalisedKey } from '../url-key';
import { type BuiltinGlobals, createBuiltinAi } from './builtin';
import { type AiProblem, createLocalClient, type FetchLike, type LocalDeps } from './local';
import { publicPage } from './privacy';
import { type AiSource, firstAnswer, providers } from './provider';
import { type AiServer, type AiSettingsPatch, readAiSettings, writeAiSettings } from './settings';
import { MAX_TAG_SUGGESTIONS, tagTask } from './tasks';

export interface AiStatus {
  server: AiServer;
  url: string;
  model: string;
  /** The key itself is never sent back. */
  hasKey: boolean;
  /** The host permission for `url` is held. */
  granted: boolean;
  builtin: { prompt: boolean; summary: boolean };
}

export interface TagSuggestions {
  tags: string[];
  source?: AiSource | 'similar';
  model?: string;
  problem?: AiProblem;
}

export interface SummaryState {
  /** False hides the feature: no saved text, a private page, or nothing that can summarise. */
  available: boolean;
  text?: string;
  source?: AiSource;
  model?: string;
  /** There is a summary, but of text this page no longer has. */
  stale?: boolean;
  problem?: AiProblem;
}

export interface AiDeps {
  api: ChromeApi;
  db: TaggedDb;
  sites: Pick<SiteLookup, 'ready' | 'isPrivateUrl'>;
  now: () => number;
  fetch: FetchLike;
  builtin?: BuiltinGlobals;
  meaning?: Pick<MeaningService, 'vectors'>;
  timeouts?: Pick<LocalDeps, 'listTimeoutMs' | 'chatTimeoutMs'>;
}

export type AiService = ReturnType<typeof createAiService>;

const MIN_NEIGHBOUR = 0.3;
const NEIGHBOURS = 8;
const VOCABULARY = 40;
const MAX_CANCELLED = 200;

const contentHash = (text: string) => sha256Hex(new TextEncoder().encode(text));

const madeBy = ({ source, model }: { source?: AiSource; model?: string }) => ({
  ...(source ? { source } : {}),
  ...(model ? { model } : {}),
});

export function createAiService(deps: AiDeps) {
  const { api, db } = deps;
  const local = createLocalClient({ api, fetch: deps.fetch, now: deps.now, ...deps.timeouts });
  const builtin = createBuiltinAi(deps.builtin ?? {});
  const chain = (need: 'prompt' | 'summary') => providers({ api, local, builtin }, need);
  const running = new Map<string, AbortController>();
  /** Ids already cancelled: a Cancel can overtake the request it is for. */
  const cancelled = new Set<string>();

  async function cancellable<T>(
    id: string | undefined,
    work: (signal: AbortSignal) => Promise<T>
  ): Promise<T> {
    const abort = new AbortController();
    if (id && cancelled.has(id)) abort.abort();
    if (id) running.set(id, abort);
    try {
      return await work(abort.signal);
    } finally {
      if (id && running.get(id) === abort) running.delete(id);
    }
  }

  /** Never a private site's page, and never one that is open in a private window. */
  async function allowed(url: string): Promise<boolean> {
    await deps.sites.ready();
    if (!isHttpUrl(url) || deps.sites.isPrivateUrl(url)) return false;
    const key = normalisedKey(url);
    const tabs = await api.tabs.query({ includePrivate: true });
    return !tabs.some(
      (t) =>
        t.incognito === true && [t.url, t.pendingUrl].some((u) => u && normalisedKey(u) === key)
    );
  }

  /** Tag names on saved pages that are not private, most used first. */
  async function vocabulary(max = VOCABULARY): Promise<string[]> {
    const [tags, pages] = await Promise.all([db.tags.toArray(), db.pages.toArray()]);
    const count = new Map<string, number>();
    for (const page of pages) {
      if (deps.sites.isPrivateUrl(page.url)) continue;
      for (const id of page.tagIds) count.set(id, (count.get(id) ?? 0) + 1);
    }
    return tags
      .filter((t) => count.has(t.id))
      .sort((a, b) => (count.get(b.id) ?? 0) - (count.get(a.id) ?? 0) || (a.key < b.key ? -1 : 1))
      .slice(0, max)
      .map((t) => t.name);
  }

  /** Tags of the saved pages nearest in meaning. */
  async function neighbourTags(key: string, title: string, url: string): Promise<string[]> {
    const own = await db.embeddings.get(key);
    const vector =
      own?.vector ?? (await deps.meaning?.vectors([{ title, url, tagNames: [] }]))?.[0];
    if (!vector) return [];
    const rows = await db.embeddings.filter((r) => r.model === MODEL_ID && r.key !== key).toArray();
    const near = nearest(vector, rows, MIN_NEIGHBOUR).slice(0, NEIGHBOURS);
    const pages = await db.pages.bulkGet(near.map((n) => n.key));
    const scores = new Map<string, number>();
    pages.forEach((page, i) => {
      if (!page || deps.sites.isPrivateUrl(page.url)) return;
      for (const id of page.tagIds) scores.set(id, (scores.get(id) ?? 0) + (near[i]?.score ?? 0));
    });
    const ids = [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    return (await db.tags.bulkGet(ids)).flatMap((t) => (t ? [t.name] : []));
  }

  async function ownKeys(key: string): Promise<Set<string>> {
    const page = await db.pages.get(key);
    const tags = await db.tags.bulkGet(page?.tagIds ?? []);
    return new Set(tags.flatMap((t) => (t ? [tagKey(t.name)] : [])));
  }

  function fresh(names: readonly string[], own: ReadonlySet<string>): string[] {
    const seen = new Set(own);
    const out: string[] = [];
    for (const raw of names) {
      const name = normaliseTagName(raw);
      if (!name || seen.has(tagKey(name))) continue;
      seen.add(tagKey(name));
      out.push(name);
    }
    return out.slice(0, MAX_TAG_SUGGESTIONS);
  }

  /** The saved page's captured text, or undefined when it may not be summarised. */
  async function source(url: string) {
    if (!(await allowed(url))) return undefined;
    const key = normalisedKey(url);
    const [page, excerpt] = await Promise.all([db.pages.get(key), db.excerpts.get(key)]);
    if (!page || !excerpt || deps.sites.isPrivateUrl(page.url)) return undefined;
    const shown = publicPage(page.title, page.url);
    return shown ? { key, page: shown, text: excerpt.text } : undefined;
  }

  return {
    local,
    chain,
    cancellable,
    vocabulary,

    cancel(id: string): void {
      cancelled.add(id);
      if (cancelled.size > MAX_CANCELLED)
        cancelled.delete(cancelled.values().next().value as string);
      running.get(id)?.abort();
    },

    async status(): Promise<AiStatus> {
      const config = await readAiSettings(api);
      const [granted, prompt, summary] = await Promise.all([
        config.server === 'off'
          ? false
          : api.permissions.contains({ origins: [`http://${new URL(config.url).hostname}/*`] }),
        builtin.canPrompt(),
        builtin.canSummarise(),
      ]);
      const { server, url, model, apiKey } = config;
      return { server, url, model, hasKey: !!apiKey, granted, builtin: { prompt, summary } };
    },

    async set(patch: AiSettingsPatch): Promise<void> {
      await writeAiSettings(api, patch);
    },

    async models(): Promise<{ models: string[]; hidden: number; problem?: AiProblem }> {
      try {
        return await local.listModels(await readAiSettings(api));
      } catch (e) {
        return { models: [], hidden: 0, problem: (e as { code?: AiProblem }).code ?? 'bad-reply' };
      }
    },

    /** `similar` needs no model server; `model` asks one. */
    async suggestTags(
      url: string,
      title: string,
      kind: 'similar' | 'model',
      requestId?: string
    ): Promise<TagSuggestions> {
      if (!(await allowed(url))) return { tags: [] };
      const page = publicPage(title, url);
      if (!page) return { tags: [] };
      const key = normalisedKey(url);
      const own = await ownKeys(key);
      if (kind === 'similar') {
        const tags = fresh(await neighbourTags(key, page.title, page.url), own);
        return { tags, source: 'similar' };
      }
      const list = await chain('prompt');
      if (list.length === 0) return { tags: [] };
      const task = tagTask(page, await vocabulary());
      const answer = await cancellable(requestId, (signal) =>
        firstAnswer(list, (p) => p.complete(task, signal), signal)
      );
      return {
        tags: fresh(answer.value ?? [], own),
        ...madeBy(answer),
        ...(answer.problem ? { problem: answer.problem } : {}),
      };
    },

    async summary(url: string): Promise<SummaryState> {
      const found = await source(url);
      if (!found) return { available: false };
      const stored = await db.summaries.get(found.key);
      if (stored && stored.hash === (await contentHash(found.text))) {
        return { available: true, text: stored.text, ...madeBy(stored) };
      }
      const available = (await chain('summary')).length > 0;
      return { available, ...(stored && available ? { stale: true } : {}) };
    },

    /** Only ever from a click. */
    async summarise(url: string, requestId?: string): Promise<SummaryState> {
      const found = await source(url);
      if (!found) return { available: false };
      const generation = await readGeneration(db);
      const list = await chain('summary');
      const answer = await cancellable(requestId, (signal) =>
        firstAnswer(list, (p) => p.summarise(found.page, found.text, signal), signal)
      );
      const problem = answer.problem ? { problem: answer.problem } : {};
      const text = answer.value;
      if (text === undefined) return { available: list.length > 0, ...problem };
      const made = madeBy(answer);
      const hash = await contentHash(found.text);
      // The page may have been deleted or made private, or its text dropped, meanwhile.
      await db.transaction('rw', db.meta, db.pages, db.excerpts, db.summaries, async () => {
        if ((await readGeneration(db)) !== generation) return;
        if (deps.sites.isPrivateUrl(url)) return;
        if (!(await db.pages.get(found.key)) || !(await db.excerpts.get(found.key))) return;
        await db.summaries.put({ key: found.key, text, hash, ...made, createdAt: deps.now() });
      });
      bumpRevision(db);
      return { available: true, text, ...made, ...problem };
    },
  };
}
