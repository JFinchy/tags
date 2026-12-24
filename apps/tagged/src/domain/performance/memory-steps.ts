import type { ChromeApi } from '../../platform/chrome-api';

/**
 * Stops suspending for memory when suspending does not help. The free-memory reading leaves out
 * compressed memory on a Mac and may never rise, and without this every check would take more tabs
 * until none were loaded. Kept in `storage.session`, cleared when memory recovers.
 */

export const MEMORY_STEPS_KEY = 'tagged.perf.steps';
/** Free memory must rise by this much of the total for a step to have freed something (160 MB of 16 GB). */
export const MEMORY_FREED_FRACTION = 0.01;
/** Free memory this far above the threshold is recovery; a reading wobbling on the line is not. */
export const MEMORY_RECOVERY_MARGIN = 0.02;
/** Steps in a row that free nothing before no more are taken. */
export const MEMORY_DRY_STEPS = 2;

interface Steps {
  /** Free fraction when the last step was taken. */
  free: number;
  /** Steps in a row that freed nothing. */
  dry: number;
  /** A step was taken and the next reading has not judged it yet. */
  pending: boolean;
}

async function read(api: ChromeApi): Promise<Steps> {
  const none = { free: 0, dry: 0, pending: false };
  try {
    const raw = (await api.storage.session.get(MEMORY_STEPS_KEY))[MEMORY_STEPS_KEY] as
      | Partial<Steps>
      | undefined;
    if (typeof raw?.free !== 'number' || typeof raw.dry !== 'number') return none;
    return { free: raw.free, dry: raw.dry, pending: raw.pending === true };
  } catch {
    return none;
  }
}

const write = (api: ChromeApi, steps: Steps) =>
  api.storage.session.set({ [MEMORY_STEPS_KEY]: steps });

/** Judges the last step by this reading. True when no further step should be taken. */
export async function nextMemoryStep(api: ChromeApi, free: number): Promise<boolean> {
  const steps = await read(api);
  if (steps.pending) {
    steps.dry = free - steps.free >= MEMORY_FREED_FRACTION ? 0 : steps.dry + 1;
    steps.pending = false;
    await write(api, steps);
  }
  return steps.dry >= MEMORY_DRY_STEPS;
}

export async function recordMemoryStep(api: ChromeApi, free: number): Promise<void> {
  const { dry } = await read(api);
  await write(api, { free, dry, pending: true });
}

export const clearMemorySteps = (api: ChromeApi): Promise<void> =>
  api.storage.session.remove(MEMORY_STEPS_KEY);

export const memoryStepsStalled = async (api: ChromeApi): Promise<boolean> =>
  (await read(api)).dry >= MEMORY_DRY_STEPS;
