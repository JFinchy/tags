import type { ChromeApi, CpuTimes } from '../../platform/chrome-api';

/**
 * CPU load from `system.cpu.getInfo` (§7.14). The API reports cumulative per-processor times, so a
 * load needs two samples: load = Δ(total − idle) / Δtotal, summed over every processor.
 *
 * Everything here is a pure function of a list of raw samples (stored in `storage.session`), so the
 * maths is table-tested and a worker that restarts between two samples loses nothing.
 *
 * What counts as a usable reading, and what is thrown away:
 *  - the totals must have grown: a zero delta (two samples in the same instant) and a DEcrease
 *    (a counter reset after a resume, a different number of processors) give no reading;
 *  - `idle` can not grow faster than `total`, and can not shrink.
 *
 * "Above 70% for 2 minutes" means one unbroken run of readings, each above the threshold, that
 * started at least 2 minutes before the newest one. Readings taken far apart (the 5-minute check)
 * are legitimate averages and show in the panel, but are "coarse": they cannot prove a sustained
 * run, so a run never reaches back through one. A newest reading that is itself stale proves
 * nothing either.
 */

export const CPU_SAMPLES_KEY = 'tagged.perf.cpu';
/** Older raw samples are dropped on write. */
export const CPU_KEEP_MS = 15 * 60_000;
export const CPU_KEEP_MAX = 60;
/** A reading spanning more than this is an average, not a sustained-run witness. */
export const CPU_COARSE_MS = 90_000;
/** The newest reading must be this fresh for a sustained verdict. */
export const CPU_STALE_MS = 2 * 60_000;
export const CPU_SUSTAIN_MS = 2 * 60_000;

/** Cumulative times summed over all processors, with the processor count (a change voids a delta). */
export interface CpuRaw {
  /** When the sample was taken (ms). */
  at: number;
  total: number;
  idle: number;
  processors: number;
}

export interface CpuReading {
  /** The earlier sample's time. */
  from: number;
  /** The later sample's time. */
  at: number;
  /** Busy fraction of the interval, 0..1. */
  load: number;
}

/** Sums the processors of one `system.cpu.getInfo` answer into one raw sample. */
export function rawSample(at: number, processors: ReadonlyArray<{ usage: CpuTimes }>): CpuRaw {
  let total = 0;
  let idle = 0;
  for (const p of processors) {
    total += p.usage.total;
    idle += p.usage.idle;
  }
  return { at, total, idle, processors: processors.length };
}

/** The load between two samples, or undefined when they cannot give one (see the header). */
export function loadBetween(a: CpuRaw, b: CpuRaw): number | undefined {
  if (!(b.at > a.at)) return undefined;
  if (a.processors !== b.processors || b.processors === 0) return undefined;
  const dTotal = b.total - a.total;
  const dIdle = b.idle - a.idle;
  if (!Number.isFinite(dTotal) || !Number.isFinite(dIdle)) return undefined;
  if (dTotal <= 0 || dIdle < 0 || dIdle > dTotal) return undefined;
  return (dTotal - dIdle) / dTotal;
}

/** One reading per adjacent pair of samples that gives one. Samples are taken as given (sorted by `at`). */
export function readings(samples: readonly CpuRaw[]): CpuReading[] {
  const out: CpuReading[] = [];
  for (let i = 1; i < samples.length; i += 1) {
    const a = samples[i - 1] as CpuRaw;
    const b = samples[i] as CpuRaw;
    const load = loadBetween(a, b);
    if (load !== undefined) out.push({ from: a.at, at: b.at, load });
  }
  return out;
}

/** The newest usable reading, if any. */
export function lastReading(samples: readonly CpuRaw[]): CpuReading | undefined {
  return readings(samples).at(-1);
}

/**
 * Whether the load has been above `threshold` for `sustainMs`, as of `now`. `threshold` is a
 * fraction (0.7); strictly above counts.
 */
export function sustainedAbove(
  samples: readonly CpuRaw[],
  threshold: number,
  now: number,
  sustainMs: number = CPU_SUSTAIN_MS
): boolean {
  const rs = readings(samples);
  const newest = rs.at(-1);
  if (!newest || now - newest.at > CPU_STALE_MS) return false;
  if (!(newest.load > threshold) || newest.at - newest.from > CPU_COARSE_MS) return false;
  let start = newest.from;
  for (let i = rs.length - 1; i >= 0; i -= 1) {
    const r = rs[i] as CpuReading;
    // The run is unbroken only while each reading starts where the next one began.
    if (i < rs.length - 1 && r.at !== start) break;
    if (!(r.load > threshold) || r.at - r.from > CPU_COARSE_MS) break;
    start = r.from;
  }
  return newest.at - start >= sustainMs;
}

/** Whether the newest reading alone is above the threshold (the cue to sample every 30 s). */
export function latestAbove(samples: readonly CpuRaw[], threshold: number): boolean {
  const r = lastReading(samples);
  return r !== undefined && r.load > threshold;
}

/** The samples worth keeping after adding `next`: recent, bounded, strictly increasing in time. */
export function appendSample(samples: readonly CpuRaw[], next: CpuRaw): CpuRaw[] {
  const kept = samples.filter((s) => s.at < next.at && s.at >= next.at - CPU_KEEP_MS);
  return [...kept, next].slice(-CPU_KEEP_MAX);
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Never trust the store: drop anything that is not a well-formed sample, and sort by time. */
export function parseSamples(raw: unknown): CpuRaw[] {
  if (!Array.isArray(raw)) return [];
  const out: CpuRaw[] = [];
  for (const s of raw as unknown[]) {
    if (
      typeof s === 'object' &&
      s !== null &&
      isNum((s as CpuRaw).at) &&
      isNum((s as CpuRaw).total) &&
      isNum((s as CpuRaw).idle) &&
      isNum((s as CpuRaw).processors)
    ) {
      const { at, total, idle, processors } = s as CpuRaw;
      out.push({ at, total, idle, processors });
    }
  }
  return out.sort((a, b) => a.at - b.at).slice(-CPU_KEEP_MAX);
}

export async function readCpuSamples(api: ChromeApi): Promise<CpuRaw[]> {
  try {
    return parseSamples((await api.storage.session.get(CPU_SAMPLES_KEY))[CPU_SAMPLES_KEY]);
  } catch {
    return [];
  }
}

/** Samples closer together than this are one sample: a load over a second or two is only noise. */
export const CPU_MIN_GAP_MS = 20_000;

/**
 * Takes one reading now, stores it and returns the samples. Never rejects (no `system.cpu`: the old
 * ones). Asking again within `CPU_MIN_GAP_MS` of the last sample returns the stored ones untouched.
 */
export async function sampleCpu(
  api: ChromeApi,
  now: number,
  minGapMs: number = CPU_MIN_GAP_MS
): Promise<CpuRaw[]> {
  const samples = await readCpuSamples(api);
  const newest = samples.at(-1);
  if (newest && now >= newest.at && now - newest.at < minGapMs) return samples;
  try {
    const info = await api.system.cpu.getInfo();
    const next = appendSample(samples, rawSample(now, info.processors));
    await api.storage.session.set({ [CPU_SAMPLES_KEY]: next });
    return next;
  } catch {
    return samples;
  }
}
