/**
 * Drives folder tagging and its Undo, one batch per message. It belongs to the page, not to a
 * component: moving to another step or view does not stop it, and a page opened again picks an
 * unfinished run up. Only Stop, a failure or the end stops it. (Each batch is one transaction in
 * the worker, so two pages driving at once is safe.)
 */
import { useEffect, useSyncExternalStore } from 'react';
import type { MessageMap } from '../background/messages';
import type { PaletteTransport } from './runtime-client';

export type FolderJob = NonNullable<MessageMap['folderTags.status']['result']['state']>;
export type FolderRow = MessageMap['folderTags.preview']['result']['folders'][number] & {
  on: boolean;
};
type Choices = MessageMap['folderTags.start']['args']['choices'];
type UndoneCounts = FolderJob['counts'];

export interface FolderRun {
  job: FolderJob | null;
  busy: '' | 'apply' | 'undo';
  /** A start is being planned: there is no progress to show yet. */
  starting: boolean;
  /** Why the last start was refused or a run broke off. */
  problem: string;
  /** The previewed folders, with the person's ticks and names: Back and Next keep them. */
  rows?: FolderRow[];
  /** What the last Undo did. */
  undone?: UndoneCounts;
  /** How many panels are showing this run; with none, the page shows it in one line. */
  watching: number;
}

export interface FolderDriver {
  subscribe(listener: () => void): () => void;
  get(): FolderRun;
  /** Reads where the job is, and carries on if it was left unfinished. */
  resume(): Promise<void>;
  start(choices: Choices): Promise<void>;
  stop(): void;
  /** Takes up a run that was stopped or broke off. */
  proceed(): Promise<void>;
  undo(): Promise<void>;
  setRows(rows: FolderRow[] | undefined): void;
  /** Everything was reset: what this page remembers of a run goes too. */
  forget(): void;
  watch(): () => void;
}

const FAILED = 'That did not finish. What was done stays; you can continue or undo it.';

function createDriver(transport: PaletteTransport): FolderDriver {
  let run: FolderRun = { job: null, busy: '', starting: false, problem: '', watching: 0 };
  const listeners = new Set<() => void>();
  let stopping = false;
  const set = (change: Partial<FolderRun>) => {
    run = { ...run, ...change };
    for (const listener of listeners) listener();
  };

  const reread = () =>
    transport
      .send('folderTags.status', {})
      .then((r) => set({ job: r.state }))
      .catch(() => undefined);

  /** Claims the driver for one piece of work; a second caller while busy does nothing. */
  const during = async (busy: 'apply' | 'undo', work: () => Promise<void>) => {
    if (run.busy) return;
    stopping = false;
    set({ busy, problem: '', undone: undefined });
    try {
      await work();
    } catch {
      set({ problem: FAILED });
      await reread();
    } finally {
      set({ busy: '' });
    }
  };

  const tag = async (id: string) => {
    for (;;) {
      const { state } = stopping
        ? await transport.send('folderTags.stop', { id })
        : await transport.send('folderTags.step', { id });
      set({ job: state });
      // Another page may have replaced the run while this one slept: it is that page's to drive.
      if (state?.id !== id || state.status !== 'running') return;
    }
  };

  const takeBack = async (id: string) => {
    if (run.job) set({ job: { ...run.job, status: 'undoing' } });
    for (;;) {
      const out = await transport.send('folderTags.undo', { id });
      if (out.status === 'undoing') continue;
      if (out.status === 'undone') set({ undone: out.counts });
      await reread();
      return;
    }
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: () => run,
    async resume() {
      if (run.busy) return;
      await reread();
      const job = run.job;
      // A run that broke off waits for the person: asking again at once would only loop.
      if (!job || run.problem) return;
      if (job.status === 'running') await during('apply', () => tag(job.id));
      if (job.status === 'undoing') await during('undo', () => takeBack(job.id));
    },
    start: (choices) =>
      during('apply', async () => {
        set({ starting: true });
        const out = await transport.send('folderTags.start', { choices }).catch(() => undefined);
        set({ starting: false });
        if (!out?.ok) {
          set({ problem: out?.message ?? 'Could not start tagging. Nothing was changed.' });
          return;
        }
        set({ job: out.state, rows: undefined });
        await tag(out.state.id);
      }),
    stop: () => {
      stopping = true;
    },
    async proceed() {
      const id = run.job?.id;
      if (!id) return;
      if (run.job?.status === 'undoing') return during('undo', () => takeBack(id));
      await during('apply', async () => {
        const { state } = await transport.send('folderTags.continue', { id });
        set({ job: state });
        if (state?.status === 'running') await tag(id);
      });
    },
    setRows: (rows) => set({ rows }),
    forget: () => set({ job: null, rows: undefined, undone: undefined, problem: '' }),
    async undo() {
      const id = run.job?.id;
      if (id) await during('undo', () => takeBack(id));
    },
    watch() {
      set({ watching: run.watching + 1 });
      return () => set({ watching: run.watching - 1 });
    },
  };
}

const drivers = new WeakMap<PaletteTransport, FolderDriver>();

export function folderDriver(transport: PaletteTransport): FolderDriver {
  let driver = drivers.get(transport);
  if (!driver) {
    driver = createDriver(transport);
    drivers.set(transport, driver);
  }
  return driver;
}

/** The run, live. Reading it also picks up one that was left unfinished. */
export function useFolderRun(transport: PaletteTransport): [FolderRun, FolderDriver] {
  const driver = folderDriver(transport);
  const run = useSyncExternalStore(driver.subscribe, driver.get);
  useEffect(() => {
    void driver.resume();
  }, [driver]);
  return [run, driver];
}
