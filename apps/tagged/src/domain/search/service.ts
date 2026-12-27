/**
 * Meaning search in the worker: the settings, the model's life, the backfill alarms and the vector
 * side of a query. The model itself lives behind `ModelHost` (the offscreen page, or a fake).
 */
import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { releaseAllSites } from '../calm/access';
import type { TaggedDb } from '../db';
import { readPerformanceSettings } from '../settings';
import { type BackfillDeps, backfill, indexable } from './backfill';
import { ALL_SITES } from './capture';
import { MODEL_ID, type ModelStatus } from './model';
import {
  ABSENT,
  MEANING_KEY,
  type MeaningSettings,
  MODEL_STATUS_KEY,
  readMeaningSettings,
  readModelStatus,
  writeMeaningSettings,
  writeModelStatus,
} from './settings';
import {
  bumpGeneration,
  clearDerived,
  deleteAllText,
  givenUp,
  purgePrivateDerived,
  readFailures,
  revision,
} from './store';
import { type EmbedSource, embedText, nearest, type Scored } from './text';

export const BACKFILL_ALARM = 'tagged.meaning.backfill';
export const BACKFILL_NEXT_ALARM = 'tagged.meaning.backfill-next';
export const IDLE_ALARM = 'tagged.meaning.idle';
/** Below this cosine a match is noise: the real model's title-only hits start near 0.2 (check:model). */
export const MIN_SCORE = 0.18;
const QUERY_TIMEOUT_MS = 4000;
const BATCH_TIMEOUT_MS = 30_000;

export interface ModelHost {
  /** Starts (or joins) a download. Progress and the end arrive through `onModelStatus`. */
  download(): Promise<void>;
  cancel(): Promise<void>;
  remove(): Promise<void>;
  isDownloading(): Promise<boolean>;
  embed(texts: string[]): Promise<Float32Array[]>;
  /** Frees the model's memory (closes the offscreen document if nobody else needs it). */
  release(): Promise<void>;
}

export interface MeaningStatus extends MeaningSettings {
  allSitesGranted: boolean;
  model: ModelStatus;
  indexed: number;
  pages: number;
  /** Pages with captured text, whether the feature is on or not. */
  excerpts: number;
  /** Indexing waits while low power is on. */
  paused: boolean;
  /** Page lightening is on here, and it uses the all-sites grant too. */
  lightening: boolean;
}

export interface MeaningDeps {
  api: ChromeApi;
  db: TaggedDb;
  host: ModelHost;
  locks: LockManager;
  sites: {
    ready(): Promise<void>;
    isPrivateUrl(url: string): boolean;
    onChange(listener: () => void): () => void;
  };
  isLowPower: () => boolean;
  describe?: (url: string) => Promise<string>;
  now: () => number;
}

export type MeaningService = ReturnType<typeof createMeaningService>;

export function createMeaningService(deps: MeaningDeps) {
  const { api, db, host } = deps;
  const isPrivate = (url: string) => deps.sites.isPrivateUrl(url);
  let cache: { revision: number; rows: { key: string; vector: Float32Array }[] } | undefined;
  let purging: Promise<void> = Promise.resolve();

  const work: BackfillDeps = {
    db,
    embed: (texts) => host.embed(texts),
    isPrivate,
    isLowPower: deps.isLowPower,
    isOn: async () => (await readMeaningSettings(api)).enabled,
    describe: deps.describe,
    now: deps.now,
  };

  async function active(): Promise<boolean> {
    return (
      (await readMeaningSettings(api)).enabled && (await readModelStatus(api)).state === 'ready'
    );
  }

  const keepAwhile = () => api.alarms.create(IDLE_ALARM, { delayInMinutes: 5 });

  /** The model's files are gone or damaged: say so, and wait to be asked for another download. */
  async function needsDownload(e: unknown): Promise<void> {
    if (!/model file/.test(String(e))) return;
    if ((await readModelStatus(api)).state !== 'ready') return;
    await writeModelStatus(api, { ...ABSENT, error: 'Needs download' });
  }

  async function fail(e: unknown): Promise<void> {
    const error = e instanceof Error ? e.message : String(e);
    await writeModelStatus(api, { ...ABSENT, state: 'failed', error });
  }

  async function runBackfill(): Promise<void> {
    await deps.locks.request('tagged.meaning', async () => {
      await deps.sites.ready();
      if (!(await active())) return;
      try {
        const { left, embedded, error } = await backfill(work);
        // Turned off while it ran: arm nothing, and let go of a model an embed brought back.
        if (!(await work.isOn())) return await host.release();
        if (embedded > 0) await keepAwhile();
        if (error) throw error;
        if (left > 0 && !deps.isLowPower()) {
          await api.alarms.create(BACKFILL_NEXT_ALARM, { delayInMinutes: 0.5 });
        }
      } catch (e) {
        console.error('[tagged] meaning backfill failed', e);
        await needsDownload(e);
      }
    });
  }

  async function schedule(): Promise<void> {
    if (!(await api.alarms.get(BACKFILL_ALARM))) {
      await api.alarms.create(BACKFILL_ALARM, { delayInMinutes: 0.5, periodInMinutes: 5 });
    }
  }

  async function startDownload(): Promise<void> {
    await bumpGeneration(db);
    await api.alarms.clear(IDLE_ALARM);
    await writeModelStatus(api, { ...ABSENT, state: 'downloading' });
    try {
      await host.download();
    } catch (e) {
      await fail(e);
    }
  }

  /** The grant goes when capture stops using it, unless page lightening still does. */
  async function dropAllSites(): Promise<void> {
    try {
      await releaseAllSites({ api, locks: deps.locks });
    } catch (e) {
      console.error('[tagged] could not give back all-sites access', e);
    }
  }

  async function stop(): Promise<void> {
    await Promise.all(
      [BACKFILL_ALARM, BACKFILL_NEXT_ALARM, IDLE_ALARM].map((a) => api.alarms.clear(a))
    );
    await host.release();
  }

  async function reachable(): Promise<number> {
    const [eligible, failures] = await Promise.all([indexable(work), readFailures(db)]);
    return eligible.filter((r) => !givenUp(failures, r.page.key)).length;
  }

  async function status(): Promise<MeaningStatus> {
    const [settings, model, allSitesGranted, indexed, pages, excerpts] = await Promise.all([
      readMeaningSettings(api),
      readModelStatus(api),
      api.permissions.contains({ origins: [ALL_SITES] }),
      db.embeddings.count(),
      db.pages.count(),
      db.excerpts.count(),
    ]);
    const paused = deps.isLowPower();
    const lightening = (await readPerformanceSettings(api)).settings.lowPower.lightenPages;
    // While on, only what can be indexed counts (no private or ghost pages), so it can finish.
    const total = settings.enabled ? await reachable() : pages;
    return {
      ...settings,
      model,
      allSitesGranted,
      lightening,
      indexed,
      pages: total,
      excerpts,
      paused,
    };
  }

  async function wipe(): Promise<void> {
    await writeMeaningSettings(api, { enabled: false, indexAll: false });
    await clearDerived(db);
    cache = undefined;
    await host.remove();
    await stop();
    await writeModelStatus(api, ABSENT);
    await dropAllSites();
  }

  return {
    status,
    /** On, with a model to ask. Nothing is ranked for meaning otherwise. */
    active,
    runBackfill,

    async set(patch: Partial<MeaningSettings>): Promise<MeaningStatus> {
      const before = await readMeaningSettings(api);
      const next = { ...before, ...patch };
      const turnedOff = before.enabled && !next.enabled;
      if (turnedOff) next.indexAll = false;
      await writeMeaningSettings(api, next);
      if (turnedOff || patch.indexAll === false) await dropAllSites();
      if (next.enabled && !before.enabled) {
        await schedule();
        await startDownload();
      } else if (turnedOff) {
        await bumpGeneration(db);
        if ((await readModelStatus(api)).state === 'downloading') {
          await host.cancel();
          await writeModelStatus(api, ABSENT);
        }
        await stop();
      }
      return status();
    },

    async retry(): Promise<MeaningStatus> {
      if ((await readMeaningSettings(api)).enabled) {
        await schedule();
        await startDownload();
      }
      return status();
    },

    async cancel(): Promise<MeaningStatus> {
      if ((await readModelStatus(api)).state === 'downloading') {
        await host.cancel();
        await writeModelStatus(api, ABSENT);
      }
      return status();
    },

    /** Turns the feature off and deletes the model, the vectors and the captured text. */
    async remove(): Promise<MeaningStatus> {
      await wipe();
      await deleteAllText(db, deps.locks); // the copies kept for Undo
      return status();
    },

    /** Reset (Settings > Data): everything `remove` drops, if the feature was ever used. */
    async reset(): Promise<void> {
      await dropAllSites();
      const stored = await api.storage.local.get([MEANING_KEY, MODEL_STATUS_KEY]);
      if (Object.keys(stored).length === 0) return;
      try {
        await wipe(); // not `remove`: the reset holds its locks, and empties History itself
      } catch (e) {
        console.error('[tagged] could not remove the model', e);
        await stop();
      }
    },

    /** Deletes the captured text, and the vectors made from it (they are rebuilt without it). */
    async deleteText(): Promise<MeaningStatus> {
      await deleteAllText(db, deps.locks);
      cache = undefined;
      return status();
    },

    /** A progress report from the host. Late ones after a cancel or remove are ignored. */
    async onModelStatus(next: ModelStatus): Promise<void> {
      if ((await readModelStatus(api)).state !== 'downloading') return;
      await writeModelStatus(api, next);
      if (next.state === 'ready') {
        await api.alarms.create(BACKFILL_NEXT_ALARM, { delayInMinutes: 0.5 });
        await runBackfill();
      }
    },

    /** Vectors for open tabs (Tidy, tag suggestions). Undefined when off or anything fails. */
    async vectors(items: readonly EmbedSource[]): Promise<Float32Array[] | undefined> {
      try {
        if (!(await active())) return undefined;
        await keepAwhile();
        let timer: ReturnType<typeof setTimeout> | undefined;
        return await Promise.race([
          host.embed(items.map(embedText)),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('embedding timed out')), BATCH_TIMEOUT_MS);
          }),
        ]).finally(() => clearTimeout(timer));
      } catch (e) {
        console.error('[tagged] embedding failed', e);
        return undefined;
      }
    },

    /** Page keys near `query` in meaning, best first. Empty when off, not ready or anything fails. */
    async similar(query: string): Promise<Scored[]> {
      try {
        if (!(await active())) return [];
        await keepAwhile();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const embedding = host.embed([query]);
        // A first load can outlast the wait, and must still be able to report a damaged model.
        embedding.catch(needsDownload);
        // Turned off meanwhile: `release` skipped the busy model, so let go once it is done.
        const letGo = async () => {
          if (!(await readMeaningSettings(api)).enabled) await host.release();
        };
        void embedding.then(letGo, letGo);
        const [vector] = await Promise.race([
          embedding,
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('meaning query timed out')),
              QUERY_TIMEOUT_MS
            );
          }),
        ]).finally(() => clearTimeout(timer));
        if (!vector) return [];
        const at = revision(db);
        if (cache?.revision !== at) {
          const rows = await db.embeddings.filter((r) => r.model === MODEL_ID).toArray();
          cache = { revision: at, rows };
        }
        return nearest(vector, cache.rows, MIN_SCORE);
      } catch (e) {
        console.error('[tagged] meaning search failed', e);
        return [];
      }
    },

    /** Resolves once the purge of the last rule change is done. */
    purged: (): Promise<void> => purging,

    onAlarm(name: string): void {
      if (name === BACKFILL_ALARM || name === BACKFILL_NEXT_ALARM) void runBackfill();
      else if (name === IDLE_ALARM) void host.release();
    },

    /** Subscribes (call synchronously), then repairs what a dead worker or browser left. */
    register(): Promise<void> {
      api.alarms.onAlarm((alarm) => this.onAlarm(alarm.name));
      deps.sites.onChange(() => {
        purging = purgePrivateDerived(db, isPrivate, deps.now(), true).catch((e) =>
          console.error('[tagged] meaning purge failed', e)
        );
      });
      return (async () => {
        await deps.sites.ready();
        await purgePrivateDerived(db, isPrivate, deps.now());
        if (!(await readMeaningSettings(api)).enabled) return;
        await schedule();
        if (
          (await readModelStatus(api)).state === 'downloading' &&
          !(await host.isDownloading().catch(() => false))
        ) {
          await fail('Download interrupted, try again');
        }
      })().catch((e) => console.error('[tagged] meaning startup failed', e));
    },
  };
}
